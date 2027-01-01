import { DEFAULT_AI_COMMANDS, parseAiCommands } from '../core/ai-commands.js';
import type { HookTargetStatus, Settings, StrayPolicy } from '../core/settings.js';
import { DEFAULT_DOC_GLOBS } from '../core/docs-bridge.js';
import { iconEl, ICONS } from './icons.js';
import { createModal, errorLine, hint, modalFooter, switchInput, textButton } from './modal.js';

// Global settings modal, opened via Cmd+,. Five sections, one form: every field
// exists from the start and switching section only shows a different part of it,
// so nothing typed is lost on the way and one Save covers all of them.

let open = false;

function row(name: string, control: HTMLElement, note?: string): HTMLElement {
  const wrap = document.createElement('label');
  wrap.className = 'settings-row';
  const label = document.createElement('span');
  label.className = 'settings-label';
  label.textContent = name;
  wrap.append(label, control);
  if (note) wrap.append(hint(note));
  return wrap;
}

function switchRow(name: string, input: HTMLInputElement): HTMLElement {
  const wrap = row(name, input);
  wrap.classList.add('toggle');
  return wrap;
}

function textInput(value: string, type: 'text' | 'password' = 'text'): HTMLInputElement {
  const i = document.createElement('input');
  i.type = type;
  i.className = 'settings-input';
  i.value = value;
  i.spellcheck = false;
  return i;
}

function select<T extends string>(
  options: [T, string][],
  current: T
): { el: HTMLElement; input: HTMLSelectElement } {
  const input = document.createElement('select');
  input.className = 'settings-input';
  for (const [value, label] of options) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    o.selected = value === current;
    input.append(o);
  }
  // Drawn without the platform's own arrow, so it needs one of ours.
  const el = document.createElement('span');
  el.className = 'select-wrap';
  el.append(input, iconEl(ICONS.chevronDown));
  return { el, input };
}

// One row per agent, each naming the file it writes to and its real state.
// These live outside the app, in other tools' config — nobody should have to
// guess which ones we touched, and the list grows as agents are added.
function hookRow(t: HookTargetStatus, chosen: boolean): { el: HTMLElement; input: HTMLInputElement } {
  const input = switchInput(chosen, t.label);
  // Its config folder is gone, so we can't register there — but leave the
  // stored answer alone. Reinstalling that CLI shouldn't silently cost the
  // choice already made about it.
  //
  // Still ours to remove while entries of ours are on disk, though: a target
  // can become unavailable AFTER we registered in it (Codex goes that way
  // the moment a hooks table appears in its config.toml), and disabling the
  // row then would strand our hooks there with no way to untick them.
  input.disabled = !t.available && !t.installed;

  const state = t.installed
    ? t.reason
      ? `registered — ${t.reason}`
      : t.trust === 'pending'
        ? 'registered — awaiting trust in Codex (/hooks)'
        : 'registered'
    : t.available
      ? 'not registered'
      : (t.reason ?? 'not installed here');
  const needsAttention = t.installed && (Boolean(t.reason) || t.trust === 'pending');

  const el = switchRow(t.label, input);
  const file = document.createElement('span');
  file.className = 'settings-hook-file';
  file.textContent = t.file;
  const stateEl = document.createElement('span');
  stateEl.className = 'settings-hook-state';
  stateEl.append(
    iconEl(needsAttention ? ICONS.alert : t.installed ? ICONS.check : ICONS.minus),
    state
  );
  el.append(file, stateEl);
  return { el, input };
}

interface Section {
  name: string;
  content: HTMLElement[];
}

