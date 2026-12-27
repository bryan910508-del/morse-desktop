import type { LinkState } from './model'

// P2 gaps-20 #14 — tdesktop Window::ConnectionState (window/window_connecting_widget.cpp:30-31 · :340-350): a state other than
// connected shows once it has lasted a second (kConnectingStateDelay), and never within the app's first three seconds
// (kIgnoreStartConnectingFor). Times are the app's own clock (ms since it started); `since` is when it stopped being connected.
const stateDelay = 1000, startGrace = 3000
export function linkShownAt(since: number): number { return Math.max(since + stateDelay, startGrace) }
// P2 gaps-20 #12 (tdesktop lng_reconnecting «Reconnect in {count} s...»): the whole seconds left before the list listens again.
export function retrySeconds(retryAt: number, now: number): number { return Math.max(1, Math.ceil((retryAt - now) / 1000)) }
export function shownLink(link: LinkState, since: number | null, now: number): LinkState {
  if (link === 'ready' || since === null) return 'ready'
  return now >= linkShownAt(since) ? link : 'ready'
}
