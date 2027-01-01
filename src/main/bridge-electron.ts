import { app, ipcMain, type BrowserWindow } from 'electron';
import { spawn as ptySpawn, type IPty } from 'node-pty';
import { randomUUID } from 'node:crypto';
import { readlinkSync, realpathSync, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { execFile, execFileSync } from 'node:child_process';
import { config } from '../core/config.js';
import { getSettings } from './settings.js';
import { getDaemonToken } from './cerberus/token.js';
import { stripAnsi } from '../core/ansi.js';
import { extractOsc7Cwd } from '../core/osc7.js';
import { parseLsofCwds } from '../core/lsof.js';
import { consoleProcessNames, consoleShellOnly } from './win-console.js';
import { tpgidFromProcStat, tpgidFromPs } from '../core/foreground.js';
import { isAiCommand, paneActivityFromPs, type PaneActivity } from '../core/ai-commands.js';
import type { SpawnOptions } from '../core/terminal-bridge.js';

// Electron-side backing of TerminalBridge: owns every pty, bridges IPC.
// paneId (uuid) namespaces the renderer<->pty traffic on shared channels.
interface PaneProc {
  proc: IPty;
  spawnCwd: string;
  buf: string; // rolling raw-output tail; feeds capturePane (no tmux)
  // False while no renderer owns this pane (between a reload/crash and the
  // reattach). Output still accumulates in buf and is replayed on attach, so
  // nothing is lost while the window is gone.
  attached: boolean;
  // win32 only: latest cwd reported via OSC 7 by WIN_SHELL_INTEGRATION.
  // Undefined until the first prompt draws, or forever on a non-PowerShell
  // Windows shell.
  winCwd?: string;
  // Set when the requested cwd was missing at spawn (a disk not mounted yet
  // after a reboot): the folder we fell back to, symlinks resolved as lsof and
  // /proc report it. Cleared once the shell is seen anywhere else.
  fallbackCwd?: string;
}
const ptys = new Map<string, PaneProc>();

// Rolling per-pane output tail. It serves two readers: the Cerberus daemon,
// which only needs the current screen to spot a permission dialog, and the
// reattach replay after a renderer restart, which wants real scrollback — hence
// the generous size, with CAPTURE_MAX slicing the small window back out.
const BUFFER_MAX = 256 * 1024;
const CAPTURE_MAX = 16 * 1024;

export function defaultShell(): string {
  const configured = getSettings().defaultShell?.trim();
  if (configured) return configured;
  if (process.platform === 'win32') return 'powershell.exe';
  return process.env['SHELL'] ?? '/bin/zsh';
}

// PowerShell shell integration: wraps whatever `prompt` function is active
// once $PROFILE has finished loading (oh-my-posh, posh-git, or the built-in
// default) so every redraw also emits the shell's cwd as an OSC 7 sequence.
// This is the only reliable way to learn a Windows process's live cwd from
// outside it — there's no /proc/pid/cwd or lsof equivalent — so panes track
// it themselves instead. Terminated with BEL rather than ST: one control
// char instead of two, and every VT parser (xterm.js included) accepts BEL
// as an OSC terminator without it triggering an audible bell, because the
// parser is inside the OSC state when it arrives.
const WIN_SHELL_INTEGRATION = String.raw`
$Global:__CerberusPrompt = $function:prompt
function prompt {
  $out = & $Global:__CerberusPrompt
  $esc = [char]27
  $bell = [char]7
  $slashed = (Get-Location).Path.Replace('\','/')
  $segments = $slashed.Split('/') | ForEach-Object { [Uri]::EscapeDataString($_) }
  $Host.UI.Write("$esc]7;file://$env:COMPUTERNAME/$($segments -join '/')$bell")
  $out
}
`.trim();

// Spawn the shell as a LOGIN shell (like Terminal.app / iTerm do). Without this
// ~/.zprofile / ~/.profile never run, so PATH additions, brew shellenv, and
// interactive plugins (zsh-autosuggestions, fish) aren't loaded — which is why
// the greyed-out next-command suggestion is missing. Interactivity is implied
// by the pty tty. On Windows this instead injects WIN_SHELL_INTEGRATION into
// PowerShell/pwsh (see above); any other Windows shell — cmd.exe, a custom
// override — gets no args and falls back to the spawn cwd, same as before.
function shellArgs(shell: string): string[] {
  if (process.platform === 'win32') {
    const base = shell.split(/[\\/]/).pop()?.toLowerCase() ?? '';
    if (base === 'powershell.exe' || base === 'pwsh.exe') {
      return ['-NoExit', '-Command', WIN_SHELL_INTEGRATION];
    }
    return [];
  }
  const base = shell.split('/').pop() ?? '';
  if (base === 'zsh' || base === 'bash' || base === 'fish') return ['-l'];
  return [];
}

// The app's own secrets, which a pane must never inherit. Settings and .env are
// loaded into process.env at boot, and a pty gets a copy of it — so without this
// every shell, every `claude`, every npm postinstall and every `env` typed
// during a screen share would hand out the Telegram bot token. With token and
// chat id, anything running in a pane can poll the bot (stealing the taps on the
// approval buttons) and push forged permission requests to the phone.
// CERBERUS_PANE_ID / CERBERUS_PORT stay: the hooks need them.
const PRIVATE_ENV = new Set([
  'TELEGRAM_BOT_TOKEN',
  'TELEGRAM_CHAT_ID',
  'TELEGRAM_ALLOWED_CHATS',
  'CERBERUS_ENV_FILE'
]);

// How a terminal introduces itself to what runs in it. Launched from another one
// (`open -a Cerberus` hands its environment on), the app inherits that one's
// answers, and programs in a pane act on them: Claude Code took a pane for
// Terminal.app and had macOS ask for permission to control it.
const HOST_TERMINAL_ENV = new Set([
  'TERM_PROGRAM',
  'TERM_PROGRAM_VERSION',
  'TERM_SESSION_ID',
  'LC_TERMINAL',
  'LC_TERMINAL_VERSION',
  'ITERM_SESSION_ID',
  'ITERM_PROFILE'
]);

// node-pty wants a fully-defined string env; drop undefined values.
export function cleanEnv(extra?: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !PRIVATE_ENV.has(k) && !HOST_TERMINAL_ENV.has(k)) out[k] = v;
  }
  return {
    ...out,
    TERM_PROGRAM: 'Cerberus',
    TERM_PROGRAM_VERSION: app.getVersion(),
    ...(extra ?? {})
  };
}

