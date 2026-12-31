// The decisions behind the update check: what counts as newer, when to look
// again, what to offer. Everything that touches the network, the disk or a
// dialog is in main/updater.ts.

const REPO = 'leodudedev/cerberus-term';

export const LATEST_RELEASE_API = `https://api.github.com/repos/${REPO}/releases/latest`;
export const INSTALL_COMMAND = `curl -fsSL https://raw.githubusercontent.com/${REPO}/main/install.sh | sh`;
export const CHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
export const MAC_BUNDLE = '/Applications/Cerberus.app';

type Version = [number, number, number];

// X.Y.Z and nothing else. The result ends up in a URL and in the arguments of
// the installer, so this is also what decides which text may get there.
function parseVersion(value: unknown): Version | null {
  if (typeof value !== 'string') return null;
  const m = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/.exec(value);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

// False whenever either side isn't a plain version: a tag we can't read must
// never turn into an offer to install it.
export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  const i = a.findIndex((n, k) => n !== b[k]);
  return i !== -1 && a[i]! > b[i]!;
}

// The version named by a releases/latest response, or null. The `v` is
// required: the download and release URLs are built with it. The endpoint
// already leaves out drafts and prereleases, so those two are a second lock.
export function parseLatestRelease(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const { tag_name: tag, draft, prerelease } = body as Record<string, unknown>;
  if (draft === true || prerelease === true) return null;
  if (typeof tag !== 'string' || !tag.startsWith('v')) return null;
  const version = tag.slice(1);
  return parseVersion(version) ? version : null;
}

// Built here instead of read from the response, so what the browser is sent to
// can't be anything but our own releases page.
export function releasePageUrl(version: string): string {
  return `https://github.com/${REPO}/releases/tag/v${version}`;
}

// Kept apart from Settings, whose editor writes the whole object back from what
// it has on screen and would drop both of these.
export interface UpdateState {
  lastCheck?: number; // epoch ms of the last check that got an answer
  skippedVersion?: string;
}

export function parseUpdateState(raw: unknown): UpdateState {
  if (!raw || typeof raw !== 'object') return {};
  const { lastCheck, skippedVersion } = raw as Record<string, unknown>;
  return {
    lastCheck: typeof lastCheck === 'number' && Number.isFinite(lastCheck) ? lastCheck : undefined,
    skippedVersion: parseVersion(skippedVersion) ? (skippedVersion as string) : undefined
  };
}

// A last check in the future means the clock was moved back: waiting for it to
// catch up could take years, so that counts as due.
export function isCheckDue(lastCheck: number | undefined, now: number): boolean {
  return lastCheck === undefined || lastCheck > now || now - lastCheck >= CHECK_INTERVAL_MS;
}

export interface Offer {
  latest: string;
  current: string;
  manual: boolean; // asked for from the menu
  skipped?: string; // "Skip This Version", remembered across launches
  dismissed?: string; // already offered in this run
}

// Asking by hand overrides both ways of having said no.
export function shouldOffer(o: Offer): boolean {
  if (!isNewer(o.latest, o.current)) return false;
  return o.manual || (o.latest !== o.skipped && o.latest !== o.dismissed);
}

export interface Install {
  platform: string;
  arch: string;
  packaged: boolean;
  execPath: string;
  writable: boolean; // the bundle and its folder, without elevated rights
}

// Only the one arrangement install.sh handles without asking for anything: a
// copy run from ~/Downloads would end up updating a different one.
export function canUpdateInApp(i: Install): boolean {
  return (
    i.platform === 'darwin' &&
    i.arch === 'arm64' &&
    i.packaged &&
    i.execPath === `${MAC_BUNDLE}/Contents/MacOS/Cerberus` &&
    i.writable
  );
}

export interface UpdatePrompt {
  message: string;
  detail: string;
  buttons: [accept: string, later: string, skip: string];
}

export function updatePrompt(o: {
  latest: string;
  current: string;
  platform: string;
  inApp: boolean;
}): UpdatePrompt {
  const parts = [`You have ${o.current}.`];
  if (o.inApp) {
    parts.push('It downloads in the background, and nothing is closed until you say so.');
  } else if (o.platform === 'darwin') {
    parts.push(
      `To update, quit Cerberus and run this from another terminal, not from a pane:\n\n${INSTALL_COMMAND}`
    );
  }
  return {
    message: `Cerberus ${o.latest} is available`,
    detail: parts.join('\n\n'),
    buttons: [o.inApp ? 'Update' : 'Open Download Page', 'Later', 'Skip This Version']
  };
}

// How far curl's --progress-bar has got, 0 to 1, from a chunk of its output.
export function downloadProgress(chunk: string): number | null {
  const last = [...chunk.matchAll(/(\d{1,3}(?:\.\d)?)%/g)].pop();
  return last ? Math.min(Number(last[1]) / 100, 1) : null;
}

// What install.sh and curl had to say, without the progress bar they share
// stderr with.
export function failureDetail(stderr: string): string {
  return stderr
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter((line) => line && !/^[#=O\-\s]*(\d{1,3}(\.\d)?%)?$/.test(line))
    .join('\n');
}
