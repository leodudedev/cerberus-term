import { app, dialog, shell, type BrowserWindow, type MessageBoxOptions } from 'electron';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  accessSync,
  constants,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  LATEST_RELEASE_API,
  MAC_BUNDLE,
  canUpdateInApp,
  downloadProgress,
  failureDetail,
  isCheckDue,
  parseLatestRelease,
  parseUpdateState,
  releasePageUrl,
  shouldOffer,
  updatePrompt,
  type UpdateState
} from '../core/updates.js';
import { getSettings } from './settings.js';
import { readCapped } from './doc-images.js';

// Update check, plus the in-app update on macOS. The update has two halves so a
// failed download never costs anyone a session: install.sh first downloads and
// verifies with the app still open, then — only on "Restart Now" — a detached
// helper waits for us to quit, has install.sh swap the bundle, and reopens it.

const LAUNCH_DELAY_MS = 10_000;
// A week-long timer doesn't advance while the machine sleeps, so the clock is
// compared every hour instead.
const TICK_MS = 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 2_000_000;
// Generous: the quit can sit on the leftover-processes question until someone
// answers it.
const QUIT_WAIT_SECONDS = 600;

let getWindow: () => BrowserWindow | null = () => null;

// One check, dialog or download at a time.
let busy = false;
let fetching = false;
// Whether the check under way answers to someone. The menu item can turn an
// automatic one into a manual one while it's still waiting for GitHub.
let manual = false;
let dismissed: string | undefined;
let staged: { version: string; dir: string } | null = null;
let download: ChildProcess | null = null;
let quitting = false;

const stateFile = (): string => join(app.getPath('userData'), 'cerberus-update.json');
const logFile = (): string => join(app.getPath('userData'), 'update.log');
const resultFile = (): string => join(app.getPath('userData'), 'update-result');
const shipped = (name: string): string => join(process.resourcesPath, 'updater', name);

function readState(): UpdateState {
  try {
    return parseUpdateState(JSON.parse(readFileSync(stateFile(), 'utf8')));
  } catch {
    return {};
  }
}

function patchState(patch: UpdateState): void {
  const path = stateFile();
  try {
    writeFileSync(`${path}.tmp`, JSON.stringify({ ...readState(), ...patch }, null, 2));
    renameSync(`${path}.tmp`, path); // atomic
  } catch (e) {
    // Costs an extra check or a repeated offer, not worth failing over.
    console.error('[updater] could not save state:', (e as Error).message);
  }
}

// Attached to the window when there is one: an unattached message box on macOS
// runs a modal loop that would hold up the output of every pane. Resolves to
// the cancel button if that window goes away underneath it.
async function ask(options: MessageBoxOptions): Promise<number> {
  const cancel = options.cancelId ?? 0;
  if (quitting) return cancel;
  const win = getWindow();
  if (!win) return (await dialog.showMessageBox(options)).response;
  let onClosed = (): void => {};
  const closed = new Promise<number>((resolve) => {
    onClosed = () => resolve(cancel);
    win.once('closed', onClosed);
  });
  const answer = dialog.showMessageBox(win, options).then((r) => r.response);
  return Promise.race([answer, closed]).finally(() => win.removeListener('closed', onClosed));
}

const tell = (type: 'info' | 'error', message: string, detail: string): Promise<number> =>
  ask({ type, buttons: ['OK'], message, detail });

// Node's fetch, not Electron's net, for the reason given in doc-images.ts — and
// because net's user agent spells out the OS and the app version.
async function fetchLatestVersion(): Promise<string> {
  const res = await fetch(LATEST_RELEASE_API, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'cerberus-term' }
  });
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`GitHub answered ${res.status}.`);
  }
  const body = await readCapped(res.body, MAX_RESPONSE_BYTES);
  const version = body && parseLatestRelease(JSON.parse(body.toString('utf8')));
  if (!version) throw new Error('GitHub answered with something that is not a Cerberus release.');
  return version;
}

function writable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    // A symlinked bundle isn't at the path it claims to be.
    return realpathSync(path) === path;
  } catch {
    return false;
  }
}

function inAppPossible(): boolean {
  return canUpdateInApp({
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    execPath: process.execPath,
    writable: writable(MAC_BUNDLE) && writable(dirname(MAC_BUNDLE))
  });
}

// Spelled out, never process.env: that one holds the Telegram token, and
// `open` hands its environment on to the app it starts. It would also carry
// CERBERUS_PANE_ID for an app launched from a pane, which install.sh refuses.
function scriptEnv(): Record<string, string> {
  return {
    HOME: app.getPath('home'),
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
    TMPDIR: app.getPath('temp')
  };
}

function discard(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

async function runDownload(version: string, dir: string): Promise<void> {
  // The dock icon carries the progress; above 1 means "no idea yet".
  const progress = (value: number): void => getWindow()?.setProgressBar(value);
  // detached gives it a process group of its own, so that quitting halfway can
  // take curl down together with the sh waiting for it.
  const child = spawn('/bin/sh', [shipped('install.sh'), '--version', version, '--download-only', dir], {
    cwd: '/',
    env: scriptEnv(),
    stdio: ['ignore', 'ignore', 'pipe'],
    detached: true
  });
  download = child;
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-4000);
    const done = downloadProgress(chunk);
    if (done !== null) progress(done);
  });
  progress(2);
  try {
    const [code] = (await once(child, 'close')) as [number | null];
    if (code !== 0) throw new Error(failureDetail(stderr) || 'The download was interrupted.');
  } finally {
    download = null;
    progress(-1);
  }
}

