import { describe, expect, it } from 'vitest';
import {
  CHECK_INTERVAL_MS,
  canUpdateInApp,
  downloadProgress,
  failureDetail,
  isCheckDue,
  isNewer,
  parseLatestRelease,
  parseUpdateState,
  releasePageUrl,
  shouldOffer,
  updatePrompt,
  type Install
} from '../src/core/updates.js';

describe('isNewer', () => {
  it('compares numerically, not as text', () => {
    expect(isNewer('0.10.0', '0.9.9')).toBe(true);
    expect(isNewer('1.0.0', '0.99.99')).toBe(true);
    expect(isNewer('0.23.3', '0.23.2')).toBe(true);
    expect(isNewer('0.23.2', '0.23.2')).toBe(false);
    expect(isNewer('0.22.9', '0.23.2')).toBe(false);
  });

  it('is false for anything malformed, on either side', () => {
    for (const bad of ['', '1', '1.2', '1.2.3.4', '1.2.3-beta', 'v1.2.3', '01.2.3', ' 9.9.9', '9.9.9\n', '9.9.x', '9999999.0.0']) {
      expect(isNewer(bad, '0.1.0'), JSON.stringify(bad)).toBe(false);
      expect(isNewer('9.9.9', bad), JSON.stringify(bad)).toBe(false);
    }
  });
});

describe('parseLatestRelease', () => {
  it('returns the bare version', () => {
    expect(parseLatestRelease({ tag_name: 'v0.24.0', draft: false, prerelease: false })).toBe('0.24.0');
  });

  it('rejects drafts, prereleases and anything unexpected', () => {
    expect(parseLatestRelease({ tag_name: 'v0.24.0', draft: true })).toBeNull();
    expect(parseLatestRelease({ tag_name: 'v0.24.0', prerelease: true })).toBeNull();
    for (const tag of ['0.24.0', 'v0.24', 'vv0.24.0', 'v0.24.0/../..', 'v0.24.0 --from /tmp', 24, null, undefined]) {
      expect(parseLatestRelease({ tag_name: tag }), String(tag)).toBeNull();
    }
    for (const body of [null, undefined, 'v0.24.0', [], {}]) expect(parseLatestRelease(body)).toBeNull();
  });
});

describe('update state', () => {
  it('keeps what it understands and drops the rest', () => {
    expect(parseUpdateState({ lastCheck: 5, skippedVersion: '1.2.3' })).toEqual({ lastCheck: 5, skippedVersion: '1.2.3' });
    expect(parseUpdateState({ lastCheck: '5', skippedVersion: 'nope' })).toEqual({});
    expect(parseUpdateState(null)).toEqual({});
  });

  it('is due after a week, when never checked, and when the clock went back', () => {
    const now = 1_800_000_000_000;
    expect(isCheckDue(undefined, now)).toBe(true);
    expect(isCheckDue(now - CHECK_INTERVAL_MS, now)).toBe(true);
    expect(isCheckDue(now - CHECK_INTERVAL_MS + 1, now)).toBe(false);
    expect(isCheckDue(now + 1, now)).toBe(true);
  });
});

describe('shouldOffer', () => {
  const base = { latest: '0.24.0', current: '0.23.2', manual: false };

  it('respects a skipped or already dismissed version, for that version only', () => {
    expect(shouldOffer(base)).toBe(true);
    expect(shouldOffer({ ...base, skipped: '0.24.0' })).toBe(false);
    expect(shouldOffer({ ...base, dismissed: '0.24.0' })).toBe(false);
    expect(shouldOffer({ ...base, latest: '0.25.0', skipped: '0.24.0', dismissed: '0.24.0' })).toBe(true);
  });

  it('ignores both when asked by hand, but still needs something newer', () => {
    expect(shouldOffer({ ...base, manual: true, skipped: '0.24.0', dismissed: '0.24.0' })).toBe(true);
    expect(shouldOffer({ ...base, manual: true, latest: '0.23.2' })).toBe(false);
  });
});

describe('what to offer', () => {
  const mac: Install = {
    platform: 'darwin',
    arch: 'arm64',
    packaged: true,
    execPath: '/Applications/Cerberus.app/Contents/MacOS/Cerberus',
    writable: true
  };

  it('updates in the app only for the one install it can handle', () => {
    expect(canUpdateInApp(mac)).toBe(true);
    const others: Partial<Install>[] = [
      { platform: 'linux' },
      { platform: 'win32' },
      { arch: 'x64' },
      { packaged: false },
      { writable: false },
      { execPath: '/Users/me/Applications/Cerberus.app/Contents/MacOS/Cerberus' },
      { execPath: '/private/var/folders/x/AppTranslocation/y/d/Cerberus.app/Contents/MacOS/Cerberus' }
    ];
    for (const o of others) expect(canUpdateInApp({ ...mac, ...o }), JSON.stringify(o)).toBe(false);
  });

  it('names both versions and matches the buttons to the platform', () => {
    const v = { latest: '0.24.0', current: '0.23.2' };
    const inApp = updatePrompt({ ...v, platform: 'darwin', inApp: true });
    expect(inApp.message).toContain('0.24.0');
    expect(inApp.detail).toContain('0.23.2');
    expect(inApp.buttons).toEqual(['Update', 'Later', 'Skip This Version']);
    expect(inApp.detail).not.toContain('curl');

    const otherMac = updatePrompt({ ...v, platform: 'darwin', inApp: false });
    expect(otherMac.buttons[0]).toBe('Open Download Page');
    expect(otherMac.detail).toContain('install.sh | sh');
    expect(updatePrompt({ ...v, platform: 'win32', inApp: false }).detail).not.toContain('curl');
    expect(releasePageUrl('0.24.0')).toBe('https://github.com/leodudedev/cerberus-term/releases/tag/v0.24.0');
  });
});

describe('download output', () => {
  it('reads the latest percentage of a chunk', () => {
    expect(downloadProgress('####   12.3%\r#######   45.0%')).toBeCloseTo(0.45);
    expect(downloadProgress('100.0%')).toBe(1);
    expect(downloadProgress('#=#=#')).toBeNull();
  });

  it('keeps the messages and drops the bar', () => {
    const out = '\r#=#=#   \r##O#-  \r####   12.3%\r\ncurl: (56) reset\nerror: download failed — check\n';
    expect(failureDetail(out)).toBe('curl: (56) reset\nerror: download failed — check');
    expect(failureDetail('####  12.3%')).toBe('');
  });
});
