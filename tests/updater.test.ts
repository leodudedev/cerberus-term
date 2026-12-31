import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The updater with Electron, the network and child processes replaced: nothing
// here can start a script or reach the real /Applications.

interface Call {
  args: string[];
  env: Record<string, string>;
}

const h = vi.hoisted(() => ({
  dir: '',
  inApp: false,
  answers: [] as number[],
  dialogs: [] as { message: string; detail: string; buttons: string[]; defaultId?: number }[],
  opened: [] as string[],
  quits: 0,
  calls: [] as Call[],
  downloadCode: 0,
  packaged: false,
  on: {} as Record<string, () => void>
}));

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return h.packaged;
    },
    getVersion: () => '0.23.2',
    getPath: (name: string) => join(h.dir, name),
    quit: () => void h.quits++,
    on: (event: string, fn: () => void) => void (h.on[event] = fn)
  },
  dialog: {
    showMessageBox: async (o: (typeof h.dialogs)[number]) => {
      h.dialogs.push(o);
      return { response: h.answers.shift() ?? 1 };
    }
  },
  shell: { openExternal: async (url: string) => void h.opened.push(url), beep: () => {} }
}));
vi.mock('../src/core/updates.js', async (original) => ({
  ...(await original<typeof import('../src/core/updates.js')>()),
  canUpdateInApp: () => h.inApp
}));
vi.mock('node:child_process', () => ({
  spawn: (_cmd: string, args: string[], options: { env: Record<string, string> }) => {
    h.calls.push({ args, env: options.env });
    const child = Object.assign(new EventEmitter(), {
      pid: undefined,
      unref: () => {},
      stderr: Object.assign(new EventEmitter(), { setEncoding: () => {} })
    });
    setTimeout(() => {
      child.emit('spawn');
      const at = args.indexOf('--download-only');
      if (at === -1) return;
      if (h.downloadCode === 0) {
        writeFileSync(join(args[at + 1]!, 'Cerberus-mac-arm64.zip'), '');
        writeFileSync(join(args[at + 1]!, 'SHA256SUMS-macOS.txt'), '');
      } else child.stderr.emit('data', '### 10.0%\r\nerror: download failed\n');
      child.emit('close', h.downloadCode);
    });
    return child;
  }
}));

const root = mkdtempSync(join(tmpdir(), 'cerberus-updater-'));
Object.defineProperty(process, 'resourcesPath', { value: join(root, 'resources'), configurable: true });
mkdirSync(join(root, 'resources', 'updater'), { recursive: true });
for (const f of ['install.sh', 'update-helper.sh']) writeFileSync(join(root, 'resources', 'updater', f), f);
afterAll(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);
const release = (tag: string): void =>
  void fetchMock.mockImplementation(async () => new Response(JSON.stringify({ tag_name: tag })));

type Updater = typeof import('../src/main/updater.js');
// A fresh module is a fresh run of the app, over the same userData.
async function launch(): Promise<Updater> {
  vi.resetModules();
  return import('../src/main/updater.js');
}
const state = (): Record<string, unknown> =>
  JSON.parse(readFileSync(join(h.dir, 'userData', 'cerberus-update.json'), 'utf8'));
const stages = (): string[] => readdirSync(join(h.dir, 'temp'));

beforeEach(() => {
  h.dir = mkdtempSync(join(root, 'run-'));
  mkdirSync(join(h.dir, 'userData'));
  mkdirSync(join(h.dir, 'temp'));
  Object.assign(h, { inApp: false, answers: [], dialogs: [], opened: [], quits: 0, calls: [], downloadCode: 0, packaged: false, on: {} });
  fetchMock.mockReset();
});

describe('checking', () => {
  it('stays silent on errors and when up to date, unless asked by hand', async () => {
    const { checkForUpdates } = await launch();
    fetchMock.mockRejectedValue(new Error('offline'));
    await checkForUpdates(false);
    expect(h.dialogs).toEqual([]);
    expect(existsSync(join(h.dir, 'userData', 'cerberus-update.json'))).toBe(false); // not a successful check
    await checkForUpdates(true);
    expect(h.dialogs.pop()).toMatchObject({ message: 'Could not check for updates', detail: 'offline' });

    release('v0.23.2');
    await checkForUpdates(false);
    expect(h.dialogs).toEqual([]);
    expect(state()['lastCheck']).toBeTypeOf('number');
    await checkForUpdates(true);
    expect(h.dialogs.pop()?.message).toBe('Cerberus is up to date');
  });

  it('says nothing about this machine to GitHub', async () => {
    release('v0.23.2');
    await (await launch()).checkForUpdates(false);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://api.github.com/repos/leodudedev/cerberus-term/releases/latest');
    expect(init.headers).toEqual({ accept: 'application/vnd.github+json', 'user-agent': 'cerberus-term' });
  });

  it('opens our own release page, whatever URL the response carries', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ tag_name: 'v0.24.0', html_url: 'https://evil.example' })));
    h.answers = [0];
    await (await launch()).checkForUpdates(false);
    expect(h.opened).toEqual(['https://github.com/leodudedev/cerberus-term/releases/tag/v0.24.0']);
    expect(h.calls).toEqual([]);
  });

  it('asks once per run after Later, again on the next one', async () => {
    release('v0.24.0');
    const first = await launch();
    await first.checkForUpdates(false);
    await first.checkForUpdates(false);
    expect(h.dialogs).toHaveLength(1);
    await first.checkForUpdates(true);
    expect(h.dialogs).toHaveLength(2);
    await (await launch()).checkForUpdates(false);
    expect(h.dialogs).toHaveLength(3);
  });

  it('remembers a skipped version across launches and settings saves', async () => {
    release('v0.24.0');
    h.answers = [2];
    await (await launch()).checkForUpdates(false);
    // What the settings editor does: the whole object, from its own fields.
    const { saveSettings } = await import('../src/main/settings.js');
    saveSettings({ telegram: {}, checkUpdates: true });

    const next = await launch();
    await next.checkForUpdates(false);
    expect(h.dialogs).toHaveLength(1);
    expect(state()['skippedVersion']).toBe('0.24.0');
    await next.checkForUpdates(true);
    expect(h.dialogs).toHaveLength(2);
  });

  it('runs one check at a time, and answers a manual one that joins it', async () => {
    const { checkForUpdates } = await launch();
    let respond = (_: Response): void => {};
    fetchMock.mockReturnValue(new Promise<Response>((r) => (respond = r)));
    const auto = checkForUpdates(false);
    await checkForUpdates(true);
    respond(new Response(JSON.stringify({ tag_name: 'v0.23.2' })));
    await auto;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(h.dialogs.map((d) => d.message)).toEqual(['Cerberus is up to date']);
  });
});

