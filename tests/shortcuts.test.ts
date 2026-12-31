import { describe, expect, it } from 'vitest';
import { keyTokens, SHORTCUT_GROUPS } from '../src/renderer/shortcuts.js';

const show = (keys: string): string =>
  keyTokens(keys)
    .map((t) => (t.isKey ? `[${t.text}]` : t.text))
    .join(' ');

describe('keyTokens', () => {
  it('separates the keys from what joins them', () => {
    expect(show('Cmd+Shift+D')).toBe('[Cmd] + [Shift] + [D]');
    expect(show('% or |')).toBe('[%] or [|]');
    expect(show('h j k l')).toBe('[h] [j] [k] [l]');
    expect(show('Shift + ← ↓')).toBe('[Shift] + [←] [↓]');
    expect(show('Ctrl+Shift+/')).toBe('[Ctrl] + [Shift] + [/]');
  });

  it('leaves no binding with an empty key', () => {
    for (const item of SHORTCUT_GROUPS.flatMap((g) => g.items)) {
      expect(keyTokens(item.keys).every((t) => t.text !== '')).toBe(true);
    }
  });
});
