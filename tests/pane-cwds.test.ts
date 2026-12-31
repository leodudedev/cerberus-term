import { realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// What the session-restore snapshot reads from main: a pane whose cwd isn't
// trustworthy must be absent, so the renderer keeps the last known one.

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  nextPid: 100,
  lsof: (): string => '',
  readlink: (): string => ''
}));

vi.mock('electron', () => ({
  app: { getVersion: () => '1.2.3' },
  ipcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) =>
      state.handlers.set(channel, fn),
    on: () => {}
  }
}));
vi.mock('node-pty', () => ({
  spawn: () => ({ pid: state.nextPid++, onData() {}, onExit() {}, kill() {} })
}));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  execFileSync: () => state.lsof()
}));
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  readlinkSync: () => state.readlink()
}));
vi.mock('../src/main/settings.js', () => ({ getSettings: () => ({}) }));
vi.mock('../src/main/cerberus/token.js', () => ({ getDaemonToken: () => 'token' }));

import { getPaneCwds, killAllPtys, registerBridge } from '../src/main/bridge-electron.js';

const home = realpathSync(homedir());
const realPlatform = process.platform;
const setPlatform = (value: string): void => {
  Object.defineProperty(process, 'platform', { value });
};

const spawn = (cwd?: string): { id: string; pid: number } => {
  const pid = state.nextPid;
  const id = state.handlers.get('pty:spawn')!({}, { cols: 80, rows: 24, cwd }) as string;
  return { id, pid };
};

beforeAll(() => registerBridge(() => null));
beforeEach(() => setPlatform('darwin'));
afterEach(() => {
  killAllPtys();
  setPlatform(realPlatform);
});

describe('getPaneCwds', () => {
  it('keeps what lsof printed before failing and omits the rest', () => {
    const a = spawn(tmpdir());
    const b = spawn(tmpdir());
    state.lsof = () => {
      throw Object.assign(new Error('exit 1'), { stdout: `p${a.pid}\nfcwd\nn/work/a\n` });
    };
    expect(getPaneCwds([a.id, b.id])).toEqual({ [a.id]: '/work/a' });
  });

  it('omits every pane when lsof cannot run', () => {
    const a = spawn(tmpdir());
    state.lsof = () => {
      throw Object.assign(new Error('ENOENT'), { stdout: null });
    };
    expect(getPaneCwds([a.id])).toEqual({});
  });

  it('omits a pane that fell back to home until its shell moves', () => {
    const a = spawn('/no/such/folder');
    let cwd = home;
    state.lsof = () => `p${a.pid}\nn${cwd}\n`;
    expect(getPaneCwds([a.id])).toEqual({});
    cwd = '/work/a';
    expect(getPaneCwds([a.id])).toEqual({ [a.id]: '/work/a' });
    cwd = home;
    expect(getPaneCwds([a.id])).toEqual({ [a.id]: home });
  });

  it('reports home for a pane that was meant to be there', () => {
    const a = spawn();
    state.lsof = () => `p${a.pid}\nn${home}\n`;
    expect(getPaneCwds([a.id])).toEqual({ [a.id]: home });
  });

  it('omits a pane whose /proc entry is gone on Linux', () => {
    const a = spawn(tmpdir());
    setPlatform('linux');
    state.readlink = () => {
      throw new Error('ENOENT');
    };
    expect(getPaneCwds([a.id])).toEqual({});
  });
});
