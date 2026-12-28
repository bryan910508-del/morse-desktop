// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { ChatMessage, HistorySnapshot } from '../../../shared/model'
import { compareReadCursor, readCursor, type ReadCursor } from '../../../shared/read-receipts'
import { tr } from '../../../shared/i18n'
import { reactionPlaceShown } from '../../../shared/reaction-seen'
import { onReadingResumed, windowReading } from '../app/reading-window'
import { atEnd } from './keep-bottom'

// B617 (reports/desktop/2026-11-13-b615-crosscheck.md F1, contract B610 «덧 6»): when the open room may read. Besides the
// history being there and nothing over it, the tail an unread entry draws after waiting 15 s for the network (#5-D) is not
// read while it stands in for that wait: a read position is a cursor, and reading the tail would read every unread message
// above it that was never shown. tdesktop draws nothing until the page around is there (firstLoadMessages,
// history_widget.cpp:4988-5038). The late move under the divider or the person's own move lets it go.
export interface VisibleReadGate { historyReady: boolean; connection: string; layers: number; selecting: boolean; secret: boolean; unreadTailHeld: boolean }
export function visibleReadEnabled(gate: VisibleReadGate): boolean {
  return gate.historyReady && gate.connection === 'ready' && gate.layers === 0 && !gate.selecting && !gate.secret && !gate.unreadTailHeld
}

interface Display { accountUid: string; chatId: string; history: HistorySnapshot; enabled: boolean; serverUnread: number; hiddenUnread?: boolean; reaction?: string }

