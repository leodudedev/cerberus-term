// What the "..." button of a pane header offers, kept apart from the DOM so the
// two things that change it, width and pane kind, can be tested.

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

// At or below this the header drops documents and splits (the @container rule on
// .pane-wide in styles.css), and the menu picks them up. The two numbers have to
// match, or a command is in both places or in neither.
export const NARROW_HEADER_PX = 420;

export interface MoreMenuContext {
  // Content width, which is what the container query measures.
  headerWidth: number;
  // A follower tails a log: no shell to cd, no project of its own. No favorites
  // and no documents, exactly as in its header.
  follower: boolean;
}

// Commands in order, grouped: a separator goes between groups.
export function moreMenuGroups({ headerWidth, follower }: MoreMenuContext): PaneCmd[][] {
  const narrow = headerWidth <= NARROW_HEADER_PX;
  const groups: PaneCmd[][] = [
    narrow ? ['split-right', 'split-down'] : [],
    [
      ...(narrow && !follower ? (['open-docs'] as const) : []),
      ...(follower ? [] : (['open-favorites'] as const)),
      'config'
    ]
  ];
  return groups.filter((g) => g.length > 0);
}
