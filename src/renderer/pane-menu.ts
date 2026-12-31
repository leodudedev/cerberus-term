// What the "..." button of a pane header offers, kept apart from the DOM so it
// can be tested.

export type PaneCmd =
  | 'split-right'
  | 'split-down'
  | 'kill'
  | 'config'
  | 'toggle-favorite'
  | 'open-favorites'
  | 'open-docs'
  | 'zoom';

// Buttons and menus never act on a pane themselves: they name the leaf and let
// Workspace.handlePaneCmd run it, kill confirm included.
export function emitPaneCmd(cmd: PaneCmd, leafId: string): void {
  window.dispatchEvent(new CustomEvent('pane-cmd', { detail: { cmd, leafId } }));
}

export interface MoreMenuContext {
  // A follower tails a log: no shell to cd, no project of its own. No favorites
  // and no documents, exactly as in its header.
  follower: boolean;
}

// The "..." button only exists on a narrow header (.pane-narrow in styles.css),
// so this is everything that header has no room for. Commands in order, grouped:
// a separator goes between groups.
export function moreMenuGroups({ follower }: MoreMenuContext): PaneCmd[][] {
  return [
    ['split-right', 'split-down'],
    follower ? ['config'] : ['open-docs', 'open-favorites', 'config']
  ];
}
