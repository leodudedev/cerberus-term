import { Layout } from './Layout.js';
import { openConfigEditor } from './ConfigEditor.js';
import { toggleFavorite } from './favorites.js';
import { openFavoritesOverlay } from './FavoritesOverlay.js';
import { openDocsDropdown } from './DocsDropdown.js';
import { openMarkdownViewer } from './MarkdownViewer.js';
import type { DocEntry } from '../core/docs-bridge.js';
import { iconButton, iconEl, ICONS } from './icons.js';
import { makeMuteToggle } from './MuteToggle.js';
import { openShortcutsOverlay } from './ShortcutsOverlay.js';
import { IS_MAC } from './shortcuts.js';
import {
  newLeaf,
  splitLeaf,
  killLeaf,
  firstLeaf,
  leaves,
  setRatio,
  resizeNearest,
  hasWaitingLeaf,
  type Dir,
  type PaneNode
} from './pane-tree.js';
import {
  loadWorkspace,
  saveWorkspace,
  type SavedTab,
  mergeCwds
} from './persistence.js';
import { confirmDialog } from './ConfirmDialog.js';
import { dropSlot, edgeScrollStep, insertIndex, type ChipSpan } from './tab-reorder.js';
import type { EditAction, OpenPanePayload, TabAction } from './cerberus.js';

const shellQuote = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;

let tabSeq = 0;
const genTabId = (): string => `tab-${Date.now().toString(36)}-${(tabSeq++).toString(36)}`;

// One workspace tab: its own pane tree + Layout, rendered into a dedicated
// container that is display-toggled so inactive tabs keep their live shells.
interface Tab {
  id: string;
  root: PaneNode;
  focusedLeafId: string;
  layout: Layout;
  container: HTMLElement;
  savedCwds: Record<string, string>;
  // User-set label; when unset the tab shows a positional "Terminal N".
  customTitle?: string;
}

const TAB_DRAG_THRESHOLD = 4; // px before a press becomes a drag
const TAB_EDGE_ZONE = 40; // px from the strip edge where auto-scroll kicks in
const TAB_EDGE_MAX_STEP = 14; // px/frame at the very edge

// A chip press, tracked from pointerdown. Stays `active: false` (a plain click
// or select) until the pointer moves past the threshold.
interface TabDrag {
  id: string;
  pointerId: number;
  startX: number;
  clientX: number;
  active: boolean;
  // Snapshot taken on activation. Chips are positioned in strip-content
  // coordinates so the auto-scroll can't skew them.
  ids: string[];
  chips: HTMLElement[];
  spans: ChipSpan[];
  from: number;
  startContentX: number;
  slot: number;
  indicator: HTMLElement | null;
  raf: number;
}

// A browser/iTerm-style tab strip on top of a splittable pane layout. Owns the
// full workspace: tab lifecycle, the active tab's pane operations, and
// persistence of the whole set.
export class Workspace {
  private tabs: Tab[] = [];
  private activeId = '';
  private readonly tabBarEl: HTMLElement;
  private tabDrag: TabDrag | null = null;
  private readonly viewport: HTMLElement;
  private persistTimer: number | undefined;
  private skipCloseConfirm = false;
  // Viewer default from Settings; the viewer's own toggle writes it back.
  private docsFullscreen = false;
  // On unless Settings (or the viewer's own toggle) says otherwise; turning it
  // off keeps a document from handing a third-party host the fact that this
  // machine just opened it.
  private docsRemoteImages = true;

