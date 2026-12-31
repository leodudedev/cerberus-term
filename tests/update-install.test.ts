import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// install.sh and update-helper.sh run for real, against a fake bundle and a
// fake release in a temp dir.
//
// The scripts deliberately have no option or variable that redirects where they
// download from or install to: anything of the sort could be set by accident,
// or by someone else. The tests run a copy with those two constants rewritten,
// and refuse to run at all if they can't find them.

const ASSET = 'Cerberus-mac-arm64.zip';
const SUMS = 'SHA256SUMS-macOS.txt';
const isMac = process.platform === 'darwin';

let root: string;
const at = (...p: string[]): string => join(root, ...p);
const app = (): string => at('Applications', 'Cerberus.app');
const installed = (): string => readFileSync(join(app(), 'Contents', 'version'), 'utf8');

function script(path: string, body: string): void {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}

function makeBundle(dir: string, version: string): void {
  mkdirSync(join(dir, 'Cerberus.app', 'Contents', 'MacOS'), { recursive: true });
  script(join(dir, 'Cerberus.app', 'Contents', 'MacOS', 'Cerberus'), 'exit 0');
  writeFileSync(join(dir, 'Cerberus.app', 'Contents', 'version'), version);
}

function rewriteInstaller(to: string): void {
  let source = readFileSync(resolve('install.sh'), 'utf8');
  const swap = (from: string, value: string): void => {
    if (source.split(from).length !== 2) throw new Error(`install.sh: expected exactly one ${from}`);
    source = source.replace(from, () => value);
  };
  swap('MAC_DIR="/Applications"', `MAC_DIR="${at('Applications')}"`);
  swap('RELEASES="https://github.com/${REPO}/releases"', `RELEASES="${pathToFileURL(at('releases')).href}"`);
  writeFileSync(to, source);
}

const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  HOME: at('home'),
  TMPDIR: at('tmp'),
  PATH: `${at('shims')}:/usr/bin:/bin:/usr/sbin:/sbin`,
  ...extra
});