// The section list and its panels, as a vertical tablist. Arrows switch section
// straight away: nothing is loaded or lost by passing through one.
function sectionTabs(sections: Section[]): HTMLElement {
  const layout = document.createElement('div');
  layout.className = 'settings-layout';
  const nav = document.createElement('div');
  nav.className = 'settings-nav';
  nav.setAttribute('role', 'tablist');
  nav.setAttribute('aria-orientation', 'vertical');
  nav.setAttribute('aria-label', 'Settings');
  layout.append(nav);

  const parts = sections.map(({ name, content }, i) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `settings-tab-${i}`;
    tab.textContent = name;
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', `settings-panel-${i}`);
    const panel = document.createElement('div');
    panel.id = `settings-panel-${i}`;
    panel.className = 'settings-panel';
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tab.id);
    panel.append(...content);
    tab.addEventListener('click', () => show(i));
    nav.append(tab);
    layout.append(panel);
    return { tab, panel };
  });

  const show = (index: number): void => {
    parts.forEach(({ tab, panel }, i) => {
      tab.setAttribute('aria-selected', String(i === index));
      tab.tabIndex = i === index ? 0 : -1;
      panel.hidden = i !== index;
    });
  };

  nav.addEventListener('keydown', (e) => {
    const at = parts.findIndex(({ tab }) => tab === document.activeElement);
    if (at === -1) return;
    let to: number;
    if (e.key === 'ArrowDown') to = (at + 1) % parts.length;
    else if (e.key === 'ArrowUp') to = (at - 1 + parts.length) % parts.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = parts.length - 1;
    else return;
    e.preventDefault();
    show(to);
    parts[to]?.tab.focus();
  });

  show(0);
  return layout;
}

