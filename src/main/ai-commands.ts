import { spawn } from 'node:child_process';
import { DEFAULT_AI_COMMANDS } from '../core/ai-commands.js';
import { getSettings } from './settings.js';
import { cleanEnv, defaultShell } from './bridge-electron.js';

// Which of the configured AI commands exist. Most are aliases, and only an
// interactive shell knows those: it's asked once, in the background, at launch
// and when the settings change. Half a second is too long for a right-click.

const PROBE_TIMEOUT_MS = 15_000;
// The user's rc files can print anything: these tell our lines from theirs.
const FOUND = '__cerberus_found__';
const DONE = '__cerberus_done__';

let available: string[] = [];
let latestProbe = 0;

export function availableAiCommands(): string[] {
  return available;
}

export function probeScript(shell: string, names: string[]): string {
  const list = names.join(' '); // bare names only, see parseAiCommands
  return shell.split('/').pop() === 'fish'
    ? `for c in ${list}; type -q $c; and echo ${FOUND}$c; end; echo ${DONE}`
    : `for c in ${list}; do type "$c" >/dev/null 2>&1 && echo "${FOUND}$c"; done; echo ${DONE}`;
}

export function probeCommands(shell: string, names: string[]): Promise<string[]> {
  if (names.length === 0) return Promise.resolve([]);
  return new Promise((resolve) => {
    // detached: its own session. An interactive shell would otherwise take over
    // the terminal the app was started from, in dev.
    const child = spawn(shell, ['-ilc', probeScript(shell, names)], {
      env: cleanEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
      detached: true
    });
    let out = '';
    const finish = (): void => {
      clearTimeout(timer);
      const lines = out.split(/\r?\n/);
      resolve(names.filter((n) => lines.some((l) => l.endsWith(FOUND + n))));
    };
    const timer = setTimeout(() => {
      try {
        if (child.pid) process.kill(-child.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
      finish();
    }, PROBE_TIMEOUT_MS);
    child.stdout.on('data', (chunk: Buffer) => {
      out += chunk.toString();
      // Not 'close': something started by an rc file can hold the pipe open.
      if (out.includes(DONE)) finish();
    });
    child.on('error', finish);
    child.on('close', finish);
  });
}

export async function refreshAiCommands(): Promise<void> {
  // PowerShell has its own idea of aliases and profiles: no commands there yet.
  if (process.platform === 'win32') return;
  const probe = ++latestProbe;
  const found = await probeCommands(
    defaultShell(),
    getSettings().aiCommands ?? DEFAULT_AI_COMMANDS
  );
  if (probe === latestProbe) available = found; // a newer probe wins
}
