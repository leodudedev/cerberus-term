// In-app confirm modal. Native confirm() would block the Electron event loop and
// freeze the extension bridge, so we resolve a Promise from a real DOM overlay
// instead.

import { createModal, modalBody, modalFooter, textButton } from './modal.js';

let isOpen = false;

export interface ConfirmOptions {
  // Closing a pane destroys a session, so the default action button is red.
  // Reversible choices (a toggle) pass danger:false and get the accent button.
  danger?: boolean;
  // Optional heading above the message, for dialogs that explain rather than
  // just ask. Newlines in `message` are preserved, so it can carry paragraphs.
  title?: string;
}

export function confirmDialog(
  message: string,
  confirmLabel = 'Close',
  opts: ConfirmOptions = {}
): Promise<boolean> {
  return new Promise((resolve) => {
    if (isOpen) {
      resolve(false);
      return;
    }
    isOpen = true;

    const done = (v: boolean): void => {
      modal.close();
      isOpen = false;
      resolve(v);
    };

    const modal = createModal({
      name: opts.title ?? message,
      className: 'confirm-modal',
      role: 'alertdialog',
      ...(opts.title ? { title: opts.title } : {}),
      onDismiss: () => done(false),
      // Enter confirms from anywhere in the dialog, not only on the button.
      onKey: (e) => {
        if (e.key !== 'Enter') return false;
        e.preventDefault();
        e.stopPropagation();
        done(true);
        return true;
      }
    });

    const msg = document.createElement('div');
    msg.className = 'confirm-message';
    msg.id = 'confirm-message';
    msg.textContent = message;
    if (opts.title) modal.el.setAttribute('aria-describedby', msg.id);

    const cancelBtn = textButton('config-cancel', 'Cancel');
    const okBtn = textButton(
      opts.danger === false ? 'config-save' : 'confirm-danger',
      confirmLabel
    );
    cancelBtn.addEventListener('click', () => done(false));
    okBtn.addEventListener('click', () => done(true));

    modal.el.append(modalBody(msg), modalFooter(cancelBtn, okBtn));
    modal.show(okBtn);
  });
}
