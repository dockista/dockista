// icons used to be plain SVG strings assigned to a button by parsing
// them as raw markup. Under a strict CSP with `require-trusted-types-for 'script'`
// (common at banks), that kind of HTML-string assignment throws a TrustedTypes
// violation and crashes header rendering. Every icon is now a BUILDER function that
// constructs a fresh SVGElement via createElementNS — no HTML string parsing anywhere.
const SVG_NS = 'http://www.w3.org/2000/svg'

function svgEl(tag: string, attrs: Record<string, string>): SVGElement {
  const el = document.createElementNS(SVG_NS, tag)
  for (const key in attrs) el.setAttribute(key, attrs[key])
  return el
}

function icon(width: string, height: string, fill: string, children: SVGElement[]): SVGElement {
  const root = svgEl('svg', { viewBox: '0 0 16 16', width, height, fill, stroke: 'currentColor', 'stroke-width': '1.5' })
  for (const child of children) root.appendChild(child)
  return root
}

function buildClose(): SVGElement {
  return icon('14', '14', 'none', [svgEl('path', { d: 'M4 4L12 12M12 4L4 12' })])
}

function buildMaximize(): SVGElement {
  return icon('14', '14', 'none', [svgEl('rect', { x: '3', y: '3', width: '10', height: '10', rx: '1' })])
}

function buildRestore(): SVGElement {
  return icon('14', '14', 'none', [
    svgEl('rect', { x: '5', y: '5', width: '8', height: '8', rx: '1' }),
    svgEl('path', { d: 'M5 5V4a1 1 0 011-1h7a1 1 0 011 1v7a1 1 0 01-1 1h-1' }),
  ])
}

function buildPopout(): SVGElement {
  return icon('14', '14', 'none', [svgEl('path', { d: 'M10 2h4v4M14 2L8 8M6 3H3a1 1 0 00-1 1v9a1 1 0 001 1h9a1 1 0 001-1v-3' })])
}

function buildDropdown(): SVGElement {
  const root = svgEl('svg', { viewBox: '0 0 16 16', width: '10', height: '10', fill: 'currentColor' })
  root.appendChild(svgEl('path', { d: 'M4 6l4 4 4-4z' }))
  return root
}

function buildAdd(): SVGElement {
  return icon('14', '14', 'none', [svgEl('path', { d: 'M8 3v10M3 8h10' })])
}

function buildPin(): SVGElement {
  return icon('14', '14', 'none', [svgEl('path', { d: 'M5 2h6M6 2v5L4 10h8l-2-3V2M8 10v4' })])
}

/** Builder functions, one per icon — each call returns a fresh SVGElement built via
 * createElementNS. Trusted-Types safe: no HTML string is ever parsed. */
export const ICONS = {
  close: buildClose,
  maximize: buildMaximize,
  restore: buildRestore,
  popout: buildPopout,
  dropdown: buildDropdown,
  add: buildAdd,
  pin: buildPin,
} as const
