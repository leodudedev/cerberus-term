import { afterEach, expect, it, vi } from 'vitest';

// What a pane's shell inherits from the app's own environment.

const state = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  env: {} as Record<string, string>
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
  spawn: (_shell: string, _args: string[], opts: { env: Record<string, string> }) => {
    state.env = opts.env;
    return { pid: 1, onData() {}, onExit() {}, kill() {} };
  }
}));
vi.mock('../src/main/settings.js', () => ({ getSettings: () => ({}) }));
vi.mock('../src/main/cerberus/token.js', () => ({ getDaemonToken: () => 'token' }));

import { killAllPtys, registerBridge } from '../src/main/bridge-electron.js';

afterEach(() => {
  killAllPtys();
  vi.unstubAllEnvs();
});

it('introduces itself instead of the terminal the app was launched from', () => {
  vi.stubEnv('TERM_PROGRAM', 'Apple_Terminal');
  vi.stubEnv('TERM_PROGRAM_VERSION', '455');
  vi.stubEnv('TERM_SESSION_ID', 'abc');
  vi.stubEnv('ITERM_SESSION_ID', 'w0t0p0');
  vi.stubEnv('LC_TERMINAL', 'iTerm2');
  vi.stubEnv('TELEGRAM_BOT_TOKEN', 'secret');
  vi.stubEnv('UNRELATED', 'kept');

  registerBridge(() => null);
  state.handlers.get('pty:spawn')!({}, { cols: 80, rows: 24 });

  expect(state.env).toMatchObject({
    TERM_PROGRAM: 'Cerberus',
    TERM_PROGRAM_VERSION: '1.2.3',
    UNRELATED: 'kept'
  });
  for (const key of ['TERM_SESSION_ID', 'ITERM_SESSION_ID', 'LC_TERMINAL', 'TELEGRAM_BOT_TOKEN']) {
    expect(state.env).not.toHaveProperty(key);
  }
});
