// Thin per-pane header: star, title and state on the left, operation buttons on
// the right. Buttons dispatch the same 'pane-cmd' window event as the temp
// keymap, tagged with this pane's leafId so they act on their own pane
// regardless of focus.

import { iconButton, iconEl, ICONS, nameButton } from './icons.js';
import { openPaneMoreMenu } from './PaneContextMenu.js';
import { emitPaneCmd, type PaneCmd } from './pane-menu.js';

function button(icon: string, name: string, onClick: () => void): HTMLButtonElement {
  const b = iconButton('pane-btn', icon, name);
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

function separator(): HTMLElement {
  const s = document.createElement('span');
  s.className = 'pane-sep';
  s.setAttribute('aria-hidden', 'true');
  return s;
}

// Hidden by the container query when the header is narrow; the "..." menu offers
// the same commands there (pane-menu.ts).
function wide<T extends HTMLElement>(el: T): T {
  el.classList.add('pane-wide');
  return el;
}

function text(className: string, value: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = value;
  return s;
}

export interface PaneHeader {
  el: HTMLElement;
  setTitle: (title: string) => void;
  /** Press or release the zoom button, and say how many panes it covers. */
  setZoomActive: (active: boolean, hiddenPanes: number) => void;
  setFavoriteActive: (active: boolean) => void;
}

export function makePaneHeader(
  leafId: string,
  focus: () => void,
  opts: { follower?: boolean } = {}
): PaneHeader {
  // Favorites act on a pane's live cwd; follower/read-only panes tail a log and
  // have no interactive shell to cd, so they don't get the star. Same gate for
  // the document list: a follower tails a log outside any project of its own, so
  // it would be listing someone else's markdown.
  const follower = opts.follower === true;
  const cmd = (icon: string, name: string, c: PaneCmd): HTMLButtonElement =>
    button(icon, name, () => emitPaneCmd(c, leafId));

  const header = document.createElement('div');
  header.className = 'pane-header';

  const star = cmd(ICONS.star, 'Add to favorites', 'toggle-favorite');
  star.classList.add('pane-btn-star');

  const title = text('pane-title', '');

  // Shown by .pane.attention. One name for the lot: the words shorten and then
  // go away as the pane narrows, what it means doesn't.
  const attention = document.createElement('span');
  attention.className = 'pane-attention';
  attention.setAttribute('role', 'img');
  attention.setAttribute('aria-label', 'Waiting for permission');
  attention.append(
    iconEl(ICONS.waiting),
    text('long', 'Waiting for permission'),
    text('short', 'Waiting')
  );

  const zoomNote = document.createElement('span');
  zoomNote.className = 'pane-zoom-note';
  zoomNote.hidden = true;
  const zoomNoteText = document.createElement('span');
  zoomNote.append(iconEl(ICONS.layers), zoomNoteText);

  const zoom = cmd(ICONS.expand, 'Zoom pane (Ctrl+B z)', 'zoom');
  zoom.setAttribute('aria-pressed', 'false');

  const more = button(ICONS.more, 'More actions', () => {
    // The same box the container query measures, so the menu can't disagree with
    // what the header is showing.
    const cs = getComputedStyle(header);
    const headerWidth =
      header.getBoundingClientRect().width -
      parseFloat(cs.paddingLeft) -
      parseFloat(cs.paddingRight);
    openPaneMoreMenu(more, { leafId, headerWidth, follower });
  });
  more.setAttribute('aria-haspopup', 'menu');
  more.setAttribute('aria-expanded', 'false');

  const buttons = document.createElement('div');
  buttons.className = 'pane-buttons';
  if (!follower) {
    const docs = cmd(ICONS.doc, 'Project docs', 'open-docs');
    docs.classList.add('pane-btn-docs');
    buttons.append(wide(docs), wide(separator()));
  }
  buttons.append(
    wide(cmd(ICONS.splitRight, 'Split right', 'split-right')),
    wide(cmd(ICONS.splitDown, 'Split down', 'split-down')),
    zoom,
    wide(separator()),
    more,
    separator(),
    cmd(ICONS.close, 'Close pane', 'kill')
  );

  if (!follower) header.append(star);
  header.append(title, attention, zoomNote, buttons);

  // Clicking header background (not a button) focuses the pane.
  header.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return;
    focus();
  });

  return {
    el: header,
    setTitle: (value) => {
      title.textContent = value;
      title.title = value;
    },
    setFavoriteActive: (active) => {
      nameButton(star, active ? 'Remove from favorites' : 'Add to favorites');
      star.classList.toggle('pane-btn-star-active', active);
    },
    setZoomActive: (active, hiddenPanes) => {
      zoom.innerHTML = active ? ICONS.collapse : ICONS.expand;
      nameButton(zoom, active ? 'Restore pane (Ctrl+B z)' : 'Zoom pane (Ctrl+B z)');
      zoom.classList.toggle('on', active);
      zoom.setAttribute('aria-pressed', String(active));
      zoomNote.hidden = !active || hiddenPanes === 0;
      zoomNoteText.textContent = `${hiddenPanes} ${hiddenPanes === 1 ? 'pane' : 'panes'} hidden`;
    }
  };
}