  constructor(host: HTMLElement) {
    host.style.cssText = 'width:100vw;height:100vh;background:var(--bg)';
    const wrap = document.createElement('div');
    wrap.className = 'workspace';

    const bar = document.createElement('div');
    bar.className = 'tabbar';

    // Chips scroll; the trailing actions stay pinned to the right edge. The
    // mute toggle is built once and lives outside the chip strip, so a tab-bar
    // re-render can't tear it down mid-flight.
    this.tabBarEl = document.createElement('div');
    this.tabBarEl.className = 'tabbar-tabs';
    this.tabBarEl.setAttribute('role', 'tablist');
    this.tabBarEl.setAttribute('aria-label', 'Tabs');

    // "New tab" follows the last chip but isn't inside the strip: once the strip
    // scrolls, a + that scrolls out of reach is a + you can't click. Built once
    // for the same reason as the mute toggle.
    const add = iconButton('tab-new', ICONS.plus, `New tab (${IS_MAC ? 'Cmd' : 'Ctrl'}+T)`);
    add.addEventListener('click', () => this.newTab());

    // The tmux-style bindings have no other entry point in the UI, so the
    // cheat sheet gets a button of its own rather than living only in the menu.
    const help = iconButton(
      'tabbar-btn',
      ICONS.help,
      `Keyboard shortcuts (${IS_MAC ? 'Cmd+/' : 'Ctrl+Shift+/'})`
    );
    help.addEventListener('click', () => openShortcutsOverlay());

    const actions = document.createElement('div');
    actions.className = 'tabbar-actions';
    actions.append(makeMuteToggle(), help);

    // A trackpad swipes the strip horizontally on its own; a plain mouse wheel
    // only reports deltaY, which would otherwise do nothing here.
    this.tabBarEl.addEventListener(
      'wheel',
      (e) => {
        if (e.deltaX !== 0 || e.shiftKey) return; // already horizontal
        if (this.tabBarEl.scrollWidth <= this.tabBarEl.clientWidth) return;
        e.preventDefault();
        this.tabBarEl.scrollLeft += e.deltaY;
      },
      { passive: false }
    );

    // Neither scrolling nor resizing the window goes through renderTabBar, and
    // both change which edge has chips hidden behind it.
    this.tabBarEl.addEventListener('scroll', () => this.syncTabOverflow(), { passive: true });
    new ResizeObserver(() => this.syncTabOverflow()).observe(this.tabBarEl);

    // Chip reordering. Listeners live on the strip (never re-rendered) so a
    // renderTabBar mid-drag can't orphan them.
    this.tabBarEl.addEventListener('keydown', (e) => this.onTabKey(e));
    this.tabBarEl.addEventListener('pointermove', (e) => this.onTabPointerMove(e));
    this.tabBarEl.addEventListener('pointerup', (e) => this.onTabPointerEnd(e, true));
    this.tabBarEl.addEventListener('pointercancel', (e) => this.onTabPointerEnd(e, false));
    // Capture lost without a pointerup (window blurred mid-drag). Fires after
    // pointerup on a normal drop, by which point the drag is already over.
    this.tabBarEl.addEventListener('lostpointercapture', (e) => this.onTabPointerEnd(e, false));

    bar.append(this.tabBarEl, add, actions);

    this.viewport = document.createElement('div');
    this.viewport.className = 'tabs-viewport';

    wrap.append(bar, this.viewport);
    host.replaceChildren(wrap);
  }

  // Restore persisted tabs (or start with one) and begin periodic snapshots.
  async start(): Promise<void> {
    const saved = loadWorkspace();
    // Ptys that outlived the previous renderer (a reload, a crash, dev HMR).
    // Any leaf whose saved pty is in here reattaches to the running shell
    // instead of spawning a fresh one, so the session inside it survives.
    let alive = new Set<string>();
    try {
      alive = new Set(await window.cerberus.list());
    } catch {
      /* no surviving ptys — every pane spawns clean */
    }

    if (saved && saved.tabs.length) {
      for (const st of saved.tabs) this.createTab(st, alive);
      this.activeId = this.tabs.some((t) => t.id === saved.activeTabId)
        ? saved.activeTabId
        : this.tabs[0]!.id;
    } else {
      this.createTab();
      this.activeId = this.tabs[0]!.id;
    }

    // Build every tab's panes up front so restore brings all shells back; the
    // deferred-fit guard keeps hidden tabs from mis-sizing until shown.
    for (const t of this.tabs) t.layout.render(t.root);
    this.showActive();
    this.renderTabBar();
    // Anything the restore didn't claim is a leftover from a layout that no
    // longer exists: kill it rather than leave a headless shell running.
    void this.reapOrphanPtys();

    // Close-confirm preference (cached; refreshed when settings are saved).
    void this.loadCloseConfirm();
    window.addEventListener('settings-changed', () => void this.loadCloseConfirm());

    // Periodic snapshot: refresh cwds/titles/favorites and persist (catches a
    // bare `cd` with no structural change) across all tabs.
    //
    // Skipped while the window has no focus: the snapshot reads every pane's
    // live cwd, which forks an lsof on macOS, and a `cd` gets typed into a
    // window someone is looking at. One snapshot on the way out and one on the
    // way back in covers whatever a background agent changed meanwhile.
    window.setInterval(() => {
      if (document.hasFocus()) void this.persistNow();
    }, 4000);
    window.addEventListener('focus', () => void this.persistNow());
    window.addEventListener('blur', () => void this.persistNow());

    // Last write before the renderer goes away (Cmd+R, window close). The ptys
    // outlive it in main, so this snapshot is what decides which of them get
    // reattached and which get reaped.
    window.addEventListener('beforeunload', () => this.persistSync());
  }

  // ---- tab lifecycle ------------------------------------------------------

