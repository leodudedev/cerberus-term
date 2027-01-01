import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { isAiCommand, paneActivityFromPs, parseAiCommands } from '../src/core/ai-commands.js';
import { mergeSettings } from '../src/core/settings.js';

const home = mkdtempSync(join(tmpdir(), 'cerberus-ai-'));
vi.mock('../src/main/settings.js', () => ({ getSettings: () => ({}) }));
vi.mock('../src/main/bridge-electron.js', () => ({
  defaultShell: () => '/bin/bash',
  cleanEnv: () => ({ HOME: home, PATH: '/usr/bin:/bin' })
}));
const { probeCommands } = await import('../src/main/ai-commands.js');
afterAll(() => rmSync(home, { recursive: true }));

describe('parseAiCommands', () => {
  it('keeps bare names and drops anything a shell would interpret', () => {
    expect(
      parseAiCommands([' claude ', 'claude', 'claude-work2', 'rm -rf x', 'a;b', '$(x)', '-l', '', 3])
    ).toEqual(['claude', 'claude-work2']);
  });

  it('survives the settings merge, an empty list included', () => {
    expect(mergeSettings({ aiCommands: ['codex', 'a b'] }).aiCommands).toEqual(['codex']);
    expect(mergeSettings({ aiCommands: [] }).aiCommands).toEqual([]);
    expect(mergeSettings({}).aiCommands).toBeUndefined();
  });
});

describe('isAiCommand', () => {
  it.each(['claude', '/opt/bin/claude --resume', 'claude.exe', 'node /opt/bin/codex', 'node --no-warnings /x/gemini.js'])(
    'recognises %s',
    (c) => expect(isAiCommand(c)).toBe(true)
  );
  it.each(['vim claude', 'node server.js', 'tail -f claude.log', '-zsh', 'claude-stream', 'node'])(
    'leaves %s alone',
    (c) => expect(isAiCommand(c)).toBe(false)
  );
});

describe('paneActivityFromPs', () => {
  const ps = `
  100   100   100 -zsh
  200   200   210 -zsh
  210   210   210 claude
  300   300   310 -zsh
  310   310   310 /usr/bin/python3 /opt/bin/headroom wrap
  311   310   310 claude --resume
  400   400   410 -zsh
  405   405   410 claude -p background
  410   410   410 vim notes.md
  500   500    -1 -zsh`;
  it.each([
    [100, 'shell'],
    [200, 'ai'],
    [300, 'ai'], // behind a wrapper
    [400, 'other'], // an agent in the background doesn't own the pane
    [500, 'unknown'],
    [999, 'unknown']
  ] as const)('shell %i -> %s', (pid, activity) => {
    expect(paneActivityFromPs(ps, pid)).toBe(activity);
  });
});

describe.skipIf(process.platform === 'win32')('probeCommands', () => {
  it('finds aliases, skips what is missing and ignores rc output', async () => {
    writeFileSync(join(home, '.bash_profile'), `printf 'welcome'\nalias my-agent='X=1 ls'\n`);
    expect(await probeCommands('/bin/bash', ['my-agent', 'ls', 'not-installed'])).toEqual([
      'my-agent',
      'ls'
    ]);
  });

  it('gives up quietly on a shell that is not there', async () => {
    expect(await probeCommands('/nope/zsh', ['ls'])).toEqual([]);
  });
});
