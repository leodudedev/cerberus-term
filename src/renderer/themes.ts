import type { ITheme } from '@xterm/xterm';

// Light/dark theme. Pref lives in localStorage; 'system' follows the OS. DOM
// colors come from CSS vars keyed on <html data-theme>; xterm needs JS values.

export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'cerberus.theme';

export function getPref(): ThemePref {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
}

export function setPref(pref: ThemePref): void {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    /* ignore */
  }
}

// Dark is the standard-terminal baseline: TUI apps (Claude Code, vim, …) assume a
// dark background and emit light foreground text, which turns invisible on a light
// terminal. So 'system' resolves to dark; light applies only when explicitly chosen.
export function resolve(pref: ThemePref): Theme {
  return pref === 'light' ? 'light' : 'dark';
}

// Full 16-color ANSI palettes. Without these, xterm.js falls back to its built-in
// palette (tuned for a dark background), so on the light theme the ANSI colors and
// dimmed text wash out and become unreadable. Each color keeps its contrast on all
// three backgrounds below, not just on one. Truecolor apps bypass this via
// COLORTERM.
const darkPalette: ITheme = {
  cursor: '#7db2ff',
  cursorAccent: '#0a1220',
  selectionBackground: '#3a4c70',
  // xterm draws its own scrollbar, so the ::-webkit rules can't reach it. Mirrors
  // --scroll-thumb and --scroll-thumb-hover in styles.css.
  scrollbarSliderBackground: '#46536e',
  scrollbarSliderHoverBackground: '#7788a8',
  scrollbarSliderActiveBackground: '#7788a8',
  black: '#3b465c',
  red: '#ff8a8f',
  green: '#8ed6a5',
  yellow: '#f0cf7a',
  blue: '#8bbcff',
  magenta: '#cbabf5',
  cyan: '#7fd0de',
  // Claude Code's slash menu marks the matched prefix and the selected row with
  // brightWhite over a white base, with no background: white has to stay a clear
  // grey or the highlight blends in.
  white: '#aeb8ca',
  brightBlack: '#94a0b6',
  brightRed: '#ffadb0',
  brightGreen: '#b0e8c2',
  brightYellow: '#ffe29c',
  brightBlue: '#b0d2ff',
  brightMagenta: '#dfcbff',
  brightCyan: '#a8e6ef',
  brightWhite: '#ffffff'
};

const lightPalette: ITheme = {
  cursor: '#1d5fcb',
  cursorAccent: '#ffffff',
  selectionBackground: '#c5daff',
  scrollbarSliderBackground: '#a9b4c6',
  scrollbarSliderHoverBackground: '#75839b',
  scrollbarSliderActiveBackground: '#75839b',
  black: '#1c2434',
  red: '#b3222e',
  green: '#1d6b3c',
  yellow: '#7d5300',
  blue: '#1d5fcb',
  magenta: '#7a35b0',
  cyan: '#0f6672',
  white: '#4b566a',
  brightBlack: '#5a6579',
  brightRed: '#b81f4b',
  brightGreen: '#20703a',
  brightYellow: '#8a5800',
  brightBlue: '#2a5fc0',
  brightMagenta: '#8a3fc0',
  brightCyan: '#0b6a86',
  brightWhite: '#0d1524'
};

// What a pane is doing, as its terminal shows it. The colour covers the whole
// pane rather than a frame around it, which is what makes "which one am I typing
// into" and "which one wants me" readable from across the room.
export type PaneState = 'idle' | 'focused' | 'waiting';

// Waiting wins: a pane can hold the focus of a tab that isn't on screen, and
// there the prompt is the thing to know about.
export function paneState(focused: boolean, waiting: boolean): PaneState {
  return waiting ? 'waiting' : focused ? 'focused' : 'idle';
}

// Same values as --pane, --pane-active and --pane-waiting in styles.css.
const surfaces: Record<Theme, Record<PaneState, ITheme>> = {
  dark: {
    idle: { background: '#10141d', foreground: '#c3cbda' },
    focused: { background: '#1b2231', foreground: '#dfe6f3' },
    waiting: { background: '#292310', foreground: '#dfe6f3' }
  },
  light: {
    idle: { background: '#eceff5', foreground: '#2b3547' },
    focused: { background: '#ffffff', foreground: '#0d1524' },
    waiting: { background: '#fff8df', foreground: '#0d1524' }
  }
};

// Built once, so the same state is always the same object: xterm compares the
// theme option by identity, and a new object with equal colours would still
// rebuild the glyph atlas and repaint the terminal.
const build = (palette: ITheme, theme: Theme): Record<PaneState, ITheme> => ({
  idle: { ...palette, ...surfaces[theme].idle },
  focused: { ...palette, ...surfaces[theme].focused },
  waiting: { ...palette, ...surfaces[theme].waiting }
});
const terminalThemes: Record<Theme, Record<PaneState, ITheme>> = {
  dark: build(darkPalette, 'dark'),
  light: build(lightPalette, 'light')
};

export function xtermTheme(theme: Theme, state: PaneState = 'idle'): ITheme {
  return terminalThemes[theme][state];
}

// Find-bar highlight colors. Amber rather than the accent: the accent is already
// the cursor and the focused pane, and a match has to read as a different kind of
// mark. #RRGGBB only — the search addon rejects rgba().
const darkSearch = {
  matchBackground: '#57470f',
  matchOverviewRuler: '#ffd23f',
  activeMatchBackground: '#a37a00',
  activeMatchBorder: '#ffd23f',
  activeMatchColorOverviewRuler: '#ffd23f'
};
const lightSearch = {
  matchBackground: '#ffe9a0',
  matchOverviewRuler: '#7d5300',
  activeMatchBackground: '#ffc21f',
  activeMatchBorder: '#7d5300',
  activeMatchColorOverviewRuler: '#7d5300'
};

export function searchDecorations(theme: Theme): typeof darkSearch {
  return theme === 'light' ? lightSearch : darkSearch;
}

// Apply a pref: set <html data-theme> and broadcast so live terminals restyle.
export function applyPref(pref: ThemePref): Theme {
  const theme = resolve(pref);
  document.documentElement.dataset['theme'] = theme;
  window.dispatchEvent(new CustomEvent<Theme>('theme-change', { detail: theme }));
  return theme;
}

// Cycle dark<->light (an explicit choice; leaves 'system' behind).
export function toggleTheme(): void {
  const next: ThemePref = resolve(getPref()) === 'dark' ? 'light' : 'dark';
  setPref(next);
  applyPref(next);
}

export function currentTheme(): Theme {
  return resolve(getPref());
}
