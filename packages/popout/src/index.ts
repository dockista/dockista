// Popout is two halves: the parent window sets it up, the child window announces
// itself. Everything else — the message transport, the handshake, the
// URL parameters the two sides agree on — is implementation detail.
export { createPopout } from './connect'
export type { Popout, PopoutOptions } from './connect'
export type { PopoutError, PopoutWindow, SavedLayout } from './popout-manager'
export type { WindowBounds, WindowTarget } from './channel'
export { windowItems } from './window-items'
export type { WindowItemsText } from './window-items'
export { initPopoutChild } from './child-window'
export type { PopoutChild, PopoutChildOptions } from './child-window'