  private createTab(saved?: SavedTab, alivePtys?: Set<string>): Tab {
    const id = saved?.id ?? genTabId();
    const container = document.createElement('div');
    container.className = 'tab-container';
    container.id = `${id}-panel`;
    container.setAttribute('role', 'tabpanel');
    this.viewport.append(container);

    const savedCwds = saved?.cwds ?? {};
    const root: PaneNode = saved?.tree ?? newLeaf();

    const layout = new Layout(
      container,
      (leafId) => {
        const t = this.byId(id);
        if (t) {
          t.focusedLeafId = leafId;
          // Focusing a pane clears its pending-permission highlight.
          t.layout.clearLeafAttention(leafId);
          this.syncTabAttention();
        }
      },
      (splitId, ratio) => {
        const t = this.byId(id);
        if (t) {
          t.root = setRatio(t.root, splitId, ratio);
          this.schedulePersist();
        }
      },
      (leafId) => savedCwds[leafId]
    );

    // Mark the leaves whose pty is still running: Layout hands the id to the
    // pane, which reattaches and replays instead of starting a new shell.
    if (saved?.ptys && alivePtys) {
      for (const [leafId, paneId] of Object.entries(saved.ptys)) {
        if (alivePtys.has(paneId)) layout.setPaneSpec(leafId, { attachPaneId: paneId });
      }
    }

    const focusedLeafId =
      saved?.focusedLeafId && leaves(root).some((l) => l.id === saved.focusedLeafId)
        ? saved.focusedLeafId
        : firstLeaf(root).id;

    const tab: Tab = {
      id,
      root,
      focusedLeafId,
      layout,
      container,
      savedCwds,
      ...(saved?.title ? { customTitle: saved.title } : {})
    };
    this.tabs.push(tab);
    return tab;
  }

  newTab(): void {
    const t = this.createTab();
    this.activeId = t.id;
    t.layout.render(t.root);
    this.showActive();
    this.renderTabBar();
    this.schedulePersist();
  }

  async closeTab(id: string): Promise<void> {
    if (!this.byId(id)) return;
    if (!(await this.confirmClose('tab'))) return;
    this.doCloseTab(id);
  }

  private doCloseTab(id: string): void {
    const idx = this.tabs.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const [t] = this.tabs.splice(idx, 1);
    t!.layout.render(null); // dispose every pane + pty in the tab
    t!.container.remove();

    if (this.tabs.length === 0) {
      // Closing the last tab closes the window (browser/iTerm convention).
      window.cerberusUI.closeWindow();
      return;
    }
    if (this.activeId === id) {
      const next = this.tabs[Math.min(idx, this.tabs.length - 1)]!;
      this.activeId = next.id;
      this.showActive();
    }
    this.renderTabBar();
    this.schedulePersist();
    // The chip that held the focus is gone with its tab. Left on the body, the
    // next keystrokes would go nowhere.
    if (document.activeElement === document.body) this.focusActive();
  }

  selectTab(id: string): void {
    if (id === this.activeId || !this.byId(id)) return;
    this.activeId = id;
    this.showActive();
    this.renderTabBar();
    this.schedulePersist();
  }

  // Daemon fork: a pane (by paneId) is asking for a permission. Mark it, and its
  // tab with it.
  async markPaneAttention(paneId: string): Promise<void> {
    for (const t of this.tabs) {
      const leafId = await t.layout.leafForPaneId(paneId);
      if (!leafId) continue;
      const isActiveFocused = t.id === this.activeId && t.focusedLeafId === leafId;
      if (isActiveFocused) return; // you're already looking at it
      t.layout.markLeafAttention(leafId);
      this.syncTabAttention();
      return;
    }
  }

  // Updates the chips in place: attention comes and goes on its own, and a
  // re-render would take a rename in progress or the keyboard focus with it.
  private syncTabAttention(): void {
    for (const chip of this.tabBarEl.querySelectorAll<HTMLElement>('.tab-chip')) {
      const t = this.byId(chip.dataset['tabId'] ?? '');
      if (!t) continue;
      const waiting = hasWaitingLeaf(t.root, t.layout.waitingLeaves);
      chip.classList.toggle('attention', waiting);
      // Spelled out: a tab's name is otherwise read from its content, which has
      // a "Close" button in it.
      const label = this.titleOf(t, this.tabs.indexOf(t));
      chip.setAttribute('aria-label', waiting ? `${label}, waiting for permission` : label);
      const shown = chip.querySelector('.attention-icon');
      if (!waiting) shown?.remove();
      else if (!shown) chip.lastElementChild?.before(iconEl(ICONS.waiting));
    }
  }

  private cycle(delta: number): void {
    if (this.tabs.length < 2) return;
    const idx = this.tabs.findIndex((t) => t.id === this.activeId);
    const next = this.tabs[(idx + delta + this.tabs.length) % this.tabs.length]!;
    this.selectTab(next.id);
  }

  private selectIndex(i: number): void {
    const t = this.tabs[i];
    if (t) this.selectTab(t.id);
  }