function install(args: string[], extra?: Record<string, string>): { code: number | null; out: string } {
  const r = spawnSync('/bin/sh', [at('install.sh'), ...args], { env: env(extra), encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}

// The stage as the app leaves it when it hands over to the helper.
function stage(): string {
  const dir = at('stage');
  const r = install(['--version', '9.9.9', '--download-only', dir]);
  expect(r.code, r.out).toBe(0);
  rewriteInstaller(join(dir, 'install.sh'));
  writeFileSync(join(dir, 'update-helper.sh'), readFileSync(resolve('resources/updater/update-helper.sh')));
  return dir;
}

async function runHelper(dir: string, pid: number, maxWait = 20): Promise<number | null> {
  const child = spawn(
    '/bin/sh',
    [join(dir, 'update-helper.sh'), String(pid), dir, app(), at('update.log'), at('result'), String(maxWait)],
    { env: env(), stdio: 'ignore' }
  );
  return new Promise((done) => child.on('close', done));
}

const result = (): string => readFileSync(at('result'), 'utf8').trim();
const log = (): string => readFileSync(at('update.log'), 'utf8');
const opened = (): string => (existsSync(at('opened')) ? readFileSync(at('opened'), 'utf8').trim() : '');

describe.skipIf(process.platform === 'win32')('update scripts', () => {
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'cerberus update-')); // the space is on purpose
    for (const d of ['Applications', 'home', 'tmp', 'shims', 'releases/download/v9.9.9', 'build']) {
      mkdirSync(at(d), { recursive: true });
    }
    makeBundle(at('Applications'), 'old');
    makeBundle(at('build'), 'new');

    // A Cerberus open on this machine must not decide these tests, and neither
    // must the machine's own OS.
    script(at('shims', 'uname'), 'case "$1" in -s) echo Darwin ;; -m) echo arm64 ;; esac');
    script(at('shims', 'ps'), `cat "${at('ps-output')}" 2>/dev/null`);
    script(at('shims', 'open'), `printf '%s\\n' "$1" >>"${at('opened')}"`);
    script(at('shims', 'sudo'), `touch "${at('sudo-called')}"; exit 1`);
    const zip = at('releases/download/v9.9.9', ASSET);
    if (isMac) {
      spawnSync('/usr/bin/ditto', ['-c', '-k', '--keepParent', at('build', 'Cerberus.app'), zip]);
    } else {
      // No ditto off macOS: a tar stands in for the zip, unpacked by a stand-in.
      spawnSync('tar', ['-cf', zip, '-C', at('build'), 'Cerberus.app']);
      script(at('shims', 'ditto'), 'tar -xf "$3" -C "$4"');
      script(at('shims', 'xattr'), 'exit 0');
    }
    const hash = createHash('sha256').update(readFileSync(zip)).digest('hex');
    writeFileSync(at('releases/download/v9.9.9', SUMS), `${hash}  ${ASSET}\n`);
    rewriteInstaller(at('install.sh'));
  });

  afterEach(() => {
    chmodSync(at('Applications'), 0o755);
    rmSync(root, { recursive: true, force: true });
  });

  // Nothing but the app may be left in the folder, whatever happened.
  const expectOnly = (version: string): void => {
    expect(readdirSync(at('Applications'))).toEqual(['Cerberus.app']);
    expect(installed()).toBe(version);
  };

  describe('install.sh', () => {
    it('still installs in one go, with or without a previous version', () => {
      const r = install(['--version', '9.9.9']);
      expect(r.code, r.out).toBe(0);
      expectOnly('new');
      rmSync(app(), { recursive: true });
      expect(install(['--version', 'v9.9.9']).code).toBe(0);
      expectOnly('new');
      expect(readdirSync(at('tmp'))).toEqual([]);
    });

    it('refuses while the app is running, or from one of its panes', () => {
      expect(install(['--version', '9.9.9'], { CERBERUS_PANE_ID: 'p1' }).code).toBe(1);
      writeFileSync(at('ps-output'), '/Applications/Cerberus.app/Contents/MacOS/Cerberus\n');
      expect(install(['--version', '9.9.9']).out).toContain('Cerberus is running');
      expectOnly('old');
    });

    it('downloads without installing, app open or not', () => {
      writeFileSync(at('ps-output'), '/Applications/Cerberus.app/Contents/MacOS/Cerberus\n');
      const r = install(['--version', '9.9.9', '--download-only', at('stage')], { CERBERUS_PANE_ID: 'p1' });
      expect(r.code, r.out).toBe(0);
      expect(readdirSync(at('stage')).sort()).toEqual([ASSET, SUMS]);
      expectOnly('old');
    });

    it('fails the download on a bad checksum and on a missing release', () => {
      writeFileSync(at('releases/download/v9.9.9', SUMS), `${'0'.repeat(64)}  ${ASSET}\n`);
      const r = install(['--version', '9.9.9', '--download-only', at('stage')]);
      expect(r.code).toBe(1);
      expect(r.out).toContain('checksum mismatch');
      expect(install(['--version', '8.8.8', '--download-only', at('stage')]).out).toContain('download failed');
      expectOnly('old');
    });

    it('rejects options that contradict each other or miss their value', () => {
      expect(install(['--from', at('a'), '--download-only', at('b')]).code).toBe(1);
      expect(install(['--from']).code).toBe(1);
      expect(install(['--from', '']).code).toBe(1);
      expect(install(['--from', at('empty')]).code).toBe(1);
      expectOnly('old');
    });

    it.skipIf(process.getuid?.() === 0)('never reaches for sudo with --no-sudo', () => {
      const dir = stage();
      chmodSync(at('Applications'), 0o555);
      const r = install(['--from', dir, '--no-sudo']);
      expect(r.code).toBe(1);
      expect(r.out).toContain('without elevated rights');
      expect(existsSync(at('sudo-called'))).toBe(false);
      expectOnly('old');
    });

    it('restores the old app when killed between the two renames', () => {
      const dir = stage();
      script(at('shims', 'mv'), '/bin/mv "$@" || exit 1\ncase "$2" in */old.app) kill -TERM $PPID ;; esac');
      const r = install(['--from', dir, '--no-sudo']);
      expect(r.code).toBe(143);
      expect(r.out).toContain('previous version restored');
      expectOnly('old');
    });

    it('keeps the old app where it says when even restoring fails', () => {
      const dir = stage();
      script(at('shims', 'mv'), 'case "$2" in */Applications/Cerberus.app) exit 1 ;; esac\nexec /bin/mv "$@"');
      const r = install(['--from', dir, '--no-sudo']);
      expect(r.code).toBe(1);
      const kept = /it is in (.*\/old\.app)/.exec(r.out)?.[1];
      expect(readFileSync(join(kept!, 'Contents', 'version'), 'utf8')).toBe('old');
    });
  });

  describe('update-helper.sh', () => {
    const DEAD = 2 ** 30; // above any pid either system hands out

    it('waits for the app to quit, installs, reopens and cleans up', async () => {
      const dir = stage();
      const running = spawn('sleep', ['60']);
      const helper = runHelper(dir, running.pid!);
      await new Promise((r) => setTimeout(r, 1200));
      expectOnly('old');
      expect(opened()).toBe('');
      running.kill();
      expect(await helper, log()).toBe(0);
      expectOnly('new');
      expect(result()).toBe('installed');
      expect(opened()).toBe(app());
      expect(existsSync(dir)).toBe(false);
    });

    it('reopens the old app when the download no longer matches its checksum', async () => {
      const dir = stage();
      writeFileSync(join(dir, ASSET), 'tampered');
      await runHelper(dir, DEAD);
      expectOnly('old');
      expect(result()).toBe('failed');
      expect(log()).toContain('checksum mismatch');
      expect(opened()).toBe(app());
    });

    it('puts the old app back and reopens it when the swap fails halfway', async () => {
      const dir = stage();
      script(at('shims', 'mv'), 'case "$1" in */new.app) exit 1 ;; esac\nexec /bin/mv "$@"');
      await runHelper(dir, DEAD);
      expectOnly('old');
      expect(result()).toBe('failed');
      expect(log()).toContain('previous version restored');
      expect(opened()).toBe(app());
    });

    it('touches nothing when the app never quits', async () => {
      const dir = stage();
      const running = spawn('sleep', ['60']);
      try {
        expect(await runHelper(dir, running.pid!, 1)).toBe(1);
      } finally {
        running.kill();
      }
      expectOnly('old');
      expect(result()).toBe('timeout');
      expect(opened()).toBe('');
    });

    it('tries again when the system refuses to open the app at first', async () => {
      const dir = stage();
      script(
        at('shims', 'open'),
        `[ -e "${at('refused')}" ] || { touch "${at('refused')}"; exit 1; }\nprintf '%s\\n' "$1" >>"${at('opened')}"`
      );
      expect(await runHelper(dir, DEAD)).toBe(0);
      expect(opened()).toBe(app());
    });
  });
});
