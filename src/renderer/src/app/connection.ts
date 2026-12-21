import { useEffect, useState } from 'react'
import type { LinkState } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { useDesktop } from './store'

// Window::ConnectionState: Telegram shows «Connecting...» only once the state has lasted a moment
// (kConnectingStateDelay, 1 s), so a connection that comes straight back says nothing. Being connected is shown at once.
const delay = 1000
// #455: once shown in the list it stays this long, so a connection that drops and comes back does not flash; then it slides away.
const minShown = 1000
export const barSlide = 180
export function barHold(since: number, now: number): number { return Math.max(0, minShown - (now - since)) }

// B100: what is shown is the way updates arrive and the network (LinkState, main/accounts/link-state.ts), as Telegram's
// title says what its update connection does; the message server's socket alone is not shown — sends go without it.
export function useShownConnection(first?: LinkState): LinkState {
  const link = useDesktop(snapshot => snapshot?.link ?? 'ready')
  const [shown, setShown] = useState<LinkState>(first ?? link)
  useEffect(() => {
    if (link === 'ready') { setShown(link); return }
    const timer = setTimeout(() => setShown(link), delay)
    return () => clearTimeout(timer)
  }, [link])
  return shown
}

// Telegram: Waiting for network… / Connecting… / Updating… (iOS ChatListController.swift:7200-7213).
export function linkLabel(link: LinkState): string {
  return link === 'waiting-network' ? tr('네트워크 대기 중') : link === 'connecting' ? tr('연결 중…') : link === 'updating' ? tr('업데이트 중…') : ''
}