  // Edit menu -> clipboard. Only claims the action when a terminal actually has
  // focus: the settings modal's inputs must keep the native behaviour, and
  // `.xterm` is the one wrapper that tells the two apart. Returns false so the
  // caller can hand the action back to Chromium.
  handleEdit(action: EditAction, text?: string): boolean {
    // Find is unconditional: it targets the focused pane, and the whole point of
    // the shortcut is that it works while the find bar's own input has focus.
    if (action === 'find') {
      this.active()?.layout.openSearch();
      return true;
    }
    if (!document.activeElement?.closest('.xterm')) return false;
    const pane = this.byId(this.activeId)?.layout.focusedPane();
    if (!pane) return false;
    if (action === 'copy') return pane.copySelection();
    pane.pasteText(text ?? '');
    return true;
  }

  handleTabAction(action: TabAction, index?: number): void {
    if (action === 'new') this.newTab();
    else if (action === 'close') void this.closeTab(this.activeId);
    else if (action === 'next') this.cycle(1);
    else if (action === 'prev') this.cycle(-1);
    else if (action === 'select' && index !== undefined) this.selectIndex(index);
  }

  private showActive(): void {
    for (const t of this.tabs) {
      t.container.hidden = t.id !== this.activeId;
    }
    const t = this.active();
    if (!t) return;
    t.layout.refit(); // panes deferred their fit while hidden
    t.layout.focusLeaf(t.focusedLeafId);
  }

  private titleOf(t: Tab, index: number): string {
    return t.customTitle || `Terminal ${index + 1}`;
  }