export async function openSettingsEditor(): Promise<void> {
  if (open) return;
  open = true;

  const s = await window.cerberusSettings.get();
  const status = await window.cerberusSettings.hooksStatus();

  const token = textInput(s.telegram.token ?? '', 'password');
  const chatId = textInput(s.telegram.chatId ?? '');
  const allowed = textInput(s.telegram.allowedChats ?? '');
  const lang = select(
    [
      ['en', 'en'],
      ['it', 'it']
    ],
    s.telegram.lang ?? 'en'
  );

  const shell = textInput(s.defaultShell ?? '');
  shell.placeholder = '$SHELL';
  // Filled in rather than left as a placeholder: clearing it is how to have none.
  const aiCommands = textInput((s.aiCommands ?? DEFAULT_AI_COMMANDS).join(', '));
  const skipConfirm = switchInput(s.skipCloseConfirm ?? false, 'Skip confirm on close');

  // What happens on quit to whatever outlived a pane's pty — a nohup'ed build,
  // a disowned dev server. Labels say what the app does, not the stored value.
  // Typed as a Record so a policy added to StrayPolicy fails the typecheck
  // here instead of quietly dropping an option. The list is built from these
  // keys rather than imported from core/settings: that module reaches
  // node:path through hook-targets, which a renderer bundle cannot load.
  const STRAY_LABELS: Record<StrayPolicy, string> = {
    ask: 'Ask me',
    terminate: 'Terminate them',
    leave: 'Leave them running'
  };
  const strays = select(
    Object.entries(STRAY_LABELS) as [StrayPolicy, string][],
    s.strayProcesses ?? 'ask'
  );

  // Which paths the pane's document button scans, relative to the project root.
  // Root-level markdown is always listed, so an empty field is a valid answer
  // ("only what's at the top of the project") and not a broken one.
  const docGlobs = textInput((s.docs?.globs ?? []).join(', '));
  docGlobs.placeholder = DEFAULT_DOC_GLOBS.join(', ');
  const docsFullscreen = switchInput(s.docs?.fullscreen === true, 'Open docs full window');
  // On by default, and the viewer's own toolbar button flips it too: turning it
  // off is what stops a document reaching shields.io and friends.
  const docsRemoteImages = switchInput(
    s.docs?.remoteImages !== false,
    'Load doc images from the web'
  );

  const checkUpdates = switchInput(s.checkUpdates !== false, 'Check for updates automatically');

  // Undefined means the consent dialog hasn't been answered yet (it can only be
  // reached before the first window). Mirror its defaults so the two agree.
  const chosen = s.hookTargets ?? status.filter((t) => t.available).map((t) => t.id);
  const hooks = status.map((t) => ({ id: t.id, ...hookRow(t, chosen.includes(t.id)) }));

  const close = (): void => {
    // A save can finish after Esc, with the settings already open again.
    if (!modal.el.isConnected) return;
    modal.close();
    open = false;
  };
  const modal = createModal({
    name: 'Settings',
    title: 'Settings',
    className: 'settings-modal',
    onDismiss: close
  });

  const error = errorLine();
  const cancelBtn = textButton('config-cancel', 'Cancel');
  const saveBtn = textButton('config-save', 'Save');

  modal.el.append(
    sectionTabs([
      {
        name: 'Telegram',
        content: [
          row('Bot token', token),
          row('Chat ID', chatId),
          row('Allowed chats', allowed, 'Comma-separated chat IDs.'),
          row('Language', lang.el),
          hint(
            'Telegram changes apply on Save: a cleared field falls back to the launch environment (.env), if it has one.'
          )
        ]
      },
      {
        name: 'Terminal',
        content: [
          row('Default shell', shell),
          row(
            'AI commands',
            aiCommands,
            "Comma-separated command or alias names for a pane's right-click menu. Missing ones aren't shown."
          ),
          row('Leftover processes on quit', strays.el),
          switchRow('Skip confirm on close', skipConfirm)
        ]
      },
      {
        name: 'Documents',
        content: [
          row(
            'Docs folders',
            docGlobs,
            'Comma-separated. Markdown at the project root is always listed.'
          ),
          switchRow('Open docs full window', docsFullscreen),
          switchRow('Load doc images from the web', docsRemoteImages)
        ]
      },
      {
        name: 'Updates',
        content: [switchRow('Check for updates automatically', checkUpdates)]
      },
      {
        name: 'Agent hooks',
        content: [
          ...hooks.map((h) => h.el),
          hint('Unchecking removes our entries from that file and leaves every other hook alone.')
        ]
      }
    ]),
    modalFooter(error.el, cancelBtn, saveBtn)
  );
  modal.show(token);

  cancelBtn.addEventListener('click', close);

  const setSaving = (saving: boolean): void => {
    saveBtn.disabled = saving;
    saveBtn.textContent = saving ? 'Saving…' : 'Save';
  };

  saveBtn.addEventListener('click', async () => {
    error.set('');
    const commandNames = parseAiCommands(aiCommands.value.split(/[,\n]/));
    const next: Settings = {
      telegram: {
        token: token.value.trim() || undefined,
        chatId: chatId.value.trim() || undefined,
        allowedChats: allowed.value.trim() || undefined,
        lang: lang.input.value === 'it' ? 'it' : 'en'
      },
      defaultShell: shell.value.trim() || undefined,
      // The untouched default stays unsaved, so a later version can extend it.
      aiCommands:
        commandNames.join() === DEFAULT_AI_COMMANDS.join() ? undefined : commandNames,
      skipCloseConfirm: skipConfirm.checked,
      strayProcesses: strays.input.value as StrayPolicy,
      docs: {
        // Empty field -> undefined, which is what makes the defaults apply
        // again; an empty *array* would mean "scan nothing but the root".
        globs: docGlobs.value.trim()
          ? docGlobs.value
              .split(/[,\n]/)
              .map((g) => g.trim())
              .filter(Boolean)
          : undefined,
        fullscreen: docsFullscreen.checked,
        remoteImages: docsRemoteImages.checked
      },
      checkUpdates: checkUpdates.checked,
      // Disabled rows keep reporting .checked, so an agent that's currently
      // uninstalled carries its stored answer through untouched.
      hookTargets: hooks.filter((h) => h.input.checked).map((h) => h.id)
    };
    setSaving(true);
    // A rejected call has to end up in the footer as well: the button would
    // otherwise stay on "Saving…" with nothing saying why.
    const res = await window.cerberusSettings
      .save(next)
      .catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    if (res.ok) {
      // Let live components (Workspace close-confirm gate) pick up the change.
      window.dispatchEvent(new CustomEvent('settings-changed'));
      close();
      return;
    }
    setSaving(false);
    error.set(res.error);
    // Disabling the button took the focus off it.
    if (document.activeElement === document.body) saveBtn.focus();
  });
}