// Live cwd of a pty's shell process, undefined when it can't be read. Windows
// answers with the spawn cwd until the first OSC 7 report arrives (see
// WIN_SHELL_INTEGRATION), or always when the shell isn't PowerShell/pwsh.
function readCwd(entry: PaneProc): string | undefined {
  try {
    if (process.platform === 'linux') {
      return readlinkSync(`/proc/${entry.proc.pid}/cwd`);
    }
    if (process.platform === 'darwin') {
      const out = execFileSync('lsof', ['-a', '-p', String(entry.proc.pid), '-d', 'cwd', '-Fn'], {
        encoding: 'utf8'
      });
      const line = out.split('\n').find((l) => l.startsWith('n'));
      if (line) return line.slice(1);
    }
    if (process.platform === 'win32') return entry.winCwd ?? entry.spawnCwd;
  } catch {
    /* fall through */
  }
  return undefined;
}

export function getPaneCwd(paneId: string): string {
  const entry = ptys.get(paneId);
  if (!entry) return process.env['HOME'] ?? process.cwd();
  return readCwd(entry) ?? entry.spawnCwd;
}

// Live cwds for a whole set of panes at once. On macOS readCwd() forks an lsof
// and execFileSync blocks the main process, so the periodic snapshot asking
// pane by pane meant one blocking fork per pane every few seconds. One lsof
// covering every pid costs the same as one pane's.
//
// Panes that can't be read are left out: the spawn cwd (often home) would
// overwrite the last known one in the session-restore snapshot. So are panes
// still sitting in home because their saved folder was missing at spawn.
export function getPaneCwds(paneIds: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const entries: [string, PaneProc][] = [];
  for (const id of paneIds) {
    const entry = ptys.get(id);
    if (entry) entries.push([id, entry]);
  }
  const lsofCwds =
    process.platform === 'darwin'
      ? readLsofCwds(entries.map(([, entry]) => entry.proc.pid))
      : null;
  for (const [id, entry] of entries) {
    // Elsewhere a lookup is a readlink (Linux) or a field read (Windows): no
    // process to spawn, nothing to batch.
    const cwd = lsofCwds ? lsofCwds.get(entry.proc.pid) : readCwd(entry);
    if (cwd === undefined) continue;
    if (entry.fallbackCwd !== undefined) {
      if (cwd === entry.fallbackCwd) continue;
      // The user moved: from here on even home is a deliberate choice.
      delete entry.fallbackCwd;
    }
    out[id] = cwd;
  }
  return out;
}

