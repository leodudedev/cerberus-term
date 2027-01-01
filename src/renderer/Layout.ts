import { createTerminalPane, type TerminalPane } from './Terminal.js';
import { makeSplitter } from './Splitter.js';
import { makePaneHeader } from './PaneHeader.js';
import { openSearchOverlay } from './SearchOverlay.js';
import { viewerFor } from './MarkdownViewer.js';
import { openPaneContextMenu } from './PaneContextMenu.js';
import { isFavorite } from './favorites.js';
import { paneState } from './themes.js';
import type { PaneMenuContext } from '../core/ai-commands.js';
import type { PaneNode } from './pane-tree.js';

interface LeafEntry {
  el: HTMLElement;
  pane: TerminalPane;
  setFavoriteActive: (active: boolean) => void;
  setTitle: (title: string) => void;
  setZoomActive: (active: boolean, hiddenPanes: number) => void;
}

// One-shot overrides for a leaf about to be created (follower panes opened via
// POST /pane): cwd, header title, an initial command to run, read-only.
export interface PaneSpec {
  cwd?: string;
  title?: string;
  initialCommand?: string;
  readOnly?: boolean;
  // Session restore: adopt this still-running pty instead of spawning a shell.
  attachPaneId?: string;
}

// Pane title: last segment of the cwd. Splits on both separators — a Windows
// cwd arrives backslash-separated (core/osc7.ts), and on a single '/' split it
// would show as the whole `C:\Users\leo\dev` path.
function cwdBasename(cwd: string): string {
  return (
    cwd
      .replace(/[/\\]+$/, '')
      .split(/[/\\]/)
      .pop() || cwd
  );
}

function collectLeafIds(node: PaneNode, out: Set<string>): void {
  if (node.type === 'leaf') {
    out.add(node.id);
    return;
  }
  collectLeafIds(node.a, out);
  collectLeafIds(node.b, out);
}

// Size a child (leaf or split) inside its parent flex container via proportional
// flex-grow, so a fixed-px splitter can sit between children without overflow.
// Re-applied every render so stale flex from a previous layout can't linger.
function sizeChild(el: HTMLElement, grow: number): void {
  el.style.flex = `${grow} 1 0`;
}

// Renders a PaneNode tree to nested flex layout while keeping live terminals.
// Leaf DOM is persistent and moved (appendChild) into freshly built split
// wrappers, so xterm state + pty survive relayout.
export class Layout {
  private leaves = new Map<string, LeafEntry>();
  private paneSpecs = new Map<string, PaneSpec>();
  private lockedTitles = new Set<string>(); // leaves with a fixed custom title
  private focusedLeafId: string | null = null;
  // Leaf currently blown up to the whole tab, or null. Per-Layout, so zoom is
  // per-tab and every other tab keeps its own state.
  private zoomedLeafId: string | null = null;
  // Leaves asking for a permission. A leaf leaves the set when it's focused or
  // closed, never because its tab was looked at.
  private readonly waiting = new Set<string>();

  get waitingLeaves(): ReadonlySet<string> {
    return this.waiting;
  }

  constructor(
    private readonly container: HTMLElement,
    private readonly onFocusChange: (leafId: string) => void,
    private readonly onRatioChange: (splitId: string, ratio: number) => void,
    private readonly cwdFor: (leafId: string) => string | undefined = () => undefined
  ) {}

  // Snapshot each leaf's live cwd (for persistence) and refresh pane titles.
  // One bridge call for every leaf: asking pane by pane forked an lsof per pane
  // on macOS, and this runs on a timer.
  async snapshotCwds(): Promise<Record<string, string>> {
    const leafByPaneId = new Map<string, string>();
    for (const [id, entry] of this.leaves) {
      try {
        leafByPaneId.set(await entry.pane.paneId, id);
      } catch {
        /* pane gone */
      }
    }
    const cwds = await window.cerberus.cwds([...leafByPaneId.keys()]);

    const out: Record<string, string> = {};
    for (const [paneId, id] of leafByPaneId) {
      const cwd = cwds[paneId];
      const entry = this.leaves.get(id);
      if (cwd === undefined || !entry) continue; // pane died mid-snapshot
      out[id] = cwd;
      entry.setFavoriteActive(isFavorite(cwd));
      if (this.lockedTitles.has(id)) continue; // follower panes keep their title
      entry.setTitle(cwdBasename(cwd));
    }
    return out;
  }

