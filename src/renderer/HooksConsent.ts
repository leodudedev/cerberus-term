import type { HookTargetStatus } from '../core/settings.js';
import { createModal, hint, modalBody, modalFooter, switchInput, textButton } from './modal.js';

// First-run consent for the one thing Cerberus does outside its own files:
// registering notification hooks in other tools' config. It names every file,
// event and command up front rather than reporting them afterwards.
//
// Deliberately not dismissible with Escape or a click outside. Those record no
// answer, which leaves only two bad options — ask again on every launch, or
// read the silence as a yes. Two buttons cost one click and remove the
// ambiguity. Resolves with the ids to enable; an empty array is a real "no",
// and is stored as one so we never ask twice.

let isOpen = false;

function line(text: string): HTMLElement {
  const el = document.createElement('div');
  el.textContent = text;
  return el;
}

export function openHooksConsent(targets: HookTargetStatus[]): Promise<string[]> {
  return new Promise((resolve) => {
    if (isOpen || targets.length === 0) {
      resolve([]);
      return;
    }
    isOpen = true;

    // No onDismiss: see above.
    const modal = createModal({
      name: 'Register hooks in your agent CLIs?',
      title: 'Register hooks in your agent CLIs?',
      className: 'hooks-modal'
    });

    const intro = document.createElement('div');
    intro.className = 'confirm-message';
    intro.textContent =
      'Cerberus can register notification hooks in the agent CLIs it found on this machine. ' +
      'They make a pane flash when its session asks for a permission, and — if you set up the ' +
      'Telegram bot — forward that prompt to your phone.';

    // One row per agent, each carrying the file it would edit. On by default:
    // these are the CLIs actually installed here, and the whole point of the app
    // is that they report back.
    const boxes = targets.map((t) => {
      const input = switchInput(true, t.label);
      const row = document.createElement('label');
      row.className = 'settings-row toggle';

      const label = document.createElement('span');
      label.className = 'settings-label';
      label.textContent = t.label;
      const file = document.createElement('span');
      file.className = 'settings-hook-file';
      file.textContent = t.file;
      const detail = hint(`${t.events.length} entries, under ${t.events.join(', ')}, running `);
      const command = document.createElement('span');
      command.className = 'config-path';
      command.textContent = t.command;
      detail.append(command);

      row.append(label, input, file, detail);
      // Codex reviews and trusts a hook from inside its own /hooks screen
      // before running it at all — silence otherwise, with no error anywhere.
      // Disclosed here, not only in the README. See docs/todo.md #1.6.
      if (t.id === 'codex') {
        row.append(
          hint(
            'Codex will ask you to trust this hook the first time it fires — open Codex and run /hooks if nothing arrives.'
          )
        );
      }
      return { id: t.id as string, input, row };
    });

    const terms = document.createElement('div');
    terms.className = 'settings-hint hooks-terms';
    terms.append(
      line(
        'The original file is copied to settings.json.cerberus-bak once, before the first change.'
      ),
      line('Hooks belonging to anything else are never read, moved or removed.'),
      line('Config folders that do not exist are never created.'),
      line('You can change this any time in Settings, which removes our entries again.')
    );

    const done = (ids: string[]): void => {
      modal.close();
      isOpen = false;
      resolve(ids);
    };
    const skipBtn = textButton('config-cancel', 'Not now');
    const okBtn = textButton('config-save', 'Enable selected');
    skipBtn.addEventListener('click', () => done([]));
    okBtn.addEventListener('click', () =>
      done(boxes.filter((b) => b.input.checked).map((b) => b.id))
    );

    modal.el.append(
      modalBody(intro, ...boxes.map((b) => b.row), terms),
      modalFooter(skipBtn, okBtn)
    );
    modal.show(okBtn);
  });
}
