// The two menus of a pane: right-click on its terminal, and "..." in its header.
// One implementation, because everything hard about a menu (focus, arrows,
// closing) is the same for both. Commands go out as the 'pane-cmd' event the
// header buttons use, so Workspace.handlePaneCmd stays the one place that runs
// them.

import type { PaneMenuContext } from '../core/ai-commands.js';
import { ICONS } from './icons.js';
import { emitPaneCmd, moreMenuGroups, type PaneCmd } from './pane-menu.js';
import { IS_MAC } from './shortcuts.js';

interface MenuItem {
  label: string;
  icon: string;
  kbd?: string;
  run(): void;
}

// The Cmd combos test metaKey (Terminal.ts), which off macOS is the Windows key:
// no hint there rather than a wrong one.
const mac = (keys: string): { kbd?: string } => (IS_MAC ? { kbd: keys } : {});

const COMMANDS: Partial<Record<PaneCmd, Omit<MenuItem, 'run'>>> = {
  'split-right': { label: 'Split Right', icon: ICONS.splitRight, ...mac('⌘D') },
  'split-down': { label: 'Split Down', icon: ICONS.splitDown, ...mac('⇧⌘D') },
  'open-docs': { label: 'Project Docs', icon: ICONS.doc },
  'open-favorites': { label: 'Switch to Favorite…', icon: ICONS.favorites },
  config: { label: 'Project Config', icon: ICONS.config },
  kill: { label: 'Close Pane', icon: ICONS.close, ...mac('⌘K') }
};

function command(cmd: PaneCmd, leafId: string): MenuItem {
  return { label: cmd, icon: '', ...COMMANDS[cmd], run: () => emitPaneCmd(cmd, leafId) };
}

let closeOpen: (() => void) | null = null;

interface MenuPlacement {
  name: string;
  // Given the menu's size, where its top-left corner goes. Clamped to the
  // window afterwards.
  at(width: number, height: number): { x: number; y: number };
  // The button that opened it, if one did: pressing it again closes the menu.
  trigger?: HTMLElement;
}

function openMenu(groups: MenuItem[][], { name, at, trigger }: MenuPlacement): void {
  closeOpen?.(); // only one menu open at a time

  const menu = document.createElement('div');
  menu.className = 'context-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', name);

  // Where the focus goes back to: the terminal for a right-click, the button for
  // "...". An item that moves it elsewhere runs after this, so it wins.
  const opener = document.activeElement as HTMLElement | null;

  const close = (restoreFocus = true): void => {
    menu.remove();
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', onResize);
    trigger?.setAttribute('aria-expanded', 'false');
    closeOpen = null;
    if (restoreFocus && opener?.isConnected) opener.focus({ preventScroll: true });
  };

  const items: HTMLButtonElement[] = [];
  groups.forEach((group, i) => {
    if (i > 0) {
      const sep = document.createElement('div');
      sep.className = 'context-menu-sep';
      sep.setAttribute('role', 'separator');
      menu.append(sep);
    }
    for (const { label, icon, kbd, run } of group) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'context-menu-item';
      b.setAttribute('role', 'menuitem');
      b.tabIndex = -1;
      b.innerHTML = icon;
      b.append(label);
      if (kbd) {
        const hint = document.createElement('kbd');
        hint.textContent = kbd;
        b.append(hint);
      }
      b.addEventListener('click', () => {
        close();
        run();
      });
      // One highlighted row, not one for the pointer and one for the arrows.
      b.addEventListener('pointermove', () => {
        if (document.activeElement !== b) b.focus({ preventScroll: true });
      });
      items.push(b);
      menu.append(b);
    }
  });

  // Fixed coordinates: after a resize it would hang over some other pane.
  const onResize = (): void => close();

  // Something else took the focus (Settings from the app menu, a new tab): the
  // menu goes away and leaves it there.
  menu.addEventListener('focusout', (e) => {
    if (e.relatedTarget && !menu.contains(e.relatedTarget as Node)) close(false);
  });

  const onOutside = (e: PointerEvent): void => {
    const target = e.target as Node;
    if (menu.contains(target) || trigger?.contains(target)) return;
    close();
  };

  // On the document, not on the menu: while it's up no key belongs to anything
  // else, wherever the focus is. Enter and Space are left to the browser, which
  // turns them into a click on the focused item.
  const onKey = (e: KeyboardEvent): void => {
    e.stopPropagation();
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const to = (i: number): void => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') to(at + 1);
    else if (e.key === 'ArrowUp') to(at < 0 ? -1 : at - 1);
    else if (e.key === 'Home') to(0);
    else if (e.key === 'End') to(-1);
    else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      close();
    }
  };

  document.body.append(menu);
  const r = menu.getBoundingClientRect();
  const { x, y } = at(r.width, r.height);
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;

  document.addEventListener('pointerdown', onOutside, true);
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('resize', onResize);
  trigger?.setAttribute('aria-expanded', 'true');
  closeOpen = close;
  items[0]?.focus({ preventScroll: true });
}

export interface PaneContextMenuOptions extends PaneMenuContext {
  leafId: string;
  // Follower/read-only panes have no live shell to cd, so the header hides
  // their star, and this menu their favorites.
  showFavorites: boolean;
  isFavorite: boolean;
  clearScreen(): void;
  runCommand(name: string): void;
}

export function openPaneContextMenu(x: number, y: number, opts: PaneContextMenuOptions): void {
  const { leafId, showFavorites, isFavorite, activity, commands } = opts;
  const star: MenuItem = {
    label: isFavorite ? 'Remove from Favorites' : 'Add to Favorites',
    icon: ICONS.star,
    run: () => emitPaneCmd('toggle-favorite', leafId)
  };
  const placement: MenuPlacement = { name: 'Pane', at: () => ({ x, y }) };
  // An agent owns the screen and the keyboard: clearing it or sending it a `cd`
  // makes no sense, and closing it is too easy to hit by mistake from here.
  if (activity === 'ai' && showFavorites) {
    openMenu([[star]], placement);
    return;
  }
  // Only at the prompt: in vim or a build the name would be typed into it.
  const starters = activity === 'shell' && showFavorites ? commands : [];
  openMenu(
    [
      ...(starters.length > 0
        ? [starters.map((name) => ({ label: name, icon: ICONS.run, run: () => opts.runCommand(name) }))]
        : []),
      [{ label: 'Clear Terminal', icon: ICONS.clear, run: opts.clearScreen }],
      ...(showFavorites ? [[star, command('open-favorites', leafId)]] : []),
      [command('kill', leafId)]
    ],
    placement
  );
}

export interface PaneMoreMenuOptions {
  leafId: string;
  follower: boolean;
}

export function openPaneMoreMenu(trigger: HTMLElement, opts: PaneMoreMenuOptions): void {
  if (trigger.getAttribute('aria-expanded') === 'true') {
    closeOpen?.();
    return;
  }
  const groups = moreMenuGroups(opts).map((g) => g.map((cmd) => command(cmd, opts.leafId)));
  const r = trigger.getBoundingClientRect();
  openMenu(groups, {
    name: 'More actions',
    at: (width) => ({ x: r.right - width, y: r.bottom + 3 }),
    trigger
  });
}
