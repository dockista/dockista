import { isRtl } from './geometry'

/** Writes only a change: every write costs style work in the browser. */
export function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value)
}

export function applyTabListA11y(tabsContainer: HTMLElement, label: string): void {
  tabsContainer.setAttribute('role', 'tablist')
  tabsContainer.setAttribute('aria-label', label)
}

export function applyTabA11y(tab: HTMLElement, panelId: string, isActive: boolean): void {
  setAttr(tab, 'role', 'tab')
  setAttr(tab, 'aria-selected', String(isActive))
  setAttr(tab, 'aria-controls', panelId)
  setAttr(tab, 'tabindex', isActive ? '0' : '-1')
  // fallback only fires when the caller didn't already set tab.id (the renderer
  // always does). panelId is `dk-panel-<id>`; strip that prefix so the fallback lands
  // on the SAME `dk-tab-<id>` the renderer assigns, instead of `dk-tab-dk-panel-<id>`.
  if (!tab.id) {
    const id = panelId.startsWith('dk-panel-') ? panelId.slice('dk-panel-'.length) : panelId
    tab.id = `dk-tab-${id}`
  }
}

export function applyTabPanelA11y(panel: HTMLElement, tabId: string): void {
  setAttr(panel, 'role', 'tabpanel')
  setAttr(panel, 'aria-labelledby', tabId)
}

// a focusable role=separator SHOULD expose value semantics, or a screen
// reader just announces bare "separator" with no position. The renderer keeps
// aria-valuenow, the preceding pane's percentage of the two neighbours, up to date.
export function applySplitterA11y(
  splitter: HTMLElement,
  orientation: 'horizontal' | 'vertical',
  label: string,
): void {
  splitter.setAttribute('role', 'separator')
  // `orientation` is the direction in which it resizes; the line itself runs across that.
  splitter.setAttribute('aria-orientation', orientation === 'horizontal' ? 'vertical' : 'horizontal')
  splitter.setAttribute('tabindex', '0')
  splitter.setAttribute('aria-label', label)
  splitter.setAttribute('aria-valuemin', '0')
  splitter.setAttribute('aria-valuemax', '100')
}

export function setupTabKeyboardNav(
  tabsContainer: HTMLElement,
  onActivate: (tab: HTMLElement) => void,
  // Delete/Backspace on a focused tab closes it via the SAME path the
  // mouse close-button click uses (renderer's requestClose, which honors the
  // canClose veto) — never a raw removeNode dispatch from here.
  onClose?: (tab: HTMLElement) => void,
  // Ctrl+Arrow on a focused tab MOVES it to the adjacent stack (relocation
  // was pointer-only before this). Gated on e.ctrlKey so plain Arrow keeps navigating
  // tabs exactly as before. direction reuses the same next/prev the plain arrow keys
  // already resolve (Right/Down = next, Left/Up = prev) — a Ctrl-held arrow always
  // agrees with what the unmodified key would have navigated to.
  onMove?: (tab: HTMLElement, direction: 'next' | 'prev') => void,
  // Ctrl+Shift+Arrow moves the tab among its own.
  onReorder?: (tab: HTMLElement, direction: 'next' | 'prev') => void,
): void {
  tabsContainer.addEventListener('keydown', (e: KeyboardEvent) => {
    // Not those of a folded tab group.
    const tabs = Array.from(tabsContainer.querySelectorAll('[role="tab"]:not([hidden])')) as HTMLElement[]
    // The tab itself, not its close button. Inside a shadow root document.activeElement would
    // be the host.
    const current = tabs.indexOf(e.target as HTMLElement)
    if (current < 0) return
    // Shortcuts of the browser or the system, for example Alt+Left for "back".
    if (e.altKey || e.metaKey) return

    if (e.key === 'Delete' || e.key === 'Backspace') {
      // Only a tab that actually renders a close control is closable (renderer only
      // appends .dk-tab__close when closable !== false) — the same gate the click
      // delegation on that button relies on.
      if (onClose && tabs[current].querySelector('.dk-tab__close')) {
        e.preventDefault()
        // The focus moves on to the next tab, so a held key would close one after the other.
        if (!e.repeat) onClose(tabs[current])
      }
      return
    }

    const [left, right] = isRtl(tabsContainer) ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight']
    const isNext = e.key === right || e.key === 'ArrowDown'
    const isPrev = e.key === left || e.key === 'ArrowUp'

    if (e.ctrlKey && (isNext || isPrev)) {
      const move = e.shiftKey ? onReorder : onMove
      if (move) {
        e.preventDefault()
        move(tabs[current], isNext ? 'next' : 'prev')
      }
      return
    }

    let next: number
    if (isNext) next = (current + 1) % tabs.length
    else if (isPrev) next = (current - 1 + tabs.length) % tabs.length
    // Home/End jump to the first/last tab, same focus+onActivate flow
    // as Arrow navigation below (just a different target index).
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = tabs.length - 1
    else if (e.key === 'Enter' || e.key === ' ') { onActivate(tabs[current]); e.preventDefault(); return }
    else return

    e.preventDefault()
    tabs[next].focus()
    onActivate(tabs[next])
  })
}

/** `onResize` gets a share of the row or column, or -Infinity / Infinity for Home / End. */
export function setupSplitterKeyboardNav(
  splitter: HTMLElement,
  onResize: (share: number) => void,
): void {
  splitter.addEventListener('keydown', (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.01
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') onResize(step)
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') onResize(-step)
    else if (e.key === 'Home') onResize(-Infinity)
    else if (e.key === 'End') onResize(Infinity)
    else return
    e.preventDefault()
  })
}
