import { docKind, textLanguage, type DocEntry } from '../core/docs-bridge.js';
import { highlightCode, renderMarkdown, renderMermaid, slugify } from './markdown.js';
import { currentTheme } from './themes.js';
import { iconButton, ICONS, nameButton } from './icons.js';
import { trapTab } from './modal.js';
import { IS_MAC } from './shortcuts.js';

// The document viewer opened from the pane header's document dropdown. Two
// modes, switchable from its own toolbar: over the pane (keeps the other
// sessions visible) or over the whole window (what a wide mermaid diagram
// needs). Either way it's an overlay, never a pane: the pty underneath is never
// resized, so the TUI in it doesn't redraw when a document is opened or
// closed.

export interface ViewerHandle {
  close(): void;
  openFind(): void;
  isOpen(): boolean;
}

export interface ViewerOptions {
  paneId: string;
  // The .pane element this viewer belongs to, and where it renders in pane mode.
  host: HTMLElement;
  root: string;
  entry: DocEntry;
  fullscreen: boolean;
  // Whether a document may pull the images it points at off the network.
  remoteImages: boolean;
  // Called once the viewer is gone, so the caller can put focus back in the pty.
  onClose(): void;
  // Persisted when the toolbar toggle is used, so the choice sticks.
  onFullscreenChange?(fullscreen: boolean): void;
  onRemoteImagesChange?(remoteImages: boolean): void;
}

// Per document shown: the most image data (data: URL characters, local and
// web together) inlined into it, and how many web images are fetched at once.
// Past the budget the remaining images keep their alt-text chip.
const IMAGE_BUDGET_CHARS = 48 * 1024 * 1024;
const REMOTE_IMAGE_CONCURRENCY = 4;

// Past this a linked text file shows unhighlighted: highlight.js runs on the
// renderer thread, and a multi-MB log would freeze every pane with it.
const TEXT_HIGHLIGHT_MAX_CHARS = 200_000;

const FIND_HIGHLIGHT = 'md-find';
const FIND_ACTIVE_HIGHLIGHT = 'md-find-active';

const openViewers = new WeakMap<HTMLElement, ViewerHandle>();

export function viewerFor(host: HTMLElement): ViewerHandle | undefined {
  return openViewers.get(host);
}

// Path helpers: the renderer has no node:path, and these only ever see paths
// that came out of the scan (plus a relative href from a document).
function isWindowsPath(abs: string): boolean {
  return /^[a-z]:\\/i.test(abs) || (abs.includes('\\') && !abs.includes('/'));
}

function resolveRelative(baseAbs: string, href: string, root: string): string | null {
  const sep = isWindowsPath(baseAbs) ? '\\' : '/';
  const parts = baseAbs.split(/[/\\]/);
  parts.pop(); // drop the file name — links are relative to its directory
  const start = href.startsWith('/') ? root.split(/[/\\]/) : parts;
  const out = [...start];
  for (const seg of href.replace(/^\//, '').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length > 1) out.pop();
      continue;
    }
    out.push(seg);
  }
  const resolved = out.join(sep);
  return resolved || null;
}

function relFrom(root: string, abs: string): string {
  const normalizedRoot = root.replace(/[/\\]+$/, '');
  if (!abs.startsWith(normalizedRoot)) return abs;
  return abs.slice(normalizedRoot.length + 1).split('\\').join('/');
}

function remoteImagesTitle(on: boolean): string {
  return on ? 'Web images on — click to stop fetching them' : 'Load images from the web';
}