  private renderTabBar(): void {
    // Chips are mid-drag (transforms, indicator): endTabDrag re-renders once
    // it's over, which also picks up whatever changed in the meantime.
    if (this.tabDrag?.active) return;
    const focusedId = this.focusedChip()?.dataset['tabId'];
    this.tabBarEl.replaceChildren();
    let activeChip: HTMLElement | null = null;

    this.tabs.forEach((t, index) => {
      const active = t.id === this.activeId;
      const chip = document.createElement('div');
      chip.className = 'tab-chip' + (active ? ' active' : '');
      chip.dataset['tabId'] = t.id;
      chip.setAttribute('role', 'tab');
      chip.setAttribute('aria-selected', String(active));
      chip.setAttribute('aria-controls', t.container.id);
      // One stop for the whole strip; the arrows move inside it.
      chip.tabIndex = active ? 0 : -1;
      if (active) activeChip = chip;

      const label = this.titleOf(t, index);
      const title = document.createElement('span');
      title.className = 'tab-chip-title';
      title.textContent = label;
      title.title = 'Double-click to rename';
      // Double-click a tab to rename it (empty resets to the default label).
      title.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        this.startRename(title, t, label);
      });

      const close = iconButton('tab-chip-close', ICONS.close, 'Close tab');
      // Fourteen buttons called "Close tab" are one button to a screen reader.
      close.setAttribute('aria-label', `Close ${label}`);
      close.addEventListener('pointerdown', (e) => e.stopPropagation());
      // Pressing it must not blur a rename in progress: committing re-renders
      // the strip, and the button would be gone before the click lands.
      close.addEventListener('mousedown', (e) => e.preventDefault());
      close.addEventListener('click', (e) => {
        e.stopPropagation();
        this.closeTab(t.id);
      });

      chip.append(title, close);
      // A chip is focusable, but for the keyboard: a press selects the tab, which
      // puts the focus in its terminal, and it has to stay there.
      chip.addEventListener('mousedown', (e) => {
        if (!(e.target as HTMLElement).closest('input')) e.preventDefault();
      });
      chip.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || chip.querySelector('input')) return;
        this.selectTab(t.id);
        this.tabDrag = {
          id: t.id,
          pointerId: e.pointerId,
          startX: e.clientX,
          clientX: e.clientX,
          active: false,
          ids: [],
          chips: [],
          spans: [],
          from: -1,
          startContentX: 0,
          slot: 0,
          indicator: null,
          raf: 0
        };
      });
      this.tabBarEl.append(chip);
    });

    this.syncTabAttention();
    if (focusedId) this.chipOf(focusedId)?.focus({ preventScroll: true });
    this.syncTabOverflow();
    // Cmd+1..9 and Ctrl+Tab can land on a chip that's scrolled out of sight.
    (activeChip as HTMLElement | null)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  // ---- tab strip keyboard -------------------------------------------------

  private focusedChip(): HTMLElement | null {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.matches('.tab-chip') ? el : null;
  }

  private chipOf(id: string): HTMLElement | null {
    return this.tabBarEl.querySelector(`.tab-chip[data-tab-id="${CSS.escape(id)}"]`);
  }

  // Arrows only move the focus; Enter or Space selects. Selecting on every arrow
  // would hand the focus to that tab's terminal, and the next arrow to its pty.
  private onTabKey(e: KeyboardEvent): void {
    const chip = this.focusedChip();
    if (!chip || e.target !== chip) return; // the close button, or a rename
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const chips = [...this.tabBarEl.querySelectorAll<HTMLElement>('.tab-chip')];
    const at = chips.indexOf(chip);
    let to: number;
    if (e.key === 'ArrowRight') to = (at + 1) % chips.length;
    else if (e.key === 'ArrowLeft') to = (at - 1 + chips.length) % chips.length;
    else if (e.key === 'Home') to = 0;
    else if (e.key === 'End') to = chips.length - 1;
    else if (e.key === 'Enter' || e.key === ' ') {
      // Before the focus moves: what follows this keydown would land in the pty.
      e.preventDefault();
      const id = chip.dataset['tabId'] ?? '';
      // Selecting re-renders the strip, which would put the focus back on the
      // chip and away from the terminal.
      chip.blur();
      if (id === this.activeId) this.focusActive();
      else this.selectTab(id);
      return;
    } else return;
    e.preventDefault();
    chips.forEach((c, i) => (c.tabIndex = i === to ? 0 : -1));
    chips[to]?.focus({ preventScroll: true });
    chips[to]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  private focusActive(): void {
    const t = this.active();
    t?.layout.focusLeaf(t.focusedLeafId);
  }

  // ---- tab drag-to-reorder ------------------------------------------------

  private tabContentX(clientX: number): number {
    return clientX - this.tabBarEl.getBoundingClientRect().left + this.tabBarEl.scrollLeft;
  }

  private onTabPointerMove(e: PointerEvent): void {
    const d = this.tabDrag;
    if (!d || e.pointerId !== d.pointerId) return;
    // Released outside the strip before the drag started: nobody told us.
    if (!(e.buttons & 1)) {
      this.endTabDrag(false);
      return;
    }
    d.clientX = e.clientX;
    if (!d.active) {
      if (Math.abs(e.clientX - d.startX) < TAB_DRAG_THRESHOLD) return;
      if (!this.activateTabDrag(d)) {
        this.tabDrag = null;
        return;
      }
    }
    this.updateTabDrag(d);
  }

  private onTabPointerEnd(e: PointerEvent, commit: boolean): void {
    if (this.tabDrag && e.pointerId === this.tabDrag.pointerId) this.endTabDrag(commit);
  }

  private readonly onTabDragKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    this.endTabDrag(false);
  };

  // The press crossed the threshold: snapshot the chips and take over the
  // pointer. Capture only starts here — grabbing it on pointerdown would
  // retarget the click/dblclick that rename and close rely on.
  private activateTabDrag(d: TabDrag): boolean {
    const chips = Array.from(this.tabBarEl.children) as HTMLElement[];
    const from = this.tabs.findIndex((t) => t.id === d.id);
    if (from === -1 || chips.length !== this.tabs.length) return false;

    const barLeft = this.tabBarEl.getBoundingClientRect().left;
    const scroll = this.tabBarEl.scrollLeft;
    d.ids = this.tabs.map((t) => t.id);
    d.chips = chips;
    d.spans = chips.map((c) => {
      const r = c.getBoundingClientRect();
      return { left: r.left - barLeft + scroll, right: r.right - barLeft + scroll };
    });
    d.from = from;
    d.startContentX = this.tabContentX(d.startX);
    d.slot = from;

    d.indicator = document.createElement('div');
    d.indicator.className = 'tab-drop-indicator';
    this.tabBarEl.append(d.indicator);
    chips[from]!.classList.add('dragging');
    this.tabBarEl.classList.add('reordering');
    this.tabBarEl.setPointerCapture(d.pointerId);
    window.addEventListener('keydown', this.onTabDragKey, true);
    d.active = true;
    d.raf = requestAnimationFrame(() => this.tickTabDrag(d));
    return true;
  }

  // Drag-follow + drop indicator, from the last pointer position and the
  // current scroll offset.
  private updateTabDrag(d: TabDrag): void {
    const x = this.tabContentX(d.clientX);
    const own = d.spans[d.from]!;
    const min = -own.left;
    const max = this.tabBarEl.scrollWidth - own.right;
    const dx = Math.min(max, Math.max(min, x - d.startContentX));
    d.chips[d.from]!.style.transform = `translateX(${dx}px)`;

    d.slot = dropSlot(x, d.spans);
    const noop = d.slot === d.from || d.slot === d.from + 1;
    const ind = d.indicator!;
    ind.style.display = noop ? 'none' : 'block';
    if (!noop) {
      const edge = d.slot < d.spans.length ? d.spans[d.slot]!.left - 1 : d.spans.at(-1)!.right + 1;
      ind.style.left = `${edge - 1}px`;
    }
  }

  // Runs every frame while dragging: scrolls the strip when the pointer is
  // parked near an edge, then re-derives the drop slot against the new offset.
  private tickTabDrag(d: TabDrag): void {
    if (this.tabDrag !== d) return;
    const r = this.tabBarEl.getBoundingClientRect();
    const step = edgeScrollStep(d.clientX, r.left, r.right, TAB_EDGE_ZONE, TAB_EDGE_MAX_STEP);
    if (step !== 0) {
      this.tabBarEl.scrollLeft += step;
      this.updateTabDrag(d);
    }
    d.raf = requestAnimationFrame(() => this.tickTabDrag(d));
  }

  private endTabDrag(commit: boolean): void {
    const d = this.tabDrag;
    if (!d) return;
    this.tabDrag = null;
    if (!d.active) return; // a plain press: selectTab already did the work

    cancelAnimationFrame(d.raf);
    window.removeEventListener('keydown', this.onTabDragKey, true);
    this.tabBarEl.classList.remove('reordering');
    if (this.tabBarEl.hasPointerCapture(d.pointerId)) {
      this.tabBarEl.releasePointerCapture(d.pointerId);
    }

    // The model may have changed under the drag (tab closed or opened), so the
    // drop is resolved by id against the live order, not by snapshot index.
    const dragged = this.tabs.find((t) => t.id === d.id);
    let moved = false;
    if (commit && dragged) {
      const from = this.tabs.indexOf(dragged);
      const to = insertIndex(
        this.tabs.map((t) => t.id),
        d.id,
        d.ids,
        d.slot
      );
      if (to !== from) {
        this.tabs.splice(from, 1);
        this.tabs.splice(to, 0, dragged);
        moved = true;
      }
    }
    // Wipes the drag styling and the indicator, and flushes any render that
    // was held back during the drag.
    this.renderTabBar();
    if (moved) this.schedulePersist();
  }

  // Fade an edge only while chips are hidden past it: fading the right one at
  // the end of the strip would dim the last chip to suggest more that isn't
  // there. 1px of slack absorbs sub-pixel widths.
  private syncTabOverflow(): void {
    const el = this.tabBarEl;
    const hidden = el.scrollWidth - el.clientWidth;
    el.classList.toggle('fade-left', hidden > 1 && el.scrollLeft > 1);
    el.classList.toggle('fade-right', hidden > 1 && el.scrollLeft < hidden - 1);
  }

  // Inline rename: swap the label for a text input over the chip. Enter/blur
  // commits (empty clears the custom name -> default label), Escape cancels.
  private startRename(title: HTMLElement, t: Tab, current: string): void {
    const input = document.createElement('input');
    input.className = 'tab-chip-input';
    input.setAttribute('aria-label', 'Rename tab');
    input.value = t.customTitle ?? '';
    input.placeholder = current;
    input.addEventListener('pointerdown', (e) => e.stopPropagation());

    let done = false;
    const commit = (save: boolean): void => {
      if (done) return;
      done = true;
      if (save) {
        const v = input.value.trim();
        t.customTitle = v || undefined;
        this.schedulePersist();
      }
      this.renderTabBar();
    };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commit(true);
        this.focusActive();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        commit(false);
        this.focusActive();
      }
    });
    input.addEventListener('blur', () => commit(true));

    title.replaceWith(input);
    input.focus();
    input.select();
  }

  // ---- active-tab pane operations -----------------------------------------

  private active(): Tab | undefined {
    return this.byId(this.activeId);
  }

  private byId(id: string): Tab | undefined {
    return this.tabs.find((t) => t.id === id);
  }

  private rerender(t: Tab, nextFocus: string): void {
    t.layout.render(t.root);
    t.focusedLeafId = nextFocus;
    if (t.id === this.activeId) t.layout.focusLeaf(nextFocus);
    this.syncTabAttention(); // a waiting pane may have been the one closed
    this.schedulePersist();
  }

  private async split(dir: Dir, leafId: string): Promise<void> {
    const t = this.active();
    if (!t) return;
    // Inherit the source pane's live cwd so the new pane opens in the same dir.
    let cwd: string | undefined;
    try {
      const srcPaneId = await t.layout.paneIdOf(leafId);
      if (srcPaneId) cwd = await window.cerberus.cwd(srcPaneId);
    } catch {
      /* source pane gone — fall back to default cwd */
    }
    const { root: next, newLeafId } = splitLeaf(t.root, leafId, dir);
    t.root = next;
    if (cwd) t.layout.setPaneSpec(newLeafId, { cwd });
    this.rerender(t, newLeafId);
  }

  private async kill(leafId: string): Promise<void> {
    if (!(await this.confirmClose('pane'))) return;
    this.doKill(leafId);
  }

  private doKill(leafId: string): void {
    const t = this.active();
    if (!t) return;
    const next = killLeaf(t.root, leafId);
    // Killing the last pane in a tab respawns a fresh one (the tab stays alive;
    // Cmd+W is the way to close a tab).
    t.root = next ?? newLeaf();
    const stillFocused = leaves(t.root).some((l) => l.id === t.focusedLeafId);
    this.rerender(t, stillFocused ? t.focusedLeafId : firstLeaf(t.root).id);
  }

  handlePaneCmd(cmd: string, leafId?: string): void {
    const t = this.active();
    if (!t) return;
    const target = leafId ?? t.focusedLeafId;

    if (cmd === 'split-right') void this.split('row', target);
    else if (cmd === 'split-down') void this.split('column', target);
    else if (cmd === 'kill') void this.kill(target);
    else if (cmd === 'zoom') {
      // Zooming a pane focuses it: the button can be clicked on a pane that
      // isn't focused, and typing into one you can no longer see is worse.
      t.layout.toggleZoom(target);
      t.focusedLeafId = target;
      t.layout.focusLeaf(target);
    } else if (cmd === 'config') {
      const p = t.layout.paneIdOf(target);
      if (p) void p.then((paneId) => openConfigEditor(paneId));
    } else if (cmd === 'toggle-favorite') {
      const p = t.layout.paneIdOf(target);
      if (p) {
        void p
          .then((paneId) => window.cerberus.cwd(paneId))
          .then((cwd) => {
            toggleFavorite(cwd);
            // Re-sync every pane's star immediately across all tabs.
            for (const tab of this.tabs) void tab.layout.snapshotCwds();
          })
          .catch(() => {
            /* pane died before cwd resolved */
          });
      }
    } else if (cmd === 'open-docs') {
      void this.openDocs(target);
    } else if (cmd === 'open-favorites') {
      const p = t.layout.paneIdOf(target);
      if (p) {
        void p
          .then((paneId) => {
            openFavoritesOverlay((path) => {
              window.cerberus.write(paneId, `cd ${shellQuote(path)}\r`);
              t.layout.focusLeaf(target);
            });
          })
          .catch(() => {
            /* pane died before it resolved */
          });
      }
    }
  }

  // The document button -> the project's markdown, listed in a dropdown anchored to this pane and
  // read in an overlay over it. Nothing here touches the pty: the pane keeps its
  // size, so whatever TUI is running underneath never redraws.
  private async openDocs(leafId: string): Promise<void> {
    const t = this.active();
    const host = t?.layout.paneBodyOf(leafId);
    const pending = t?.layout.paneIdOf(leafId);
    if (!t || !host || !pending) return;

    let paneId: string;
    try {
      paneId = await pending;
    } catch {
      return; // pane died before its pty resolved
    }

    const { root, entries, truncated } = await window.cerberusDocs.list(paneId);
    // Closed while the listing was in flight: nothing left to anchor to.
    if (t.layout.paneBodyOf(leafId) !== host) return;
    openDocsDropdown({
      host,
      root,
      entries,
      truncated,
      onSelect: (entry: DocEntry) => {
        openMarkdownViewer({
          paneId,
          host,
          root,
          entry,
          fullscreen: this.docsFullscreen,
          remoteImages: this.docsRemoteImages,
          onClose: () => t.layout.focusLeaf(leafId),
          onFullscreenChange: (fullscreen) => void this.saveDocsFullscreen(fullscreen),
          onRemoteImagesChange: (remoteImages) => void this.saveDocsRemoteImages(remoteImages)
        });
      },
      onClose: () => t.layout.focusLeaf(leafId)
    });
  }

  private async saveDocsFullscreen(fullscreen: boolean): Promise<void> {
    this.docsFullscreen = fullscreen;
    try {
      const s = await window.cerberusSettings.get();
      await window.cerberusSettings.save({ ...s, docs: { ...s.docs, fullscreen } });
    } catch {
      /* settings unwritable — the choice still holds for this session */
    }
  }

  private async saveDocsRemoteImages(remoteImages: boolean): Promise<void> {
    this.docsRemoteImages = remoteImages;
    try {
      const s = await window.cerberusSettings.get();
      await window.cerberusSettings.save({ ...s, docs: { ...s.docs, remoteImages } });
    } catch {
      /* settings unwritable — the choice still holds for this session */
    }
  }

  // tmux-style keyboard control, scoped to the active tab.
  handleCerberusAction(action: { type: string; dir?: 'left' | 'right' | 'up' | 'down' }): void {
    const t = this.active();
    if (!t) return;
    const { type, dir } = action;
    const RESIZE_STEP = 0.04;

    if (type === 'zoom') {
      t.layout.toggleZoom(t.focusedLeafId);
    } else if (type === 'split') {
      void this.split(dir === 'down' ? 'column' : 'row', t.focusedLeafId);
    } else if (type === 'kill') {
      void this.kill(t.focusedLeafId);
    } else if (type === 'focus' && dir) {
      const target = t.layout.leafInDirection(t.focusedLeafId, dir);
      if (target) {
        t.focusedLeafId = target;
        t.layout.focusLeaf(target);
      }
    } else if (type === 'resize' && dir) {
      const axis: Dir = dir === 'left' || dir === 'right' ? 'row' : 'column';
      const delta = dir === 'right' || dir === 'down' ? RESIZE_STEP : -RESIZE_STEP;
      t.root = resizeNearest(t.root, t.focusedLeafId, axis, delta);
      t.layout.render(t.root);
      t.layout.focusLeaf(t.focusedLeafId);
      this.schedulePersist();
    }
  }

  // External driver (POST /pane) -> read-only follower pane in the active tab.
  openFollowerPane({ file, title, cwd, format, fmtPath }: OpenPanePayload): void {
    const t = this.active();
    if (!t) return;

    const pick = t.layout.pickTileTarget();
    const parentLeaf = pick?.leafId ?? t.focusedLeafId;
    const dir: Dir = pick?.dir ?? 'row';
    const { root: next, newLeafId } = splitLeaf(t.root, parentLeaf, dir);
    t.root = next;

    const q = shellQuote(file);
    const initialCommand =
      format === 'claude-stream' && fmtPath
        ? `command -v jq >/dev/null 2>&1 && tail -f ${q} | jq -Rr --unbuffered -f ${shellQuote(fmtPath)} || tail -f ${q}\r`
        : `tail -f ${q}\r`;

    t.layout.setPaneSpec(newLeafId, {
      ...(cwd ? { cwd } : {}),
      title: title || `tail:${file.split('/').pop() ?? file}`,
      initialCommand,
      readOnly: true
    });
    this.rerender(t, t.focusedLeafId); // render the follower without stealing focus
  }

  // ---- close confirmation -------------------------------------------------

  private async loadCloseConfirm(): Promise<void> {
    try {
      const s = await window.cerberusSettings.get();
      this.skipCloseConfirm = !!s.skipCloseConfirm;
      this.docsFullscreen = !!s.docs?.fullscreen;
      this.docsRemoteImages = s.docs?.remoteImages !== false;
    } catch {
      /* settings unavailable — keep confirming (the safe default) */
    }
  }

  private confirmClose(kind: 'tab' | 'pane'): Promise<boolean> {
    if (this.skipCloseConfirm) return Promise.resolve(true);
    const msg =
      kind === 'tab'
        ? 'Close this tab? Every running session inside it will be terminated.'
        : 'Close this pane? Its running session will be terminated.';
    return confirmDialog(msg);
  }

  // ---- persistence --------------------------------------------------------

  private schedulePersist(): void {
    if (this.persistTimer !== undefined) window.clearTimeout(this.persistTimer);
    this.persistTimer = window.setTimeout(() => void this.persistNow(), 800);
  }

  // A reload (or a window close) gives us no chance to await anything, and the
  // periodic snapshot can be up to 4s stale — a pane split moments earlier
  // wouldn't be in it, so on restore its pty would be reaped instead of
  // reattached. Rewrite the snapshot synchronously from the last known cwds
  // plus the live pty ids; a cwd being one cycle old is harmless, losing a pty
  // is not.
  private persistSync(): void {
    const savedTabs: SavedTab[] = this.tabs.map((t) => ({
      id: t.id,
      tree: t.root,
      cwds: t.savedCwds,
      ptys: t.layout.snapshotPtyIdsSync(),
      focusedLeafId: t.focusedLeafId,
      ...(t.customTitle ? { title: t.customTitle } : {})
    }));
    saveWorkspace({ version: 3, tabs: savedTabs, activeTabId: this.activeId });
  }

  private async persistNow(): Promise<void> {
    const savedTabs: SavedTab[] = [];
    for (const t of this.tabs) {
      const snapshot = await t.layout.snapshotCwds();
      const cwds = mergeCwds(t.root, t.savedCwds, snapshot);
      t.savedCwds = cwds;
      savedTabs.push({
        id: t.id,
        tree: t.root,
        cwds,
        ptys: await t.layout.snapshotPtyIds(),
        focusedLeafId: t.focusedLeafId,
        ...(t.customTitle ? { title: t.customTitle } : {})
      });
    }
    saveWorkspace({ version: 3, tabs: savedTabs, activeTabId: this.activeId });
  }

  // Kill every surviving pty no pane ended up owning. Runs once the restore has
  // settled, so a pane still resolving its attach can't be reaped from under it.
  private async reapOrphanPtys(): Promise<void> {
    try {
      const keep: string[] = [];
      for (const t of this.tabs) keep.push(...Object.values(await t.layout.snapshotPtyIds()));
      await window.cerberus.reap(keep);
    } catch {
      /* best effort — a leftover pty is better than a failed startup */
    }
  }
}
