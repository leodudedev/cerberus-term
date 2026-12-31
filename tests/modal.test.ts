// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { confirmDialog } from '../src/renderer/ConfirmDialog.js';
import { openHooksConsent } from '../src/renderer/HooksConsent.js';
import { installKeymap } from '../src/renderer/keymap.js';

// Stands in for a terminal: whatever reaches it would have reached the shell.
function terminal() {
  const el = document.createElement('textarea');
  const keys = vi.fn();
  el.addEventListener('keydown', (e) => keys(e.key));
  document.body.append(el);
  el.focus();
  return { el, keys };
}

const press = (key: string, init: KeyboardEventInit = {}): void => {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  );
};

afterEach(() => document.body.replaceChildren());

describe('confirmDialog', () => {
  it('opens on the action, and Enter confirms', async () => {
    const { el, keys } = terminal();
    const answer = confirmDialog('Close this pane?');
    expect(document.activeElement?.className).toBe('confirm-danger');
    press('Enter');
    expect(await answer).toBe(true);
    expect(document.activeElement).toBe(el);
    expect(keys).not.toHaveBeenCalled();
  });

  it('is cancelled by Esc', async () => {
    const answer = confirmDialog('Close this pane?');
    press('Escape');
    expect(await answer).toBe(false);
    expect(document.querySelector('.config-overlay')).toBeNull();
  });

  it('takes the focus back when something behind it grabs it', async () => {
    const { el } = terminal();
    const answer = confirmDialog('Close this pane?');
    el.focus(); // a new tab opened from the app menu does this
    expect(document.activeElement?.className).toBe('confirm-danger');
    press('Escape');
    await answer;
  });

  it('answers only the dialog on top', async () => {
    const consent = openHooksConsent([
      {
        id: 'claude',
        label: 'Claude Code',
        file: '~/.claude/settings.json',
        events: ['Notification'],
        command: 'notify.sh',
        available: true,
        installed: false
      } as unknown as Parameters<typeof openHooksConsent>[0][number]
    ]);
    const answer = confirmDialog('Close this tab?');
    press('Escape');
    expect(await answer).toBe(false);

    // The consent dialog records an answer, so Esc must not close it.
    press('Escape');
    expect(document.querySelector('.hooks-modal')).not.toBeNull();
    document.querySelector<HTMLButtonElement>('.config-cancel')!.click();
    expect(await consent).toEqual([]);
  });
});

describe('installKeymap', () => {
  it('leaves the leader alone while a dialog is up', async () => {
    installKeymap();
    const action = vi.fn();
    window.addEventListener('cerberus-action', action);

    const answer = confirmDialog('Close this pane?');
    press('b', { ctrlKey: true });
    press('x');
    expect(action).not.toHaveBeenCalled();
    press('Escape');
    await answer;

    press('b', { ctrlKey: true });
    press('x');
    expect(action).toHaveBeenCalledOnce();
  });
});