function readLsofCwds(pids: number[]): Map<number, string> {
  if (pids.length === 0) return new Map();
  try {
    return parseLsofCwds(
      execFileSync('lsof', ['-a', '-p', pids.join(','), '-d', 'cwd', '-Fpn'], {
        encoding: 'utf8'
      })
    );
  } catch (err) {
    // lsof exits 1 when any pid is gone, but still prints the others.
    return parseLsofCwds((err as { stdout?: string | null }).stdout ?? '');
  }
}

// Live cwds of every pane, for the follower-path check: a project outside home
// is legitimate only while a pane is actually sitting in it. Uses the spawn cwd
// rather than readCwd() — this runs on a request path and readCwd shells out to
// lsof per pane on macOS.
export function paneSpawnCwds(): string[] {
  return [...ptys.values()].map((e) => e.spawnCwd);
}

// --- Cerberus core seam (used by pane-control.ts) ---

export function paneExists(paneId: string): boolean {
  return ptys.has(paneId);
}

// Name of the process currently owning the pane's tty. node-pty reads the
// foreground process group, so this is the program a keystroke would actually
// reach — the shell when nothing is running, `ssh`/`sudo` when one of those is.
// '' when the pane is gone.
//
// Platform-dependent, and only two of the three tell the truth: macOS reads the
// foreground pgrp's comm, Linux reads argv[0] out of /proc/<pgrp>/cmdline, and
// Windows returns the `name` we passed to spawn ('xterm-256color') — not a
// process at all. So on Windows this value is useless and paneConsoleProcesses
// below answers the question instead. Fails OPEN everywhere it can't tell.
// See core/sensitive-process.ts.
export function paneForeground(paneId: string): string {
  const entry = ptys.get(paneId);
  if (!entry) return '';
  try {
    return entry.proc.process ?? '';
  } catch {
    return ''; // pty exited between the lookup and the read
  }
}

// The Windows half of the same question: image names of every process attached
// to the pane's console, the shell excluded. Async because the console process
// list can only be read out of process — see win-console.ts. [] on any other
// platform and on any error, so the guard keeps failing open.
export async function paneConsoleProcesses(paneId: string): Promise<string[]> {
  if (process.platform !== 'win32') return [];
  const entry = ptys.get(paneId);
  if (!entry) return [];
  try {
    return await consoleProcessNames(entry.proc.pid);
  } catch {
    return []; // pty exited between the lookup and the read
  }
}

