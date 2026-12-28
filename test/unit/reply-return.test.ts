import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps 11-27 #8 (review 15:2x — Telegram's form): after a reply's quote took the history to its original, ↓ goes back
// to the reply it came from, and again for each jump before it; ⌘/Ctrl+↓ (or no way back left) goes to the newest. As
// tdesktop's CornerButtons: doneJumpFrom skips the target and pushes the origin (history_view_corner_buttons.cpp:719-735,
// skipReplyReturn :377-385, pushReplyReturn :399-401), downClick goes to the return's position (:300-305), the return
// is dropped once the history shows it above its middle or is at its end (history_widget.cpp:5431-5459), and ↓ stays
// while one is left (:9105).

type Returns = { push(origin: string, target?: string): void; current(): string | null; pop(): void; clear(): void
  passed(top: (id: string) => number | null, scrollTop: number, height: number, atEnd: boolean): boolean }
async function returns(): Promise<Returns> {
  const module = await import('../../src/renderer/src/history/reply-returns' as string).catch(() => null) as { ReplyReturns?: new () => Returns } | null
  assert.ok(module?.ReplyReturns, 'reply-returns.ts ReplyReturns')
  return new module!.ReplyReturns!()
}

test('each jump from a quote is a way back; the newest first', async () => {
  const r = await returns()
  assert.equal(r.current(), null)
  r.push('reply-3', 'm1'); r.push('reply-7', 'm4')
  assert.equal(r.current(), 'reply-7')
  r.pop(); assert.equal(r.current(), 'reply-3')
  r.pop(); assert.equal(r.current(), null)
  r.pop(); assert.equal(r.current(), null, 'nothing left to drop')
})

test('a jump to the way back itself is no longer one (skipReplyReturn); the chat changing leaves none', async () => {
  const r = await returns()
  r.push('a', 'x'); r.push('b', 'a')
  assert.equal(r.current(), 'b'); r.pop()
  assert.equal(r.current(), null, 'b\'s quote led to a: a was skipped')
  r.push('c', 'y'); r.clear(); assert.equal(r.current(), null)
})

test('the way back goes once the history shows it above its middle, or is at its end; not while it is below or not drawn', async () => {
  const r = await returns()
  r.push('a', 'x'); r.push('b', 'y')
  const tops: Record<string, number> = { a: 900, b: 700 }
  const top = (id: string) => tops[id] ?? null
  assert.equal(r.passed(top, 0, 1000, false), false, 'b at 700 is below the middle (500)')
  assert.equal(r.current(), 'b')
  assert.equal(r.passed(top, 300, 1000, false), true, 'scrolled to 300: b (700) is above 800, a (900) is not')
  assert.equal(r.current(), 'a')
  assert.equal(r.passed(() => null, 0, 1000, false), false, 'not drawn: kept')
  assert.equal(r.passed(() => null, 0, 1000, true), false, 'at the end but not drawn: kept')
  assert.equal(r.passed(top, 0, 1000, true), true, 'drawn and the history at its end')
  assert.equal(r.current(), null)
})

test('the wiring: the quote\'s jump pushes its reply, ↓ goes back, ⌘/Ctrl+↓ to the newest, ↓ shown while a way back is left', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /void window\.morse\.jumpReply\(accountUid, chatId, message\.id, message\.version\)\.then\(\(\) => \{ replyReturns\.current\.push\(message\.id, message\.replyToId\); setReturnId\(replyReturns\.current\.current\(\)\) \}/)
  assert.match(widget, /if \(replyReturns\.current\.passed\(/)
  assert.match(widget, /\{historyReady && \(away \|\| history\.newerAvailable \|\| returnId !== null\) && <button className="history-down" aria-label=\{withUnread\(returnId !== null \? tr\('답장으로 돌아가기'\) : tr\('최근 메시지로 이동'\), dialog\?\.unreadCount \?\? 0\)\} onClick=\{event => \{ if \(returnId !== null && !event\.metaKey && !event\.ctrlKey\) goBack\(returnId\); else void jumpLatest\(\) \}\}>/)
  assert.match(widget, /useEffect\(\(\) => \{ replyReturns\.current\.clear\(\); setReturnId\(null\) \}, \[accountUid, chatId\]\)/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json']) assert.ok((JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)['답장으로 돌아가기'], file)
})
