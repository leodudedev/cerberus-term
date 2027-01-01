// The AI half of a pane's right-click menu: which commands it offers to start,
// and whether one of those agents is what's running in the pane already.
// Pure and free of node imports, the renderer loads it too. The reads live in
// main/ai-commands.ts.

// What's running in a pane, as far as its menu cares. 'unknown' is a failed
// read: the menu then offers what it always did.
export type PaneActivity = 'shell' | 'ai' | 'other' | 'unknown';

export interface PaneMenuContext {
  activity: PaneActivity;
  // The configured commands this machine really has. Aliases count.
  commands: string[];
}

// Only the ones found on this machine are ever shown.
export const DEFAULT_AI_COMMANDS = ['claude', 'codex', 'claude-leo', 'claude-work2'];

// A bare command name. The names end up in a shell script and in a pane, so
// nothing a shell would interpret gets through, and no arguments either.
const COMMAND_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

export function parseAiCommands(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const names = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter((v) => COMMAND_NAME.test(v));
  return [...new Set(names)];
}

const AI_PROGRAMS = new Set(['claude', 'codex', 'copilot', 'gemini', 'opencode', 'aider']);
const INTERPRETER = /^(node|bun|deno|python[\d.]*)$/;

const programName = (path: string): string =>
  (path.split(/[/\\]/).pop() ?? '').replace(/\.(exe|js|mjs|cjs|py)$/i, '').toLowerCase();

// Whether a command line is one of the agents. Installed through npm or pip
// they run as `node /path/to/codex`: there the script is the program.
export function isAiCommand(commandLine: string): boolean {
  const [bin = '', ...args] = commandLine.trim().split(/\s+/);
  const name = programName(bin);
  if (!INTERPRETER.test(name)) return AI_PROGRAMS.has(name);
  const script = args.find((a) => !a.startsWith('-'));
  return script !== undefined && AI_PROGRAMS.has(programName(script));
}

// Reads `ps -Ao pid=,pgid=,tpgid=,command=`. Every process of the terminal's
// foreground group is looked at, not just its leader: a wrapper that launches
// the agent is the leader, and the agent sits next to it.
export function paneActivityFromPs(output: string, shellPid: number): PaneActivity {
  const rows = output.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(-?\d+)\s+(\S.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), pgid: Number(m[2]), tpgid: Number(m[3]), command: m[4]! }] : [];
  });
  const foreground = rows.find((r) => r.pid === shellPid)?.tpgid;
  if (foreground === undefined || foreground <= 0) return 'unknown';
  if (foreground === shellPid) return 'shell';
  return rows.some((r) => r.pgid === foreground && isAiCommand(r.command)) ? 'ai' : 'other';
}
