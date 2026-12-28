import { useEffect, useState } from 'react'
import type { LinkState } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { desktop, useDesktop } from './store'
import { linkShownAt, shownLink } from '../../../shared/link-shown'

// Window::ConnectionState: Telegram shows «Connecting...» only once the state has lasted a moment (kConnectingStateDelay, 1 s), and
// not in the app's first three seconds (kIgnoreStartConnectingFor) — P2 gaps-20 #14, shared/link-shown.ts. Connected shows at once.
// When the app stopped being connected is one for the whole window, so a part drawn later shows the state at once.
let notReadySince: number | null = null
desktop.subscribe(() => {
  const link = desktop.value?.link ?? 'ready'
  if (link === 'ready') notReadySince = null
  else notReadySince ??= performance.now()
})
// #455: once shown in the list it stays this long, so a connection that drops and comes back does not flash; then it slides away.
const minShown = 1000
export const barSlide = 180
export function barHold(since: number, now: number): number { return Math.max(0, minShown - (now - since)) }

// B100: what is shown is the way updates arrive and the network (LinkState, main/accounts/link-state.ts), as Telegram's
// title says what its update connection does; the message server's socket alone is not shown — sends go without it.
export function useShownConnection(): LinkState {
  const link = useDesktop(snapshot => snapshot?.link ?? 'ready')
  if (link !== 'ready') notReadySince ??= performance.now()
  const [turn, redraw] = useState(0)
  const shown = shownLink(link, notReadySince, performance.now())
  useEffect(() => {
    const since = notReadySince
    if (shown === link || since === null) return
    // A timer may ring a part of a millisecond early: looked at again then (turn), or the state would never be said.
    const timer = setTimeout(() => redraw(value => value + 1), Math.max(1, Math.ceil(linkShownAt(since) - performance.now())))
    return () => clearTimeout(timer)
  }, [link, shown, turn])
  return shown
}

// Telegram: Waiting for network… / Connecting… / Updating… (iOS ChatListController.swift:7200-7213).
export function linkLabel(link: LinkState): string {
  return link === 'waiting-network' ? tr('네트워크 대기 중') : link === 'connecting' ? tr('연결 중…') : link === 'updating' ? tr('업데이트 중…') : ''
}
