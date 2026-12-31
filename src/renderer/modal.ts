import { iconEl, ICONS } from './icons.js';

// The shell every dialog is built on: overlay, role and name, and the part that
// is easy to get subtly wrong seven times over: focus. It stays inside while the
// dialog is up and goes back where it was afterwards, so a keystroke meant for a
// dialog never reaches the shell underneath.

export interface ModalOptions {
  name: string;
  // Extra classes on .config-modal, for its width.
  className?: string;
  // Shown as a heading. A dialog without one is still named by `name`.
  title?: string;
  role?: 'dialog' | 'alertdialog';
  // Esc or a press on the backdrop. Left out, neither closes the dialog.
  onDismiss?(): void;
  // Sees every key before the dialog's own handling. True means it took it.
  onKey?(e: KeyboardEvent): boolean;
}

export interface Modal {
  el: HTMLElement;
  show(initialFocus: HTMLElement): void;
  close(): void;
}

// Dialogs can pile up (Cmd+W over Settings asks before closing the tab). Only
// the last one reacts, or two traps would fight over the focus.
const stack: Modal[] = [];

function tabStops(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]')
  ].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0);
}

// Tab from the last control goes to the first, and back. Shared with the
// full-window document, which covers everything without being one of these.
export function trapTab(e: KeyboardEvent, root: HTMLElement): void {
  const stops = tabStops(root);
  const first = stops[0];
  const last = stops.at(-1);
  if (!first || !last) {
    e.preventDefault();
    return;
  }
  const active = document.activeElement;
  const outside = !root.contains(active) || active === root;
  if (e.shiftKey && (active === first || outside)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (active === last || outside)) {
    e.preventDefault();
    first.focus();
  }
}

export function createModal(opts: ModalOptions): Modal {
  const overlay = document.createElement('div');
  overlay.className = 'config-overlay';
  const el = document.createElement('div');
  el.className = `config-modal ${opts.className ?? ''}`.trim();
  el.setAttribute('role', opts.role ?? 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', opts.name);
  el.tabIndex = -1; // somewhere to put the focus when there's no control for it
  if (opts.title) {
    const h = document.createElement('div');
    h.className = 'settings-title';
    h.textContent = opts.title;
    el.append(h);
  }
  overlay.append(el);

  const opener = document.activeElement as HTMLElement | null;
  let lastFocused: HTMLElement = el;
  const isTop = (): boolean => stack.at(-1) === modal;

  // Capture, so the terminal and the keymap layer never see these keys.
  const onKey = (e: KeyboardEvent): void => {
    if (!isTop() || e.isComposing) return;
    if (opts.onKey?.(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      opts.onDismiss?.();
    } else if (e.key === 'Tab') trapTab(e, el);
  };

  // Tab isn't the only way out: menu shortcuts (new tab, next tab, find) go
  // through main and focus a terminal behind the dialog.
  const onFocusIn = (e: FocusEvent): void => {
    if (!isTop()) return;
    const target = e.target as HTMLElement;
    if (el.contains(target)) lastFocused = target;
    else (lastFocused.isConnected ? lastFocused : el).focus();
  };

  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) opts.onDismiss?.();
  });

  const modal: Modal = {
    el,
    show: (initialFocus) => {
      stack.push(modal);
      document.body.append(overlay);
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('focusin', onFocusIn, true);
      initialFocus.focus();
    },
    close: () => {
      const at = stack.indexOf(modal);
      if (at === -1) return;
      stack.splice(at, 1);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', onFocusIn, true);
      overlay.remove();
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    }
  };
  return modal;
}

export function textButton(
  className: 'config-cancel' | 'config-save' | 'confirm-danger',
  label: string
): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  return b;
}

export function modalBody(...children: (Node | string)[]): HTMLElement {
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.append(...children);
  return body;
}

export function modalFooter(...children: Node[]): HTMLElement {
  const footer = document.createElement('div');
  footer.className = 'config-buttons';
  footer.append(...children);
  return footer;
}

// The failure of a save, next to the button that caused it. Empty means none.
export function errorLine(): { el: HTMLElement; set(message: string): void } {
  const el = document.createElement('div');
  el.className = 'config-error';
  el.setAttribute('role', 'alert');
  return {
    el,
    set: (message) => {
      if (!message) return el.replaceChildren();
      const text = document.createElement('span');
      text.textContent = message;
      el.replaceChildren(iconEl(ICONS.alert), text);
    }
  };
}

// A checkbox drawn as a switch. Named explicitly where it's used: its <label>
// also wraps the notes under it, which would all end up in the name.
export function switchInput(checked: boolean, name: string): HTMLInputElement {
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.className = 'settings-switch';
  i.setAttribute('role', 'switch');
  i.setAttribute('aria-label', name);
  i.checked = checked;
  return i;
}

export function hint(text: string): HTMLElement {
  const el = document.createElement('span');
  el.className = 'settings-hint';
  el.textContent = text;
  return el;
}
