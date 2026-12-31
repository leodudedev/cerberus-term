// Favorites list overlay. Clicking a row hands its path back to the caller
// (which cds the owning pane) and closes.

import { loadFavorites, removeFavorite } from './favorites.js';
import { iconButton, ICONS } from './icons.js';
import { createModal, hint } from './modal.js';

let isOpen = false;

export function openFavoritesOverlay(onSelect: (path: string) => void): void {
  if (isOpen) return;
  isOpen = true;

  const close = (): void => {
    modal.close();
    isOpen = false;
  };
  const modal = createModal({
    name: 'Favorites',
    title: 'Favorites',
    className: 'favorites-modal',
    onDismiss: close
  });

  const list = document.createElement('div');
  list.className = 'favorites-list';

  const renderList = (): void => {
    list.replaceChildren();
    const favs = loadFavorites();
    if (favs.length === 0) {
      list.append(hint('No favorites yet — star a pane to add one.'));
      return;
    }
    favs.forEach((path, index) => {
      // Closed first: closing gives the focus back to whatever opened the list,
      // and the caller wants it in the pane it just changed directory in.
      const choose = (): void => {
        close();
        onSelect(path);
      };

      const row = document.createElement('div');
      row.className = 'favorites-row';
      row.setAttribute('role', 'button');
      row.setAttribute('aria-label', path);
      row.tabIndex = 0;

      const label = document.createElement('span');
      label.className = 'favorites-path';
      label.textContent = path;
      label.title = path;

      // Revealed on hover and on focus (kept out of the resting visual so the
      // list stays clean, but favorites remain removable without cd-ing back).
      const remove = iconButton('pane-btn favorites-remove', ICONS.close, 'Remove from favorites');
      remove.setAttribute('aria-label', `Remove ${path} from favorites`);
      remove.addEventListener('click', (e) => {
        e.stopPropagation();
        removeFavorite(path);
        renderList();
        // The button is gone with its row: carry on from the one that took its
        // place, or the next Tab would start over from the top.
        const rows = list.querySelectorAll<HTMLElement>('.favorites-row');
        (rows[Math.min(index, rows.length - 1)] ?? modal.el).focus();
      });

      row.append(label, remove);
      row.addEventListener('click', choose);
      row.addEventListener('keydown', (e) => {
        if (e.target !== row || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        choose();
      });
      list.append(row);
    });
  };
  renderList();

  modal.el.append(list);
  modal.show(list.querySelector<HTMLElement>('.favorites-row') ?? modal.el);
}
