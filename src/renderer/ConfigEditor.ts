// In-app `.cerberus.json` editor: a modal with the JSON in a textarea, the
// target path, and Save/Cancel. One modal at a time.

import { createModal, errorLine, modalBody, modalFooter, textButton } from './modal.js';

let open = false;

export async function openConfigEditor(paneId: string): Promise<void> {
  if (open) return;
  open = true;

  const target = await window.cerberusConfig.resolve(paneId);

  const close = (): void => {
    modal.close();
    open = false;
  };
  const modal = createModal({
    name: 'Project config',
    title: 'Project config',
    className: 'project-config-modal',
    onDismiss: close
  });

  const pathLabel = document.createElement('div');
  pathLabel.className = 'config-path';
  pathLabel.textContent = target.path + (target.exists ? '' : ' (new)');

  const textarea = document.createElement('textarea');
  textarea.className = 'config-textarea';
  textarea.setAttribute('aria-label', '.cerberus.json');
  textarea.value = target.content;
  textarea.spellcheck = false;

  const error = errorLine();
  const cancelBtn = textButton('config-cancel', 'Cancel');
  const saveBtn = textButton('config-save', 'Save');

  cancelBtn.addEventListener('click', close);
  // The red border is about the text that was refused, not the one being fixed.
  textarea.addEventListener('input', () => textarea.classList.remove('invalid'));

  saveBtn.addEventListener('click', async () => {
    error.set('');
    textarea.classList.remove('invalid');
    const res = await window.cerberusConfig.save(target.path, textarea.value);
    if (res.ok) {
      close();
    } else {
      error.set(res.error);
      textarea.classList.add('invalid');
    }
  });

  modal.el.append(modalBody(pathLabel, textarea), modalFooter(error.el, cancelBtn, saveBtn));
  modal.show(textarea);
}
