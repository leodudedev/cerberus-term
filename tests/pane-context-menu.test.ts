// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openPaneContextMenu } from '../src/renderer/PaneContextMenu.js';
import type { PaneActivity } from '../src/core/ai-commands.js';

const runCommand = vi.fn();
function labels(activity: PaneActivity, showFavorites = true, isFavorite = true): string[] {
  openPaneContextMenu(0, 0, {
    activity,
    commands: ['claude', 'codex'],
    leafId: 'leaf',
    showFavorites,
    isFavorite,
    clearScreen: () => {},
    runCommand
  });
  return [...document.querySelectorAll('.context-menu-item')].map(
    (b) => [...b.childNodes].find((n) => n.nodeType === Node.TEXT_NODE)?.textContent ?? ''
  );
}
const USUAL = ['Clear Terminal', 'Remove from Favorites', 'Switch to Favorite…', 'Close Pane'];

describe('openPaneContextMenu', () => {
  beforeEach(() => {
    document.body.replaceChildren();
    runCommand.mockClear();
  });

  it('offers the AI commands at the prompt and runs the clicked one', () => {
    expect(labels('shell')).toEqual(['claude', 'codex', ...USUAL]);
    document.querySelectorAll<HTMLButtonElement>('.context-menu-item')[1]!.click();
    expect(runCommand).toHaveBeenCalledWith('codex');
  });

  it('leaves only the favorite toggle in an AI session', () => {
    expect(labels('ai')).toEqual(['Remove from Favorites']);
    expect(labels('ai', true, false)).toEqual(['Add to Favorites']);
  });

  it('keeps the usual menu for any other program, and when it cannot tell', () => {
    expect(labels('other')).toEqual(USUAL);
    expect(labels('unknown')).toEqual(USUAL);
  });

  it('never leaves a follower without a menu', () => {
    expect(labels('ai', false)).toEqual(['Clear Terminal', 'Close Pane']);
    expect(labels('shell', false)).toEqual(['Clear Terminal', 'Close Pane']);
  });
});