// A message is read only when its bubble bottom is actually visible in the
// focused window. The newest such message is sent once; main merges cursors.
// B104 (a): a chat shown at its bottom while the server still counts it unread is read once to its newest message,
// whoever sent it (main picks it: session.ts markBottomRead) — a count the server holds is a fact about the chat, not
// about a bubble, as tdesktop reads a history at its bottom till the last message (data_histories.cpp:175-203).
export function useVisibleRead(scroll: RefObject<HTMLDivElement | null>, display: Display): string {
  const committed = useRef(display)
  const schedule = useRef<(() => void) | null>(null)
  const [error, setError] = useState('')
  useLayoutEffect(() => { committed.current = display; schedule.current?.() })
  useEffect(() => {
    const element = scroll.current
    if (!element) return
    let disposed = false, busy = false, failed = false, frame = 0, second = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let accepted: ReadCursor | null = null, bottomAsked = '', reactionAsked = ''
    const cancel = (): void => { clearTimeout(timer); cancelAnimationFrame(frame); cancelAnimationFrame(second) }
    const allowed = (): boolean => !disposed && !failed && committed.current.enabled && committed.current.history.status === 'ready' && windowReading()
    const observe = (): void => {
      if (!allowed() || busy) return
      const view = committed.current, viewport = element.getBoundingClientRect()
      const top = Math.max(0, viewport.top), bottom = Math.min(window.innerHeight, viewport.bottom)
      if (element.clientHeight <= 0 || bottom <= top) return
      const byId = new Map<string, ChatMessage>(view.history.messages.map(message => [message.id, message]))
      seeReaction(view, viewport, top, bottom)
      let candidate: ChatMessage | undefined
      for (const row of element.querySelectorAll<HTMLElement>('[data-message-id]')) {
        const message = byId.get(row.dataset.messageId ?? '')
        if (!message || !message.readEligible || message.senderId === view.accountUid) continue
        const bubble = row.querySelector<HTMLElement>('.bubble')
        if (!bubble) continue
        const bounds = bubble.getBoundingClientRect()
        if (bounds.height <= 0 || bounds.bottom > bottom || bounds.bottom <= top + 1) continue
        const left = Math.max(viewport.left, bounds.left, 0), right = Math.min(viewport.right, bounds.right, window.innerWidth)
        if (right <= left) continue
        const hit = document.elementFromPoint((left + right) / 2, bounds.bottom - 2)
        if (!hit || !bubble.contains(hit)) continue
        if (!candidate || compareReadCursor(readCursor(message.position), readCursor(candidate.position)) > 0) candidate = message
      }
      if (!candidate || (accepted && compareReadCursor(readCursor(candidate.position), accepted) <= 0)) { readBottom(view); return }
      const target = readCursor(candidate.position)
      busy = true
      void window.morse.markVisibleRead(view.accountUid, view.chatId, view.history.revision, candidate.id).then(saved => {
        if (saved && !disposed && (!accepted || compareReadCursor(target, accepted) > 0)) accepted = target
      }).catch(() => { if (!disposed) { failed = true; setError(tr('읽음 위치를 저장하지 못했습니다. 앱을 다시 열어 주세요.')) } })
        .finally(() => { busy = false; if (!disposed && !failed) queue(800) })
    }
    // The chat's unseen reaction is seen once its message's reactions are on screen in the focused window (tdesktop
    // HistoryInner::paintEvent: an item with an unread reaction is read when its reaction's place is inside the visible
    // area, history_inner_widget.cpp:1518-1528, while the window is marking as read). Asked once per message here; main
    // checks it is still the room's unseen reaction.
    const seeReaction = (view: Display, viewport: DOMRect, top: number, bottom: number): void => {
      const id = view.reaction
      if (!id || reactionAsked === id) return
      const row = [...element.querySelectorAll<HTMLElement>('[data-message-id]')].find(item => item.dataset.messageId === id)
      const place = row?.querySelector<HTMLElement>('.bubble-reactions') ?? row?.querySelector<HTMLElement>('.bubble')
      if (!place) return
      const bounds = place.getBoundingClientRect()
      const visible = { top, bottom, left: Math.max(viewport.left, 0), right: Math.min(viewport.right, window.innerWidth) }
      if (!reactionPlaceShown(bounds, visible, (x, y) => { const hit = document.elementFromPoint(x, y); return Boolean(hit && row!.contains(hit)) })) return
      reactionAsked = id
      void window.morse.markReactionVisible(view.accountUid, view.chatId, id).then(seen => { if (!seen && !disposed && reactionAsked === id) reactionAsked = '' }).catch(() => { if (reactionAsked === id) reactionAsked = '' })
    }
    // Once per newest message and history revision: a new message or a new page may ask again, nothing else does.
    const readBottom = (view: Display): void => {
      const newest = view.history.messages.at(-1)?.id, key = `${newest}:${view.history.revision}`
      // With a topic chosen, what is new in the others is not shown here, and is left unread: only what is shown is read (Android MessagingController
      // markVisible reads to a message on screen, never past it).
      if (view.hiddenUnread || view.serverUnread <= 0 || view.history.newerAvailable || !newest || bottomAsked === key) return
      // Review 19:5x (O2): at the end only — tdesktop reads a new message at the bottom only when nothing is left below
      // (history_widget.cpp:4659-4671, keep-bottom.ts atEnd); further up, what is shown is read (markVisibleRead).
      if (!atEnd(element.scrollHeight - element.scrollTop - element.clientHeight)) return
      bottomAsked = key; busy = true
      void window.morse.markBottomRead(view.accountUid, view.chatId, view.history.revision)
        .catch(() => { if (!disposed) { failed = true; setError(tr('읽음 위치를 저장하지 못했습니다. 앱을 다시 열어 주세요.')) } })
        .finally(() => { busy = false; if (!disposed && !failed) queue(800) })
    }
    const queue = (delay = 180): void => {
      cancel()
      if (!allowed()) return
      timer = setTimeout(() => { frame = requestAnimationFrame(() => { second = requestAnimationFrame(observe) }) }, delay)
    }
    const changed = (): void => queue()
    schedule.current = changed
    const resize = new ResizeObserver(changed)
    resize.observe(element)
    element.addEventListener('scroll', changed, { passive: true })
    window.addEventListener('focus', changed); window.addEventListener('blur', cancel)
    window.addEventListener('resize', changed); document.addEventListener('visibilitychange', changed)
    // Review 11:1x ①: nothing is read while the person is away; back, what the window shows is read. Self-review 11 F2: a
    // read at the bottom refused as the person went away (main's gate closes before the window hears it) is asked once more.
    const stopResumed = onReadingResumed(() => { bottomAsked = ''; changed() })
    queue()
    return () => {
      disposed = true; cancel(); schedule.current = null; resize.disconnect(); stopResumed()
      element.removeEventListener('scroll', changed)
      window.removeEventListener('focus', changed); window.removeEventListener('blur', cancel)
      window.removeEventListener('resize', changed); document.removeEventListener('visibilitychange', changed)
    }
  }, [scroll, display.accountUid, display.chatId])
  return error
}