export function openMarkdownViewer(opts: ViewerOptions): ViewerHandle {
  const { paneId, host, root, onClose, onFullscreenChange, onRemoteImagesChange } = opts;

  const existing = openViewers.get(host);
  if (existing) existing.close();

  let fullscreen = opts.fullscreen;
  let remoteImages = opts.remoteImages;
  let current: DocEntry = opts.entry;
  // Where "back" goes: every internal link followed pushes the document it left.
  const history: DocEntry[] = [];

  const overlay = document.createElement('div');
  overlay.className = 'md-viewer';
  overlay.setAttribute('role', 'dialog');

  const bar = document.createElement('div');
  bar.className = 'md-bar';

  const back = iconButton('md-btn', ICONS.back, 'Back');
  back.disabled = true;
  const title = document.createElement('span');
  title.className = 'md-title';
  const spacer = document.createElement('span');
  spacer.className = 'md-spacer';
  const findBtn = iconButton('md-btn', ICONS.find, `Find in document (${IS_MAC ? '⌘F' : 'Ctrl+F'})`);
  const remoteBtn = iconButton('md-btn', ICONS.globe, '');
  const paintRemote = (): void => {
    remoteBtn.innerHTML = remoteImages ? ICONS.globe : ICONS.globeOff;
    remoteBtn.classList.toggle('md-btn-on', remoteImages);
    remoteBtn.setAttribute('aria-pressed', String(remoteImages));
    nameButton(remoteBtn, remoteImagesTitle(remoteImages));
  };
  paintRemote();
  const expand = iconButton('md-btn', ICONS.expand, '');
  const sep = document.createElement('span');
  sep.className = 'pane-sep';
  sep.setAttribute('aria-hidden', 'true');
  const closeBtn = iconButton('md-btn md-close', ICONS.close, 'Close (Esc)');

  bar.append(back, title, spacer, remoteBtn, findBtn, expand, sep, closeBtn);

  const content = document.createElement('div');
  content.className = 'md-content';

  const article = document.createElement('article');
  article.className = 'md-body';
  content.append(article);

  overlay.append(bar, content);

  // ---- find in document ----------------------------------------------------
  // CSS Custom Highlights rather than wrapping matches in <mark>: no DOM
  // mutation, so a re-render (theme change, navigation) can't tear apart the
  // markup the highlighter injected, and nothing shifts on screen.
  const findBar = document.createElement('div');
  findBar.className = 'search-bar md-find';
  findBar.setAttribute('role', 'search');
  const findInput = document.createElement('input');
  findInput.className = 'search-input';
  findInput.type = 'text';
  findInput.placeholder = 'Find in document';
  findInput.spellcheck = false;
  findInput.setAttribute('aria-label', 'Find in document');
  const findCount = document.createElement('span');
  findCount.className = 'search-count';
  findCount.setAttribute('aria-live', 'polite');
  const findPrev = iconButton('search-nav', ICONS.chevronUp, 'Previous (Shift+Enter)');
  const findNext = iconButton('search-nav', ICONS.chevronDown, 'Next (Enter)');
  const findClose = iconButton('search-nav', ICONS.close, 'Close (Esc)');
  findBar.append(findInput, findCount, findPrev, findNext, findClose);

  // Same as the terminal's find bar (SearchOverlay).
  const setNoMatch = (none: boolean): void => {
    findInput.classList.toggle('no-match', none);
    findPrev.disabled = none;
    findNext.disabled = none;
    if (none) findCount.textContent = 'No results';
  };

  let ranges: Range[] = [];
  let activeMatch = -1;

  const highlightsAvailable = (): boolean =>
    typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

  const clearFind = (): void => {
    ranges = [];
    activeMatch = -1;
    if (!highlightsAvailable()) return;
    CSS.highlights.delete(FIND_HIGHLIGHT);
    CSS.highlights.delete(FIND_ACTIVE_HIGHLIGHT);
  };

  // One flat string for the whole document plus the text node each offset came
  // from, so a match spanning `**bold**` (three nodes) still becomes one Range.
  const textIndex = (): { text: string; nodes: { node: Text; start: number }[] } => {
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    const nodes: { node: Text; start: number }[] = [];
    let text = '';
    let node = walker.nextNode() as Text | null;
    while (node) {
      nodes.push({ node, start: text.length });
      text += node.data;
      node = walker.nextNode() as Text | null;
    }
    return { text, nodes };
  };

  const rangeFor = (
    nodes: { node: Text; start: number }[],
    from: number,
    to: number
  ): Range | null => {
    const locate = (offset: number): { node: Text; offset: number } | null => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        const n = nodes[i];
        if (n && offset >= n.start) return { node: n.node, offset: offset - n.start };
      }
      return null;
    };
    const startAt = locate(from);
    const endAt = locate(to);
    if (!startAt || !endAt) return null;
    const range = document.createRange();
    try {
      range.setStart(startAt.node, Math.min(startAt.offset, startAt.node.data.length));
      range.setEnd(endAt.node, Math.min(endAt.offset, endAt.node.data.length));
    } catch {
      return null;
    }
    return range;
  };

  const paintFind = (): void => {
    if (!highlightsAvailable()) return;
    CSS.highlights.set(FIND_HIGHLIGHT, new Highlight(...ranges));
    const active = ranges[activeMatch];
    if (active) CSS.highlights.set(FIND_ACTIVE_HIGHLIGHT, new Highlight(active));
    else CSS.highlights.delete(FIND_ACTIVE_HIGHLIGHT);
  };

  const scrollToMatch = (): void => {
    const active = ranges[activeMatch];
    if (!active) return;
    const target = active.startContainer.parentElement;
    target?.scrollIntoView({ block: 'center' });
  };

  const runFind = (restart: boolean): void => {
    const query = findInput.value;
    clearFind();
    if (!query) {
      findCount.textContent = '';
      setNoMatch(false);
      return;
    }
    if (!highlightsAvailable()) {
      findCount.textContent = 'n/a';
      return;
    }
    const { text, nodes } = textIndex();
    const haystack = text.toLowerCase();
    const needle = query.toLowerCase();
    let at = haystack.indexOf(needle);
    while (at >= 0 && ranges.length < 2000) {
      const range = rangeFor(nodes, at, at + needle.length);
      if (range) ranges.push(range);
      at = haystack.indexOf(needle, at + needle.length);
    }
    setNoMatch(ranges.length === 0);
    if (ranges.length === 0) return;
    activeMatch = restart ? 0 : Math.min(Math.max(activeMatch, 0), ranges.length - 1);
    paintFind();
    findCount.textContent = `${activeMatch + 1}/${ranges.length}`;
    if (restart) scrollToMatch();
  };

  const step = (delta: number): void => {
    if (ranges.length === 0) return;
    activeMatch = (activeMatch + delta + ranges.length) % ranges.length;
    paintFind();
    findCount.textContent = `${activeMatch + 1}/${ranges.length}`;
    scrollToMatch();
  };

  const findOpen = (): boolean => findBar.isConnected;

  const openFind = (): void => {
    if (!findOpen()) overlay.append(findBar);
    findInput.focus();
    findInput.select();
    if (findInput.value) runFind(true);
  };

  const closeFind = (): void => {
    clearFind();
    findBar.remove();
    findCount.textContent = '';
    content.focus();
  };

  findInput.addEventListener('input', () => runFind(true));
  // On the bar and not on the field: Esc has to close it from its buttons too.
  findBar.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') return; // the full-window trap is further up
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      closeFind();
    } else if (e.key === 'Enter' && e.target === findInput) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  });
  findPrev.addEventListener('click', () => step(-1));
  findNext.addEventListener('click', () => step(1));
  findClose.addEventListener('click', closeFind);

  // ---- document loading ----------------------------------------------------

  // Bumped by every load and by close. Each await in the loading path checks it
  // on the way back, so an answer for a document no longer shown — or for a
  // viewer already closed — is dropped instead of written into the page.
  let generation = 0;
  // Bumped whenever web images are (re)requested or turned off, so a fetch
  // still in flight from an earlier request can't paint over the chips.
  let remoteEpoch = 0;
  const imageChars = { local: 0, remote: 0 };
  const imageFits = (data: string): boolean =>
    imageChars.local + imageChars.remote + data.length <= IMAGE_BUDGET_CHARS;

  const decorate = (): void => {
    void highlightCode(article);
    void renderMermaid(article, currentTheme() === 'dark');
  };

  // A document's own screenshots. The page's CSP allows `data:` and nothing
  // remote, so main hands the bytes over inlined.
  const inlineImages = async (gen: number): Promise<void> => {
    const images = article.querySelectorAll<HTMLImageElement>('img[data-md-src]');
    for (const img of images) {
      const src = img.dataset['mdSrc'];
      if (!src) continue;
      const abs = resolveRelative(current.abs, src, root);
      if (!abs) {
        img.classList.add('md-img-missing');
        continue;
      }
      const data = await window.cerberusDocs.asset(paneId, abs);
      if (gen !== generation) return;
      if (data && imageFits(data)) {
        imageChars.local += data.length;
        img.src = data;
      } else img.classList.add('md-img-missing');
    }
    parkRemoteImages();
    if (remoteImages) void loadRemoteImages();
  };

  // A README's badge row. The page can't load those itself (CSP), and leaving
  // the URL in place buys a broken-image glyph painted over the alt text, so the
  // src moves to a data-attribute and main fetches it right after. With the
  // toolbar toggle off the alt text stands in as a chip instead.
  const parkRemoteImages = (): void => {
    for (const img of article.querySelectorAll<HTMLImageElement>('img[src]')) {
      const src = img.getAttribute('src') ?? '';
      if (!/^https?:/i.test(src)) continue;
      img.dataset['mdRemote'] = src;
      img.removeAttribute('src');
      img.classList.add('md-img-missing');
    }
  };

  // A few at a time: a badge row is a dozen requests to the same host, and
  // doing them one after another would have the document filling in for
  // seconds — but a page of hundreds shouldn't open hundreds of downloads.
  // One request per URL, however many times the page repeats the badge.
  const loadRemoteImages = async (): Promise<void> => {
    const gen = generation;
    const epoch = ++remoteEpoch;
    const live = (): boolean => gen === generation && epoch === remoteEpoch;
    const byUrl = new Map<string, HTMLImageElement[]>();
    for (const img of article.querySelectorAll<HTMLImageElement>('img[data-md-remote]')) {
      const url = img.dataset['mdRemote'];
      if (!url || img.getAttribute('src')) continue;
      byUrl.set(url, [...(byUrl.get(url) ?? []), img]);
    }
    const queue = [...byUrl];
    const worker = async (): Promise<void> => {
      for (let next = queue.shift(); next && live(); next = queue.shift()) {
        const [url, imgs] = next;
        const data = await window.cerberusDocs.remoteAsset(url);
        // No data: offline, not an image, too big. Not live: closed, another
        // document, or web images turned off meanwhile. The chip stays.
        if (!data || !live() || !imageFits(data)) continue;
        imageChars.remote += data.length;
        for (const img of imgs) {
          img.src = data;
          img.classList.remove('md-img-missing');
        }
      }
    };
    await Promise.all(Array.from({ length: REMOTE_IMAGE_CONCURRENCY }, worker));
  };

  const dropRemoteImages = (): void => {
    remoteEpoch++;
    imageChars.remote = 0;
    for (const img of article.querySelectorAll<HTMLImageElement>('img[data-md-remote]')) {
      img.removeAttribute('src');
      img.classList.add('md-img-missing');
    }
  };

  const load = async (entry: DocEntry, anchor?: string, keepScroll = false): Promise<void> => {
    const gen = ++generation;
    current = entry;
    title.textContent = relFrom(root, entry.abs);
    title.title = entry.abs;
    overlay.setAttribute('aria-label', title.textContent);
    back.disabled = history.length === 0;
    clearFind();
    const scroll = content.scrollTop;

    const res = await window.cerberusDocs.read(paneId, entry.abs);
    if (gen !== generation) return;
    if (!res.ok) {
      article.replaceChildren();
      const err = document.createElement('div');
      err.className = 'md-error';
      err.textContent = res.error;
      article.append(err);
      return;
    }
    imageChars.local = 0;
    imageChars.remote = 0;
    if (docKind(entry.abs) === 'text') {
      // Verbatim, as text content: nothing in the file is ever parsed as markup.
      const pre = document.createElement('pre');
      pre.className = 'md-pre';
      const code = document.createElement('code');
      const lang = textLanguage(entry.abs);
      if (lang && res.content.length <= TEXT_HIGHLIGHT_MAX_CHARS) code.dataset['lang'] = lang;
      code.textContent = res.content;
      pre.append(code);
      article.replaceChildren(pre);
    } else {
      article.innerHTML = renderMarkdown(res.content);
    }
    // A reload keeps you where you were reading; opening a document starts at
    // the top. Either way the mtime we just rendered is the one to compare
    // against, so a save that lands mid-read isn't missed.
    content.scrollTop = keepScroll ? scroll : 0;
    // The link that was followed is gone, and a disabled Back can't keep the
    // focus: without this Esc would stop closing the document.
    if (!keepScroll && document.activeElement === document.body) content.focus();
    const mtime = await window.cerberusDocs.mtime(paneId, entry.abs);
    if (gen !== generation) return;
    seenMtime = mtime;
    decorate();
    void inlineImages(gen);
    if (anchor) {
      const target = article.querySelector(`#${CSS.escape(anchor)}`);
      target?.scrollIntoView({ block: 'start' });
    }
    if (findOpen() && findInput.value) runFind(true);
  };

  // Links: a relative file opens in place (with history) — markdown rendered,
  // plain text verbatim, anything else as a message — an anchor scrolls, and
  // an absolute URL goes through window.open, whose handler in main hands
  // http(s) to the system browser and denies the rest. Never as a navigation of
  // this window: main cancels those, but the page is the one holding every pane.
  article.addEventListener('click', (e) => {
    const link = (e.target as HTMLElement | null)?.closest('a');
    const href = link?.getAttribute('href');
    if (!href) return;

    e.preventDefault();
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
      window.open(href, '_blank', 'noopener');
      return;
    }
    if (href.startsWith('#')) {
      const target = article.querySelector(`#${CSS.escape(slugify(href.slice(1)))}`);
      target?.scrollIntoView({ block: 'start' });
      return;
    }
    const [path, anchor] = href.split('#');
    if (!path) return;
    const abs = resolveRelative(current.abs, path, root);
    if (!abs) return;
    history.push(current);
    void load({ rel: relFrom(root, abs), abs, mtimeMs: 0, pinned: false }, anchor);
  });

  back.addEventListener('click', () => {
    const previous = history.pop();
    if (previous) void load(previous);
  });

  // ---- mode, theme, lifecycle ---------------------------------------------

  const mount = (): void => {
    const scroll = content.scrollTop;
    overlay.classList.toggle('fullscreen', fullscreen);
    overlay.setAttribute('aria-modal', String(fullscreen));
    expand.innerHTML = fullscreen ? ICONS.collapse : ICONS.expand;
    nameButton(expand, fullscreen ? 'Toggle full window' : 'Open full window');
    (fullscreen ? document.body : host).append(overlay);
    content.scrollTop = scroll;
  };

  remoteBtn.addEventListener('click', () => {
    remoteImages = !remoteImages;
    paintRemote();
    if (remoteImages) void loadRemoteImages();
    else dropRemoteImages();
    onRemoteImagesChange?.(remoteImages);
  });

  expand.addEventListener('click', () => {
    fullscreen = !fullscreen;
    mount();
    onFullscreenChange?.(fullscreen);
    content.focus();
  });

  // Documents are read once, so a file rewritten underneath — an agent editing
  // the very spec you have open — would sit there stale until reopened. Polling
  // the mtime rather than fs.watch: an editor (or our own settings writer) that
  // saves through a temp file and a rename replaces the inode, which a watch on
  // the old one never hears about.
  let seenMtime: number | null = null;
  const RELOAD_POLL_MS = 1500;
  // The mtime of a file still being written, held until it stops moving.
  let pendingMtime: number | null = null;
  const poll = window.setInterval(() => {
    // Nothing to poll for a window in the background or a document sitting in
    // an inactive tab — those keep their DOM, so only the layout knows.
    if (document.hidden || overlay.offsetParent === null) return;
    void (async () => {
      const gen = generation;
      const at = await window.cerberusDocs.mtime(paneId, current.abs);
      // Closed, or another document opened, while the stat was out.
      if (gen !== generation) return;
      // Null is a deleted or unreadable file: keep showing what we have rather
      // than blanking the document someone is reading.
      if (at === null) return;
      if (seenMtime === null) {
        seenMtime = at; // a stat that failed earlier, answering again now
        return;
      }
      if (at === seenMtime) return;
      // One tick of quiet before re-rendering. A file being appended to (a log,
      // an agent writing a long document) would otherwise re-parse, re-highlight
      // and re-draw its mermaid diagrams on every single tick.
      if (at !== pendingMtime) {
        pendingMtime = at;
        return;
      }
      pendingMtime = null;
      await load(current, undefined, true);
    })();
  }, RELOAD_POLL_MS);

  const onTheme = (): void => decorate();
  window.addEventListener('theme-change', onTheme);

  let closed = false;
  const close = (): void => {
    if (closed) return;
    closed = true;
    generation++;
    remoteEpoch++;
    clearFind();
    window.clearInterval(poll);
    window.removeEventListener('theme-change', onTheme);
    overlay.remove();
    openViewers.delete(host);
    onClose();
  };

  // Esc closes the find bar first, then the viewer. Nothing is forwarded to the
  // pty: an Esc that reached the agent CLI underneath would interrupt its turn.
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      if (findOpen()) closeFind();
      else close();
      return;
    }
    // Full window, everything behind it is out of sight: Tab must not get there.
    if (e.key === 'Tab' && fullscreen) trapTab(e, overlay);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFind();
    }
  });

  closeBtn.addEventListener('click', close);
  findBtn.addEventListener('click', openFind);

  // Focusable so the overlay itself takes the keys (and the arrows scroll it)
  // the moment it opens, without stealing them back from the find bar.
  content.tabIndex = 0;

  mount();
  const handle: ViewerHandle = { close, openFind, isOpen: () => !closed };
  openViewers.set(host, handle);
  void load(current).then(() => {
    if (!closed) content.focus();
  });
  return handle;
}