// Whether the pane's own shell holds the foreground — at its prompt, with
// whatever ran in the pane gone. Null when it can't be told (pane gone, read
// failed), so the caller decides how to fail. See core/foreground.ts.
export async function paneShellInForeground(paneId: string): Promise<boolean | null> {
  const entry = ptys.get(paneId);
  if (!entry) return null;
  let shellPid: number;
  try {
    shellPid = entry.proc.pid;
  } catch {
    return null;
  }
  try {
    if (process.platform === 'win32') return await consoleShellOnly(shellPid);
    const tpgid =
      process.platform === 'linux'
        ? tpgidFromProcStat(await readFile(`/proc/${shellPid}/stat`, 'utf8'))
        : await new Promise<number | null>((resolve) => {
            execFile('ps', ['-o', 'tpgid=', '-p', String(shellPid)], { timeout: 2000 }, (err, out) =>
              resolve(err ? null : tpgidFromPs(out))
            );
          });
    return tpgid === null ? null : tpgid === shellPid;
  } catch {
    return null;
  }
}

// What the pane is running, for its right-click menu. 'unknown' when it can't be
// told, and the menu then leaves nothing out.
export async function paneActivity(paneId: string): Promise<PaneActivity> {
  const entry = ptys.get(paneId);
  if (!entry) return 'unknown';
  try {
    const shellPid = entry.proc.pid;
    if (process.platform === 'win32') {
      if ((await consoleProcessNames(shellPid)).some(isAiCommand)) return 'ai';
      const shellOnly = await consoleShellOnly(shellPid);
      return shellOnly === null ? 'unknown' : shellOnly ? 'shell' : 'other';
    }
    return await new Promise<PaneActivity>((resolve) => {
      execFile(
        'ps',
        ['-Ao', 'pid=,pgid=,tpgid=,command='],
        { timeout: 1000, maxBuffer: 16 * 1024 * 1024 },
        (err, out) => resolve(err ? 'unknown' : paneActivityFromPs(out, shellPid))
      );
    });
  } catch {
    return 'unknown';
  }
}

// Inject raw bytes into a pane's pty (replaces `tmux send-keys`).
export function writeKeys(paneId: string, data: string): void {
  ptys.get(paneId)?.proc.write(data);
}

// ANSI-stripped tail of a pane's output (replaces `tmux capture-pane`).
export function getPaneBuffer(paneId: string): string {
  const buf = ptys.get(paneId)?.buf ?? '';
  return stripAnsi(buf.slice(-CAPTURE_MAX));
}

// A renderer restart (reload, crash, dev HMR) leaves every pty without an
// owner. Mark them so their output is buffered instead of shouted at a dead
// webContents, and so an unclaimed pane can be reaped once the restore settles.
export function detachAllPtys(): void {
  for (const entry of ptys.values()) entry.attached = false;
}

