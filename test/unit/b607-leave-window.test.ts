import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountRegistry } from '../../src/main/accounts/registry'
import { EntryWait, type WaitingHistory } from '../../src/main/accounts/entry-wait'
import type { HistorySnapshot, MessagePosition } from '../../src/shared/model'

// B607 (reports/desktop/2026-11-12-1217-self-review.md #2, review 20:3x): switching accounts left the leaving account's
// open chat open — the window's close-history came after the switch and was refused for an account no longer active —
// so its listen went on unseen, and a notice's message waiting for the network (EntryWait) could move that chat, which
// then opened there on coming back. The leaving account now closes its open chat (leaveWindow).
test('switching accounts has the leaving account leave the window; the one that comes does not', () => {
  const registry = new AccountRegistry(() => ({}) as never)
  const calls: string[] = []
  const fake = (uid: string) => ({ leaveWindow: () => calls.push(`leave ${uid}`), enterWindow: () => calls.push(`enter ${uid}`), forgetKeptHistories: () => calls.push(`forget ${uid}`) })
  const sessions = (registry as unknown as { sessions: Map<string, unknown> }).sessions
  sessions.set('a', fake('a')); sessions.set('b', fake('b'))
  ;(registry as unknown as { activeUid: string }).activeUid = 'a'
  registry.setActive('b')
  assert.deepEqual(calls, ['leave a', 'enter b'])
  registry.setActive('b')
  assert.deepEqual(calls, ['leave a', 'enter b'], 'the same account again leaves nothing')
})

test('leaving the window drops the waiting entry, closes the open chat and forgets what it kept', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /leaveWindow\(\): void \{\n\s+this\.entryWait\.drop\(\)\n\s+if \(this\.selected\) this\.clearHistory\(\)\n\s+this\.keptHistories\.clear\(\)\n(?:\s+\/\/[^\n]*\n)*\s+this\.forwardPreview\.close\(\)\n/)
  // #479: the notes list kept while its tab is away (space-notes.ts dismiss) closes here too — SR14 #3's spaceNotes.leaveWindow
  // pauses it — and the inquiry rooms kept go.
  assert.match(session, /this\.spaceNotes\.leaveWindow\(\)[\s\S]*?this\.channelInquiries\.forgetKept\(\)\n\s+\}/)
  assert.match(readFileSync('src/main/accounts/space-notes.ts', 'utf8'), /leaveWindow\(\): void \{ this\.pause\(\) \}/)
  // clearHistory is the close of a chat left in the ordinary way: selected goes to null.
  const clear = session.slice(session.indexOf('  private clearHistory('), session.indexOf('  private clearVisible('))
  assert.match(clear, /this\.selected = null/)
})

test('a waiting entry whose chat is no longer the one on screen is let go when the network comes', async () => {
  let release: () => void = () => {}
  let jumps = 0
  const history = { moves: 0, nextLive: () => new Promise<void>(done => { release = done }), idle: async () => {},
    messageTarget: async () => ({ seconds: 1, nanoseconds: 0, id: 't' }) as MessagePosition,
    jump: async () => { jumps++; return {} as HistorySnapshot } } as WaitingHistory
  let selected: WaitingHistory | null = history
  const waits = new EntryWait(() => selected)
  waits.arm(history, 't')
  selected = null // leaveWindow → clearHistory
  release(); await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(jumps, 0)
})