async function downloadUpdate(version: string): Promise<void> {
  if (staged) discard(staged.dir);
  staged = null;
  // mkdtemp's directory is readable by this user only.
  const dir = mkdtempSync(join(app.getPath('temp'), 'cerberus-update-'));
  try {
    await runDownload(version, dir);
  } catch (e) {
    discard(dir);
    await tell(
      'error',
      `Cerberus ${version} could not be downloaded`,
      `Nothing was changed.\n\n${(e as Error).message}`
    );
    return;
  }
  staged = { version, dir };
  await offerRestart(staged);
}

async function offerRestart({ version, dir }: { version: string; dir: string }): Promise<void> {
  const response = await ask({
    type: 'question',
    buttons: ['Restart Now', 'Later'],
    // This one comes up whenever the download happens to finish, quite possibly
    // under someone typing in a pane: a stray Enter must not end their sessions.
    defaultId: 1,
    cancelId: 1,
    message: `Cerberus ${version} is ready to install`,
    detail:
      'Restarting stops every program running in your panes. Tabs and folders come back, ' +
      'running programs do not.\n\n' +
      'If you choose Later, Check for Updates… brings this back until you quit.'
  });
  if (response !== 0) return;

  // Copied out first: sh reads a script while running it, and the originals are
  // inside the bundle being replaced.
  copyFileSync(shipped('install.sh'), join(dir, 'install.sh'));
  copyFileSync(shipped('update-helper.sh'), join(dir, 'update-helper.sh'));
  rmSync(resultFile(), { force: true });
  // Created here because the helper can't report a log it can't open: better to
  // find out while the app is still running.
  writeFileSync(logFile(), '');
  const helper = spawn(
    '/bin/sh',
    [
      join(dir, 'update-helper.sh'),
      String(process.pid),
      dir,
      MAC_BUNDLE,
      logFile(),
      resultFile(),
      String(QUIT_WAIT_SECONDS)
    ],
    { cwd: '/', env: scriptEnv(), stdio: 'ignore', detached: true }
  );
  await once(helper, 'spawn'); // rejects on a failed spawn, before anything is quit
  helper.unref();
  staged = null; // the helper's to clean up now
  app.quit();
}

// macOS clears old files out of the temp dir, and an app stays open for weeks.
function stagedFilesPresent(dir: string): boolean {
  return existsSync(join(dir, 'Cerberus-mac-arm64.zip')) && existsSync(join(dir, 'SHA256SUMS-macOS.txt'));
}

async function check(): Promise<void> {
  if (manual && staged && stagedFilesPresent(staged.dir)) return offerRestart(staged);

  let latest: string;
  fetching = true;
  try {
    latest = await fetchLatestVersion();
  } catch (e) {
    if (manual) await tell('error', 'Could not check for updates', (e as Error).message);
    return;
  } finally {
    fetching = false;
  }
  patchState({ lastCheck: Date.now() });

  const current = app.getVersion();
  if (!shouldOffer({ latest, current, manual, skipped: readState().skippedVersion, dismissed })) {
    if (manual) await tell('info', 'Cerberus is up to date', `You have ${current}.`);
    return;
  }

  dismissed = latest;
  const inApp = inAppPossible();
  const prompt = updatePrompt({ latest, current, platform: process.platform, inApp });
  const response = await ask({ type: 'info', defaultId: 0, cancelId: 1, ...prompt });
  if (response === 2) patchState({ skippedVersion: latest });
  if (response !== 0) return;
  if (inApp) await downloadUpdate(latest);
  else await shell.openExternal(releasePageUrl(latest));
}

export async function checkForUpdates(byHand: boolean): Promise<void> {
  if (busy) {
    if (byHand && fetching) manual = true;
    else if (byHand) shell.beep(); // a dialog or the dock's progress is already up
    return;
  }
  busy = true;
  manual = byHand;
  try {
    await check();
  } catch (e) {
    // Past the check itself, so somebody has pressed a button and is waiting.
    await tell('error', 'The update could not be completed', (e as Error).message);
  } finally {
    busy = false;
  }
}

// What the helper of the previous run left behind, once. Returns whether there
// was a failure to report.
async function reportLastUpdate(): Promise<boolean> {
  let result: string;
  try {
    result = readFileSync(resultFile(), 'utf8').trim();
    rmSync(resultFile(), { force: true });
  } catch {
    return false;
  }
  if (result === 'installed') return false;
  busy = true;
  await tell(
    'error',
    'The last update was not installed',
    (result === 'timeout'
      ? 'Cerberus took too long to quit, so nothing was changed.'
      : `You are still on ${app.getVersion()}.`) + `\n\nDetails are in ${logFile()}`
  ).finally(() => {
    busy = false;
  });
  return true;
}

export function initUpdater(windowGetter: () => BrowserWindow | null): void {
  getWindow = windowGetter;
  if (!app.isPackaged) return;

  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', () => {
    if (download?.pid) {
      try {
        process.kill(-download.pid, 'SIGTERM');
      } catch {
        // finished in the meantime
      }
    }
    if (staged) discard(staged.dir);
  });

  const automatic = (): void => {
    if (getSettings().checkUpdates !== false) void checkForUpdates(false);
  };
  setTimeout(() => {
    void reportLastUpdate().then((failed) => {
      // Offering the version that just failed, right after saying so, helps
      // nobody. The menu item and the weekly check still do.
      if (!failed) automatic();
    });
  }, LAUNCH_DELAY_MS);
  setInterval(() => {
    if (isCheckDue(readState().lastCheck, Date.now())) automatic();
  }, TICK_MS);
}