describe('updating in the app', () => {
  beforeEach(() => {
    h.inApp = true;
    release('v0.24.0');
  });

  it('downloads, asks, hands over to the helper, quits', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'secret');
    vi.stubEnv('CERBERUS_PANE_ID', 'p1');
    h.answers = [0, 0];
    await (await launch()).checkForUpdates(false);
    vi.unstubAllEnvs();

    expect(h.dialogs[1]?.defaultId).toBe(1); // a stray Enter is "Later"
    expect(h.calls).toHaveLength(2);
    expect(h.calls[0]!.args.slice(1, 4)).toEqual(['--version', '0.24.0', '--download-only']);
    const [script, pid, dir] = h.calls[1]!.args;
    expect(script).toBe(join(dir!, 'update-helper.sh')); // the copy, not the bundle's
    expect(pid).toBe(String(process.pid));
    expect(readdirSync(dir!)).toContain('install.sh');
    for (const c of h.calls) {
      expect(Object.keys(c.env).sort()).toEqual(['HOME', 'PATH', 'TMPDIR']);
      // install.sh would take the helper for the running app.
      expect(c.args.join(' ')).not.toContain('/Cerberus.app/Contents/MacOS/Cerberus');
    }
    expect(h.quits).toBe(1);
  });

  it('keeps the download for the menu item after Later', async () => {
    const { checkForUpdates } = await launch();
    h.answers = [0, 1];
    await checkForUpdates(false);
    expect(h.quits).toBe(0);
    expect(stages()).toHaveLength(1);
    h.answers = [0];
    await checkForUpdates(true);
    expect(h.dialogs.at(-1)?.message).toBe('Cerberus 0.24.0 is ready to install');
    expect(h.calls.filter((c) => c.args.includes('--download-only'))).toHaveLength(1);
    expect(h.quits).toBe(1);
  });

  it('reports a failed download and leaves everything running', async () => {
    h.downloadCode = 1;
    h.answers = [0];
    await (await launch()).checkForUpdates(false);
    expect(h.dialogs.at(-1)?.detail).toContain('error: download failed');
    expect(h.quits).toBe(0);
    expect(stages()).toEqual([]);
  });
});

describe('launch and schedule', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });
  const settle = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
  const HOUR = 60 * 60 * 1000;

  it('never checks by itself in development', async () => {
    release('v0.24.0');
    (await launch()).initUpdater(() => null);
    await settle(8 * 24 * HOUR);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks on launch and then once a week', async () => {
    h.packaged = true;
    release('v0.23.2');
    (await launch()).initUpdater(() => null);
    await settle(60_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await settle(6 * 24 * HOUR);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await settle(25 * HOUR);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does neither with the setting off', async () => {
    h.packaged = true;
    release('v0.24.0');
    const updater = await launch();
    const { saveSettings } = await import('../src/main/settings.js');
    saveSettings({ telegram: {}, checkUpdates: false });
    updater.initUpdater(() => null);
    await settle(8 * 24 * HOUR);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports a failed install once, with the log path, and nothing after a good one', async () => {
    h.packaged = true;
    release('v0.23.2');
    const result = join(h.dir, 'userData', 'update-result');
    writeFileSync(result, 'failed\n');
    (await launch()).initUpdater(() => null);
    await settle(60_000);
    expect(h.dialogs).toHaveLength(1);
    expect(h.dialogs[0]?.detail).toContain(join(h.dir, 'userData', 'update.log'));
    expect(existsSync(result)).toBe(false);

    writeFileSync(result, 'installed\n');
    (await launch()).initUpdater(() => null);
    await settle(60_000);
    expect(h.dialogs).toHaveLength(1);
    expect(existsSync(result)).toBe(false);
  });

  it('drops an unused download on quit', async () => {
    h.packaged = true;
    h.inApp = true;
    release('v0.24.0');
    h.answers = [0, 1];
    (await launch()).initUpdater(() => null);
    await settle(60_000);
    expect(stages()).toHaveLength(1);
    h.on['will-quit']!();
    expect(stages()).toEqual([]);
  });
});
