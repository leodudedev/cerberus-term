import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { moreMenuGroups } from '../src/renderer/pane-menu.js';

describe('moreMenuGroups', () => {
  it('takes over everything a narrow header has no room for', () => {
    expect(moreMenuGroups({ follower: false })).toEqual([
      ['split-right', 'split-down'],
      ['open-docs', 'open-favorites', 'config']
    ]);
  });

  it('never offers favorites or documents on a follower pane', () => {
    expect(moreMenuGroups({ follower: true })).toEqual([['split-right', 'split-down'], ['config']]);
  });

  // The header hides its buttons and the "..." in CSS: one width for both.
  it('swaps buttons and menu at the same width', () => {
    const css = readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
    const wide = /\(max-width: (\d+)px\) \{\s*\.pane-wide/.exec(css);
    const narrow = /\(width > (\d+)px\) \{\s*\.pane-narrow/.exec(css);
    expect(wide?.[1]).toBeDefined();
    expect(narrow?.[1]).toBe(wide?.[1]);
  });
});
