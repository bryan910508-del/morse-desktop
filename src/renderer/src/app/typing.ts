import { useEffect, useRef, useState } from 'react'
import { useDesktop } from './store'
import { usePowerSaving } from './power-saving'
import { typingLine } from '../../../shared/typing-line'

// The header's «입력 중...» for the open chat — in a group, who (typingLine) — gone when its 8 seconds run out or power
// saving turns it off.
export function useTyping(chatId: string, group: boolean): string {
  const hidden = usePowerSaving().effective('disableTypingIndicators')
  const until = useDesktop(snapshot => snapshot?.typing?.chatId === chatId && !hidden ? snapshot.typing.until : 0)
  const names = useDesktop(snapshot => snapshot?.typing?.chatId === chatId ? snapshot.typing.names : undefined)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (until <= Date.now()) return
    const timer = setTimeout(() => setNow(Date.now()), until - Date.now() + 20)
    return () => clearTimeout(timer)
  }, [until, now])
  return until > Math.max(now, Date.now()) ? typingLine(names, group) : ''
}

// The chat list row's typing line (Dialogs::Ui row send actions): «입력 중...» in a 1:1 chat, and who is typing in a
// group, until the last watcher's 8 seconds run out.
export function useListTyping(chatId: string, group: boolean): string {
  const hidden = usePowerSaving().effective('disableTypingIndicators')
  const entry = useDesktop(snapshot => hidden ? undefined : snapshot?.listTyping?.[chatId])
  const [now, setNow] = useState(() => Date.now())
  const until = entry?.until ?? 0
  useEffect(() => {
    if (until <= Date.now()) return
    const timer = setTimeout(() => setNow(Date.now()), until - Date.now() + 20)
    return () => clearTimeout(timer)
  }, [until, now])
  if (!entry || until <= Math.max(now, Date.now())) return ''
  return typingLine(entry.names, group)
}

// P2 gaps-13 ★1: how long a key keeps «typing» on — Telegram's typing action lasts about this long after the last change.
export const typingIdleMs = 6000
// The composer tells the main process whether its person is typing: the field has focus and text in it.
// Like iOS, a report follows a change of the text; the main process repeats "typing" at most every 5 seconds.
export function useTypingReport(accountUid: string, chatId: string, typing: boolean, text: string): void {
  const last = useRef(false)
  useEffect(() => {
    if (typing) { last.current = true; void window.morse.reportTyping(accountUid, chatId, true).catch(() => {}) }
    else if (last.current) { last.current = false; void window.morse.reportTyping(accountUid, chatId, false).catch(() => {}) }
  }, [accountUid, chatId, typing, text])
  useEffect(() => () => { if (last.current) { last.current = false; void window.morse.reportTyping(accountUid, chatId, false).catch(() => {}) } }, [accountUid, chatId])
}
