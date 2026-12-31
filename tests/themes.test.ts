import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { paneState, xtermTheme, type PaneState } from '../src/renderer/themes.js';

const css = readFileSync(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');

function token(theme: 'dark' | 'light', name: string): string {
  const block = css.slice(css.indexOf(`[data-theme='${theme}'] {`));
  return new RegExp(`${name}: (#[0-9a-f]{6});`).exec(block)?.[1] ?? '';
}

describe('xtermTheme', () => {
  // The pane paints the strip its terminal can't fill with whole cells: two
  // values drifting apart show up as a frame around the text.
  it('uses the same backgrounds as the panes in styles.css', () => {
    const names: Record<PaneState, string> = {
      idle: '--pane',
      focused: '--pane-active',
      waiting: '--pane-waiting'
    };
    for (const theme of ['dark', 'light'] as const) {
      for (const state of ['idle', 'focused', 'waiting'] as const) {
        expect(xtermTheme(theme, state).background).toBe(token(theme, names[state]));
      }
      expect(xtermTheme(theme).scrollbarSliderBackground).toBe(token(theme, '--scroll-thumb'));
    }
  });

  // xterm compares the option by identity; a fresh object would repaint.
  it('hands out the same object for the same state', () => {
    expect(xtermTheme('dark', 'focused')).toBe(xtermTheme('dark', 'focused'));
    expect(xtermTheme('dark', 'focused')).not.toBe(xtermTheme('dark', 'idle'));
  });
});

describe('paneState', () => {
  it('lets waiting win over focused', () => {
    expect(paneState(false, false)).toBe('idle');
    expect(paneState(true, false)).toBe('focused');
    expect(paneState(false, true)).toBe('waiting');
    expect(paneState(true, true)).toBe('waiting');
  });
});
