// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useSyncExternalStore } from 'react'
import { dialogById, useDesktop } from './store'
import { useUi } from './ui'
import { channelContentProtected, channelFeedProtected, copyRefused } from '../../../shared/copy-protection'

// iOS ChannelSecureScreen (Channel.requiresContentProtection: every channel that is not public) and
// ChannelDiscussionProtection, applied the way tdesktop's Core::ScreenshotProtection does: while such a
// channel, its comments or its discussion group is on screen, the whole window is left out of screenshots
// and screen recordings. A channel not yet known to be public counts as protected, as a failed read does on iOS.
// #574: so does the channels tab while its feed shows a post of such a channel, and such a channel's story opened over any screen
// (useProtectedLayer).
let layers = 0
const listeners = new Set<() => void>()
const layersChanged = (by: 1 | -1): void => { layers += by; for (const listener of [...listeners]) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useProtectedLayer(on: boolean): void {
  useEffect(() => { if (!on) return; layersChanged(1); return () => layersChanged(-1) }, [on])
}
export function useContentProtection(): void {
  const layered = useSyncExternalStore(subscribe, () => layers > 0)
  const section = useUi(state => state.section), explore = useUi(state => state.channelExplore)
  const chatId = useUi(state => state.chatId)
  const channelId = useUi(state => state.channelId)
  const shown = useDesktop(snapshot => {
    if (!snapshot || snapshot.appLock?.locked) return false
    if (chatId) return dialogById(snapshot, chatId)?.contentProtected === true
    if (channelId && channelContentProtected(snapshot.channels?.items.find(channel => channel.id === channelId)?.type)) return true
    return section === 'channels' && !explore && channelFeedProtected(snapshot.channelHome, snapshot.channels?.items)
  })
  const enabled = shown || layered
  useEffect(() => { void window.morse.setContentProtection(enabled).catch(() => {}) }, [enabled])
  // Backlog #80: what such a surface shows is not copied or dragged out either (shared/copy-protection.ts) — the Edit menu's and
  // the context menu's «복사» and Cmd/Ctrl+C all come here as the page's copy event.
  useEffect(() => {
    const refuse = (event: Event): void => { if (copyRefused(document, event.target)) event.preventDefault() }
    document.addEventListener('copy', refuse, true)
    document.addEventListener('dragstart', refuse, true)
    return () => { document.removeEventListener('copy', refuse, true); document.removeEventListener('dragstart', refuse, true) }
  }, [])
}
