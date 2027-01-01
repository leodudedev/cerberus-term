// One stroked icon set for the chrome (tabs, pane header, find bars, menus,
// document toolbar, dialogs).
//
// Unicode glyphs were the first cut and they don't work at this size: every
// glyph comes from a different block, so they land at different weights and
// optical sizes in the system font, and a few read as nothing at all. These are
// all drawn on the same 18-unit grid and shown at 18px, so a stroke lands where
// it was drawn. Size, stroke and colour come from `.icon` in styles.css.
//
// Always decorative: the control around an icon carries the name.

const icon = (body: string): string =>
  `<svg class="icon" viewBox="0 0 18 18" aria-hidden="true">${body}</svg>`;

export const ICONS = {
  doc: icon('<path d="M4 2h6.5L14 5.5V16H4zM10.5 2v3.5H14M6.5 9h5M6.5 12h5"/>'),
  star: icon(
    '<path d="M9 2l2.1 4.5 4.9.6-3.6 3.4.9 4.9L9 13l-4.3 2.4.9-4.9L2 7.1l4.9-.6z"/>'
  ),
  favorites: icon(
    '<path d="M6 2l1.3 2.7 2.9.4-2.1 2 .5 2.9L6 8.6 3.4 10l.5-2.9-2.1-2 2.9-.4z" fill="currentColor"/>' +
      '<path d="M12.5 4.5H16M12.5 8.5H16M3 13.5h13"/>'
  ),
  splitRight: icon('<path d="M2 3h14v12H2z"/><path d="M9.5 3H16v12H9.5z" fill="currentColor"/>'),
  splitDown: icon('<path d="M2 3h14v12H2z"/><path d="M2 9.5h14V15H2z" fill="currentColor"/>'),
  expand: icon('<path d="M10.5 3H15v4.5M15 3l-4.8 4.8M7.5 15H3v-4.5M3 15l4.8-4.8"/>'),
  collapse: icon('<path d="M15.5 7H11V2.5M11 7l5-5M2.5 11H7v4.5M7 11l-5 5"/>'),
  close: icon('<path d="M4.5 4.5l9 9M13.5 4.5l-9 9"/>'),
  config: icon(
    '<path d="M7 2.5c-2 0-2.5.8-2.5 2.5v2c0 1.2-.6 2-2 2 1.4 0 2 .8 2 2v2c0 1.7.5 2.5 2.5 2.5M11 2.5c2 0 2.5.8 2.5 2.5v2c0 1.2.6 2 2 2-1.4 0-2 .8-2 2v2c0 1.7-.5 2.5-2.5 2.5"/>'
  ),
  more: icon('<path d="M4 9h.01M9 9h.01M14 9h.01" stroke-width="3"/>'),
  clear: icon('<path d="M6.5 14.5L2.5 10.5 10 3l5 5-6.5 6.5zM6.2 6.8l5 5M8.5 14.5H15.5"/>'),
  run: icon('<path d="M2.5 3.5h13v11h-13zM5.5 7l2 2-2 2M9.5 11.5h3"/>'),
  plus: icon('<path d="M9 3.5v11M3.5 9h11"/>'),
  help: icon(
    '<circle cx="9" cy="9" r="7"/>' +
      '<path d="M7 7.2c0-1.2.9-2 2-2s2 .8 2 1.9c0 1.4-2 1.5-2 2.9M9 12.7h.01"/>'
  ),
  layers: icon('<path d="M2.5 6.5h9v9h-9z"/><path d="M6.5 3.5V2.5h9v9h-1.5"/>'),
  back: icon('<path d="M11 4L6 9l5 5"/>'),
  find: icon('<circle cx="8" cy="8" r="5"/><path d="M11.7 11.7L15.5 15.5"/>'),
  chevronUp: icon('<path d="M4 11l5-5 5 5"/>'),
  chevronDown: icon('<path d="M4 7l5 5 5-5"/>'),
  globe: icon(
    '<circle cx="9" cy="9" r="6.8"/>' +
      '<path d="M2.2 9h13.6M9 2.2c4.6 4 4.6 9.6 0 13.6M9 2.2c-4.6 4-4.6 9.6 0 13.6"/>'
  ),
  globeOff: icon(
    '<circle cx="9" cy="9" r="6.8"/>' +
      '<path d="M2.2 9h13.6M9 2.2c4.6 4 4.6 9.6 0 13.6M9 2.2c-4.6 4-4.6 9.6 0 13.6"/>' +
      '<path d="M2 16L16 2" stroke-width="2.2"/>'
  ),
  check: icon('<path d="M3.5 9.5l3.7 3.7L14.5 5.5"/>'),
  minus: icon('<path d="M4 9h10"/>'),
  alert: icon('<path d="M9 2.5L16.5 15.5h-15z"/><path d="M9 7v4M9 13.3h.01"/>'),
  // Not decorative: a waiting tab has no other text saying so. Its "!" is drawn
  // in --ask-ink, which has to contrast with the bubble and not with the bar.
  waiting:
    '<svg class="icon attention-icon" viewBox="0 0 16 16" role="img" aria-label="Waiting for permission">' +
    '<path d="M2 2.5h12v9H8.5L5 14.5v-3H2z" fill="currentColor"/>' +
    '<path d="M8 4.8v2.7M8 9.5h.01" stroke="var(--ask-ink)" stroke-width="1.8"/></svg>'
};

// An icon as an element, for the places that mix it with text of their own.
export function iconEl(svg: string): SVGElement {
  const t = document.createElement('template');
  t.innerHTML = svg;
  return t.content.firstElementChild as SVGElement;
}

// The icon-only button every bar is made of. The name goes in both places: the
// tooltip for whoever hovers, the label for whoever listens.
export function iconButton(className: string, svg: string, name: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.innerHTML = svg;
  nameButton(b, name);
  return b;
}

export function nameButton(b: HTMLButtonElement, name: string): void {
  b.title = name;
  b.setAttribute('aria-label', name);
}
