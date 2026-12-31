import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { moreMenuGroups, NARROW_HEADER_PX } from '../src/renderer/pane-menu.js';

const wide = NARROW_HEADER_PX + 1;
const narrow = NARROW_HEADER_PX;

describe('moreMenuGroups', () => {
  it('offers only what has no button of its own when the header is wide', () => {
    expect(moreMenuGroups({ headerWidth: wide, follower: false })).toEqual([
      ['open-favorites', 'config']
    ]);
  });

  it('takes over documents and splits when the header is narrow', () => {
    expect(moreMenuGroups({ headerWidth: narrow, follower: false })).toEqual([
      ['split-right', 'split-down'],
      ['open-docs', 'open-favorites', 'config']
    ]);
  });

  it('never offers favorites or documents on a follower pane', () => {
    expect(moreMenuGroups({ headerWidth: wide, follower: true })).toEqual([['config']]);
    expect(moreMenuGroups({ headerWidth: narrow, follower: true })).toEqual([
      ['split-right', 'split-down'],
      ['config']
    ]);
  });

  // The header hides the buttons in CSS and the menu adds them in here.
  it('switches at the same width as the stylesheet', () => {
    const css = readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
    const rule = /@container pane-header \(max-width: (\d+)px\) \{\s*\.pane-wide/.exec(css);
    expect(Number(rule?.[1])).toBe(NARROW_HEADER_PX);
  });
});