  render(root: PaneNode | null): void {
    // Dispose leaves no longer in the tree before rebuilding.
    const present = new Set<string>();
    if (root) collectLeafIds(root, present);
    for (const [id, entry] of this.leaves) {
      if (!present.has(id)) {
        // Out of the map first, so a closing overlay's "focus the pane again"
        // finds nothing to focus. Then overlays before the pty: a fullscreen
        // document lives on document.body and would outlive the leaf's DOM,
        // along with its reload timer and theme listener.
        this.leaves.delete(id);
        const body = entry.el.querySelector<HTMLElement>('.pane-body');
        if (body) viewerFor(body)?.close();
        entry.pane.dispose();
        entry.el.remove();
        this.lockedTitles.delete(id);
        this.paneSpecs.delete(id);
        this.waiting.delete(id);
      }
    }
    // Zoomed pane closed (its own button, or a kill from the keymap): nothing is
    // lifted any more, and a stale id would swallow the next toggle.
    if (this.zoomedLeafId && !present.has(this.zoomedLeafId)) this.setZoom(null);

    if (!root) {
      this.container.replaceChildren();
      return;
    }

    const newRoot = this.build(root);
    // Root fills the container regardless of any stale flex from prior layouts.
    sizeChild(newRoot, 1);
    this.container.replaceChildren(newRoot);
    this.applyPaneStates();
    // A split or a kill under a zoomed pane changes how many it hides.
    this.syncZoom();
  }

  paneIdOf(leafId: string): Promise<string> | null {
    return this.leaves.get(leafId)?.pane.paneId ?? null;
  }

  focusedPane(): TerminalPane | null {
    if (!this.focusedLeafId) return null;
    return this.leaves.get(this.focusedLeafId)?.pane ?? null;
  }

  // Find bar on the focused pane. The bar is hosted by the leaf element rather
  // than the window so each pane keeps its own query and its own highlights.
  openSearch(): void {
    const entry = this.focusedLeafId ? this.leaves.get(this.focusedLeafId) : null;
    // Anchored to the body, not the leaf: the leaf's first row is the pane
    // header, and the bar should float over the terminal itself.
    const body = entry?.el.querySelector<HTMLElement>('.pane-body');
    if (!entry || !body) return;
    // A document open over this pane owns the shortcut: Cmd+F there means
    // "search the document", not "search the scrollback behind it".
    const viewer = viewerFor(body);
    if (viewer?.isOpen()) {
      viewer.openFind();
      return;
    }
    openSearchOverlay(body, entry.pane.search);
  }

  // The terminal half of a leaf, which is what pane-scoped overlays (find bar,
  // docs dropdown, document viewer) anchor to — the header stays visible above.
  paneBodyOf(leafId: string): HTMLElement | null {
    return this.leaves.get(leafId)?.el.querySelector<HTMLElement>('.pane-body') ?? null;
  }