export function registerBridge(getWindow: () => BrowserWindow | null): void {
  ipcMain.handle('pty:spawn', (_e, opts: SpawnOptions): string => {
    const paneId = randomUUID();
    // Restore may hand us a cwd that no longer exists; fall back to home.
    // os.homedir() works on Windows too (HOME is usually unset there).
    const home = homedir() || process.cwd();
    const spawnCwd = opts.cwd && existsSync(opts.cwd) ? opts.cwd : home;
    // Inject the pane identity + daemon port so the CLI hooks report back an
    // exact pane<->event correlation and reach our daemon (not mycli's :8899).
    const shell = opts.shell ?? defaultShell();
    const proc = ptySpawn(shell, shellArgs(shell), {
      name: 'xterm-256color',
      cols: opts.cols,
      rows: opts.rows,
      cwd: spawnCwd,
      env: cleanEnv({
        ...(opts.env ?? {}),
        // Advertise 24-bit color so TUIs (Claude Code, bat, delta, syntax
        // highlighters) emit truecolor instead of collapsing onto the 16-color
        // ANSI palette — what iTerm/VS Code set. This is the main reason output
        // looked flat.
        COLORTERM: 'truecolor',
        CERBERUS_PANE_ID: paneId,
        CERBERUS_PORT: String(config.port),
        // Lets the CLI hooks authenticate to the daemon. Deliberately readable
        // by anything in the pane: it isn't a defence against this user's own
        // processes, it's what keeps a web page from POSTing to our loopback
        // port. See cerberus/token.ts.
        CERBERUS_TOKEN: getDaemonToken()
      })
    });
    const entry: PaneProc = { proc, spawnCwd, buf: '', attached: true };
    if (opts.cwd && spawnCwd !== opts.cwd) entry.fallbackCwd = realpathSync(spawnCwd);
    ptys.set(paneId, entry);

    proc.onData((data) => {
      entry.buf = (entry.buf + data).slice(-BUFFER_MAX);
      if (process.platform === 'win32') {
        const cwd = extractOsc7Cwd(data);
        if (cwd) entry.winCwd = cwd;
      }
      // While detached the buffer is the only sink: the replay on attach hands
      // this same output to the terminal, so forwarding now would duplicate it.
      if (entry.attached) getWindow()?.webContents.send('pty:data', paneId, data);
    });
    proc.onExit(({ exitCode }) => {
      if (entry.attached) getWindow()?.webContents.send('pty:exit', paneId, exitCode);
      ptys.delete(paneId);
    });

    return paneId;
  });

  // Panes that outlived the previous renderer, for the restore to claim.
  ipcMain.handle('pty:list', (): string[] => [...ptys.keys()]);

  // Re-own a surviving pty: flips it back to attached and returns its raw
  // output tail for the terminal to replay. Null means the pty is gone (it
  // exited while the window was down) and the caller should spawn a fresh one.
  ipcMain.handle('pty:attach', (_e, paneId: string, cols: number, rows: number): string | null => {
    const entry = ptys.get(paneId);
    if (!entry) return null;
    try {
      entry.proc.resize(cols, rows);
    } catch {
      /* pty gone between the lookup and here */
    }
    // Flipping the flag in the same tick as the buf read is what makes the
    // handoff lossless: no chunk can slip between the snapshot and the resume.
    entry.attached = true;
    return entry.buf;
  });

  // Kill whatever the restore didn't claim, so a pane dropped from the layout
  // can't keep a headless shell (and its `claude`) running forever.
  ipcMain.handle('pty:reap', (_e, keep: string[]): number => {
    const claimed = new Set(keep);
    let killed = 0;
    for (const [id, entry] of ptys) {
      if (claimed.has(id) || entry.attached) continue;
      entry.proc.kill();
      ptys.delete(id);
      killed++;
    }
    return killed;
  });

  ipcMain.on('pty:write', (_e, paneId: string, data: string) => {
    ptys.get(paneId)?.proc.write(data);
  });

  ipcMain.on('pty:resize', (_e, paneId: string, cols: number, rows: number) => {
    // resize throws if the pty already exited; ignore that race.
    try {
      ptys.get(paneId)?.proc.resize(cols, rows);
    } catch {
      /* pty gone */
    }
  });

  ipcMain.on('pty:kill', (_e, paneId: string) => {
    ptys.get(paneId)?.proc.kill();
    ptys.delete(paneId);
  });

  ipcMain.handle('pty:cwd', (_e, paneId: string): string => getPaneCwd(paneId));
  ipcMain.handle(
    'pty:cwds',
    (_e, paneIds: string[]): Record<string, string> => getPaneCwds(paneIds)
  );
}

// Pids of the live pane shells. Each one is a session leader on POSIX, so this
// is also the set of session ids the stray-process scan filters on.
export function ptyShellPids(): number[] {
  const pids: number[] = [];
  for (const { proc } of ptys.values()) {
    try {
      pids.push(proc.pid);
    } catch {
      /* pty exited between the iteration and the read */
    }
  }
  return pids;
}

export function killAllPtys(): void {
  for (const { proc } of ptys.values()) proc.kill();
  ptys.clear();
}
