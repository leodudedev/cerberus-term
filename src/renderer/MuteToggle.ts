// Global do-not-disturb toggle, parked at the right edge of the tab bar.
// One click silences the Telegram push for every session (you're at the
// keyboard); one more restores them all (you walked away). The flag lives in
// main, so the state survives a reload and applies to every project at once.

import { confirmDialog } from './ConfirmDialog.js';
import { IS_MAC } from './shortcuts.js';

// Telegram's paper plane, inline so it inherits currentColor and needs no
// network fetch (the CSP forbids one anyway). The four states differ in shape
// and not only in colour: filled, outlined with a slash, badged, dashed. The
// badge's disc is painted in the bar's own colour, so it reads as a cut-out.
const PLANE_SVG = `
<svg class="icon" viewBox="0 0 18 18" aria-hidden="true">
  <path d="M16 2.5L2 8.2l4.6 1.9 1.7 5 2.7-3 3.3 2.5z"/>
  <path class="mute-slash" d="M2.5 15.5l13-13" stroke-width="2"/>
  <g class="offline-mark">
    <circle cx="13.5" cy="13.5" r="4.5" fill="var(--bg)" stroke="none"/>
    <path d="M13.5 10.8v3.2M13.5 16.3h.01" stroke-width="2"/>
  </g>
</svg>`;

type TelegramState = 'on' | 'muted' | 'offline' | 'unconfigured';

export function makeMuteToggle(): HTMLElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tabbar-btn tabbar-telegram';
  // Static markup, no interpolation — nothing user-supplied reaches the DOM.
  btn.innerHTML = PLANE_SVG;

  let muted = false;
  let busy = false;
  // A dead long poll has no other symptom: the hooks keep firing and the panes
  // keep flashing, only the phone goes quiet — which reads as "nothing needs
  // me". So the button carries the reason. It stays live either way: the mute
  // flag is local and still worth flipping.
  let botError: string | null = null;
  // Without a bot token + chat id nothing pushes anywhere, so a live switch
  // would promise a silence it isn't causing. Stay visible but inert, and say
  // why — hiding it would just make the feature invisible to whoever hasn't
  // set Telegram up yet.
  let configured = true;

  // One state at a time, worst first: a silenced bot that also can't poll is one
  // problem, and the slash on top of the badge would say neither.
  const stateNow = (): TelegramState =>
    !configured ? 'unconfigured' : botError ? 'offline' : muted ? 'muted' : 'on';

  const paint = (): void => {
    const state = stateNow();
    btn.disabled = state === 'unconfigured';
    for (const s of ['muted', 'offline', 'unconfigured'] as const) {
      btn.classList.toggle(s, s === state);
    }
    const name: Record<TelegramState, string> = {
      on: 'Telegram notifications ON',
      muted: 'Telegram notifications OFF for every session',
      offline: 'Telegram remote control is down',
      unconfigured: 'Telegram not configured'
    };
    const detail: Record<TelegramState, string> = {
      on: ' — click to silence every session',
      muted: ' — click to re-enable',
      offline: `: ${botError}`,
      unconfigured: ` — add a bot token and chat ID in Settings (${IS_MAC ? 'Cmd' : 'Ctrl'}+,)`
    };
    btn.title = name[state] + detail[state];
    // Icon-only button: the label is the only thing a screen reader gets.
    btn.setAttribute('aria-label', name[state]);
  };

  paint();

  // Initial state from main. A failure leaves the plane showing "on", which is
  // the honest default: the daemon only mutes when it knows the flag is set.
  const refresh = (): void => {
    void window.cerberusMute
      .getAll()
      .then((on) => {
        muted = on;
        paint();
      })
      .catch(() => {
        /* bridge unavailable — keep the default */
      });
    void window.cerberusMute
      .configured()
      .then((ok) => {
        configured = ok;
        paint();
      })
      .catch(() => {
        /* assume configured rather than disable a working toggle */
      });
    // Pulled as well as pushed: a reload misses every status sent before the
    // page existed, and the poller only pushes on a change.
    void window.cerberusMute
      .botStatus()
      .then((s) => {
        botError = s.state === 'error' ? (s.reason ?? 'polling stopped') : null;
        paint();
      })
      .catch(() => {
        /* no status available — say nothing rather than cry wolf */
      });
  };

  refresh();

  // Credentials can arrive (or leave) while the app is up: Settings saves and
  // fires this, no restart needed for the button to catch up.
  window.addEventListener('settings-changed', refresh);

  // Flipped from elsewhere (a future remote command): follow along.
  window.cerberusMute.onChange((active) => {
    muted = active;
    paint();
  });

  window.cerberusMute.onBotStatus((s) => {
    botError = s.state === 'error' ? (s.reason ?? 'polling stopped') : null;
    paint();
  });

  // An icon alone can't say what a global switch does, and getting it backwards
  // is expensive in both directions: silence you didn't want, or a phone that
  // stays quiet while a session waits for you. So the click opens a dialog that
  // spells out what changes — and, just as importantly, what doesn't.
  const confirmFlip = (next: boolean): Promise<boolean> =>
    next
      ? confirmDialog(
          'No session will notify Telegram until you turn this back on.\n\n' +
            'Permission prompts and idle notices still show up here: the pane ' +
            'flashes and its tab blinks, exactly as now. Only the phone goes quiet.\n\n' +
            'Projects you muted individually stay muted when you switch this back on.',
          'Silence Telegram',
          { danger: false, title: 'Silence Telegram for every session?' }
        )
      : confirmDialog(
          'Every session goes back to pushing permission prompts and ' +
            'notifications to your phone, with the approve/deny buttons.\n\n' +
            'Projects muted individually (/mute from the chat, or "mute" in ' +
            'their .cerberus.json) stay muted — this only lifts the global switch.',
          'Re-enable Telegram',
          { danger: false, title: 'Re-enable Telegram for every session?' }
        );

  btn.addEventListener('click', () => {
    if (busy || !configured) return;
    busy = true;
    const next = !muted;
    void confirmFlip(next)
      .then((ok) => (ok ? window.cerberusMute.setAll(next) : muted))
      .then((state) => {
        muted = state;
        paint();
      })
      .catch(() => {
        /* keep the last known state */
      })
      .finally(() => {
        busy = false;
      });
  });

  return btn;
}