  // leafId -> paneId for every live pane. Persisted so the next renderer can
  // reattach these ptys, and used to tell main which ones are still claimed.
  // Sync counterpart of snapshotPtyIds, for the beforeunload persist. Panes
  // whose spawn hasn't resolved yet are simply absent — there is no pty id to
  // record for them anyway.
  snapshotPtyIdsSync(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, entry] of this.leaves) {
      const paneId = entry.pane.paneIdNow();
      if (paneId) out[id] = paneId;
    }
    return out;
  }

  async snapshotPtyIds(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const [id, entry] of this.leaves) {
      try {
        out[id] = await entry.pane.paneId;
      } catch {
        /* pane never resolved */
      }
    }
    return out;
  }

  // Register overrides for a leaf that will be built on the next render.
  setPaneSpec(leafId: string, spec: PaneSpec): void {
    this.paneSpecs.set(leafId, spec);
  }

  // Auto-tiling target for an externally-opened pane: split the largest leaf
  // along its longer side (wide -> row, tall -> column) so repeated opens tend
  // toward a balanced grid instead of ever-thinner columns.
  pickTileTarget(): { leafId: string; dir: 'row' | 'column' } | null {
    let best: string | null = null;
    let bestArea = -1;
    let w = 0;
    let h = 0;
    for (const [id, entry] of this.leaves) {
      const r = entry.el.getBoundingClientRect();
      const area = r.width * r.height;
      if (area > bestArea) {
        bestArea = area;
        best = id;
        w = r.width;
        h = r.height;
      }
    }
    if (!best) return null;
    return { leafId: best, dir: w >= h ? 'row' : 'column' };
  }

  // Geometric nearest leaf from `fromId` in a direction (for keyboard focus nav).
  leafInDirection(
    fromId: string,
    dir: 'left' | 'right' | 'up' | 'down'
  ): string | null {
    const from = this.leaves.get(fromId);
    if (!from) return null;
    const r = from.el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;

    let best: string | null = null;
    let bestDist = Infinity;
    for (const [id, entry] of this.leaves) {
      if (id === fromId) continue;
      const rr = entry.el.getBoundingClientRect();
      const dx = rr.left + rr.width / 2 - cx;
      const dy = rr.top + rr.height / 2 - cy;
      let inDir = false;
      if (dir === 'right') inDir = dx > 5 && Math.abs(dy) <= Math.abs(dx);
      else if (dir === 'left') inDir = dx < -5 && Math.abs(dy) <= Math.abs(dx);
      else if (dir === 'down') inDir = dy > 5 && Math.abs(dx) <= Math.abs(dy);
      else if (dir === 'up') inDir = dy < -5 && Math.abs(dx) <= Math.abs(dy);
      if (!inDir) continue;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = id;
      }
    }
    return best;
  }

  // Re-measure every live pane. Called when this layout's tab becomes visible
  // again: panes deferred their fit while the tab was display:none.
  refit(): void {
    for (const entry of this.leaves.values()) entry.pane.refit();
  }

  focusLeaf(leafId: string): void {
    // A late caller (an overlay closing after its pane) must not point focus
    // at a leaf that no longer exists.
    if (!this.leaves.has(leafId)) return;
    this.focusedLeafId = leafId;
    this.leaves.get(leafId)?.pane.focus();
    this.applyPaneStates();
  }

  // Reverse lookup paneId -> leafId. paneId is async (resolved once at spawn);
  // only called on rare permission events, so the linear scan is fine.
  async leafForPaneId(paneId: string): Promise<string | null> {
    for (const [leafId, entry] of this.leaves) {
      try {
        if ((await entry.pane.paneId) === paneId) return leafId;
      } catch {
        /* pane gone */
      }
    }
    return null;
  }

  // tmux's `Ctrl+B z`: blow the pane up to the whole tab and back. The leaf is
  // lifted over the layout with a CSS class rather than pulled out of the tree,
  // so the terminal and its pty never move and unzoom is another class flip.
  // Zooming a different pane replaces the zoom instead of stacking one on top.
  toggleZoom(leafId: string): void {
    if (!this.leaves.has(leafId)) return;
    this.setZoom(this.zoomedLeafId === leafId ? null : leafId);
  }

  isZoomed(leafId: string): boolean {
    return this.zoomedLeafId === leafId;
  }

  private setZoom(leafId: string | null): void {
    this.zoomedLeafId = leafId;
    this.syncZoom();
    // The pane changed size; its ResizeObserver refits, but the ones underneath
    // are now hidden and would come back at the wrong size on unzoom.
    this.refit();
  }

  private syncZoom(): void {
    for (const [id, entry] of this.leaves) {
      const on = id === this.zoomedLeafId;
      entry.el.classList.toggle('zoomed', on);
      entry.setZoomActive(on, this.leaves.size - 1);
    }
  }

  markLeafAttention(leafId: string): void {
    if (!this.leaves.has(leafId)) return;
    this.waiting.add(leafId);
    this.applyPaneStates();
  }

  clearLeafAttention(leafId: string): void {
    if (this.waiting.delete(leafId)) this.applyPaneStates();
  }

  private build(node: PaneNode): HTMLElement {
    if (node.type === 'leaf') return this.leafEl(node.id);

    const div = document.createElement('div');
    div.className = `split ${node.dir}`;

    const a = this.build(node.a);
    const b = this.build(node.b);
    sizeChild(a, node.ratio);
    sizeChild(b, 1 - node.ratio);

    const splitter = makeSplitter(
      node.dir,
      (ratio) => {
        // live: cheap flex-grow update, no tree render
        a.style.flexGrow = String(ratio);
        b.style.flexGrow = String(1 - ratio);
      },
      (ratio) => this.onRatioChange(node.id, ratio)
    );

    div.append(a, splitter, b);
    return div;
  }

  private leafEl(id: string): HTMLElement {
    let entry = this.leaves.get(id);
    if (!entry) {
      const el = document.createElement('section');
      el.className = 'pane';
      el.dataset['leafId'] = id;

      const body = document.createElement('div');
      body.className = 'pane-body';

      const spec = this.paneSpecs.get(id);
      const cwd = spec?.cwd ?? this.cwdFor(id);
      const pane = createTerminalPane(body, {
        ...(cwd ? { cwd } : {}),
        ...(spec?.attachPaneId ? { attachPaneId: spec.attachPaneId } : {})
      });
      const follower = spec?.readOnly === true;
      const {
        el: header,
        setTitle: setHeaderTitle,
        setFavoriteActive: setHeaderFavorite,
        setZoomActive
      } = makePaneHeader(id, () => pane.focus(), { follower });
      const setTitle = (title: string): void => {
        setHeaderTitle(title);
        el.setAttribute('aria-label', title);
      };
      // The star's state is also what the right-click menu offers ("Add to" vs
      // "Remove from"), so keep it here rather than reading it back off the DOM.
      let favorite = false;
      const setFavoriteActive = (active: boolean): void => {
        favorite = active;
        setHeaderFavorite(active);
      };
      setTitle(spec?.title || (cwd ? cwdBasename(cwd) : 'terminal'));
      if (cwd) setFavoriteActive(isFavorite(cwd));

      if (spec) {
        this.paneSpecs.delete(id); // one-shot
        if (spec.title) this.lockedTitles.add(id);
        if (spec.readOnly) pane.setReadOnly(true);
        if (spec.initialCommand) {
          void pane.paneId.then((pid) => window.cerberus.write(pid, spec.initialCommand!));
        }
      }

      // Right-click menu: the same favourites/close operations as the header
      // buttons, without going up to the header for them.
      body.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        void openMenuAt(e.clientX, e.clientY);
      });
      // What the menu offers depends on what's running, which only main can
      // tell. If a second right-click lands meanwhile, only that one opens.
      let menuRequest = 0;
      const openMenuAt = async (x: number, y: number): Promise<void> => {
        const request = ++menuRequest;
        const ptyId = await pane.paneId;
        const context = await window.cerberus
          .menuContext(ptyId)
          .catch((): PaneMenuContext => ({ activity: 'unknown', commands: [] }));
        if (request !== menuRequest || !body.isConnected) return;
        openPaneContextMenu(x, y, {
          ...context,
          leafId: id,
          showFavorites: !follower,
          isFavorite: favorite,
          clearScreen: () => pane.clearScreen(),
          // Ctrl+U first: a half-typed line would otherwise run with the
          // command glued to its end.
          runCommand: (name) => window.cerberus.write(ptyId, `\x15${name}\r`)
        });
      };

      el.append(header, body);
      pane.onFocus(() => {
        this.focusedLeafId = id;
        this.applyPaneStates();
        this.onFocusChange(id);
      });
      entry = { el, pane, setFavoriteActive, setTitle, setZoomActive };
      this.leaves.set(id, entry);
    }
    return entry.el;
  }

  // Focus and attention, on the DOM and on the terminal together: the two paint
  // adjacent pixels of the same surface.
  private applyPaneStates(): void {
    for (const [id, entry] of this.leaves) {
      const focused = id === this.focusedLeafId;
      const waiting = this.waiting.has(id);
      entry.el.classList.toggle('focused', focused);
      entry.el.classList.toggle('attention', waiting);
      entry.pane.setState(paneState(focused, waiting));
    }
  }
}
