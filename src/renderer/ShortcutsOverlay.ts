import { createModal, hint, modalFooter, textButton } from './modal.js';
import { keyTokens, SHORTCUT_GROUPS } from './shortcuts.js';

// Read-only cheat sheet for every binding (tab bar "?" button, Ctrl+B ?, or
// Help -> Keyboard Shortcuts). There's nothing to save, so it closes on Esc,
// backdrop, or the one button.

let open = false;

export function openShortcutsOverlay(): void {
  if (open) return;
  open = true;

  const close = (): void => {
    modal.close();
    open = false;
  };
  const modal = createModal({
    name: 'Keyboard shortcuts',
    title: 'Keyboard shortcuts',
    className: 'shortcuts-modal',
    onDismiss: close
  });

  const list = document.createElement('div');
  list.className = 'shortcuts-list';
  // The sheet is longer than most windows, and this is the only way to scroll it
  // without a pointer.
  list.tabIndex = 0;
  list.setAttribute('role', 'region');
  list.setAttribute('aria-label', 'Shortcuts');

  for (const group of SHORTCUT_GROUPS) {
    if (group.items.length === 0) continue; // platform-only group, nothing to show

    const groupTitle = document.createElement('div');
    groupTitle.className = 'shortcuts-group';
    groupTitle.textContent = group.title;
    list.append(groupTitle);
    if (group.hint) list.append(hint(group.hint));

    for (const item of group.items) {
      const row = document.createElement('div');
      row.className = 'shortcuts-row';

      const keys = document.createElement('div');
      keys.className = 'shortcuts-keys';
      for (const { text, isKey } of keyTokens(item.keys)) {
        if (!isKey) {
          keys.append(text);
          continue;
        }
        const kbd = document.createElement('kbd');
        kbd.textContent = text;
        keys.append(kbd);
      }

      const label = document.createElement('div');
      label.className = 'shortcuts-label';
      label.textContent = item.label;

      row.append(keys, label);
      list.append(row);
    }
  }

  const closeBtn = textButton('config-cancel', 'Close');
  closeBtn.addEventListener('click', close);

  modal.el.append(list, modalFooter(closeBtn));
  modal.show(closeBtn);
}
