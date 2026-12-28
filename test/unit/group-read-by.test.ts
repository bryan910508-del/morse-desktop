import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { messageReaders, readByMaxMembers, readByShown, readByWindowMs } from '../../src/shared/read-by'

// gaps-4 #14 (review 11-28 14:3x 1): a group message's menu does not say who has read it, where tdesktop's does («Seen by
// N», AddWhoReactedAction history_view_context_menu.cpp:1942) under WhoReadExists (api_who_reacted.cpp:728-783): one's own
// message, in a group, sent within chat_read_mark_expire_period 7 days (:770), the group at most chat_read_mark_size_threshold
// 50 members (:776; 100 here since #932, contracts/933 §5), and someone has read it. Morse keeps each member's read position on the room (lastReadAt.{uid} ·
// lastReadMessageId.{uid}, written only by the server) — this account already listens to it, so nothing new is read. There
// is no read time per member, so only the names show (tdesktop shows the time too). Oneself and withdrawn members are left
// out; a channel's discussion room names its owner as the room does (participantInfo's covered name).

const at = (ms: number, id: string) => ({ at: ms, id })

test('shown for one’s own message in a group of up to 100, within 7 days', () => {
  assert.equal(readByWindowMs, 7 * 86400 * 1000)
  assert.equal(readByMaxMembers, 100)
  const now = 1_800_000_000_000
  assert.equal(readByShown({ kind: 'group', participants: 100 }, true, now - 1000, now), true)
  assert.equal(readByShown({ kind: 'group', participants: 101 }, true, now - 1000, now), false)
  assert.equal(readByShown({ kind: 'group', participants: 5 }, false, now - 1000, now), false)
  assert.equal(readByShown({ kind: 'group', participants: 5 }, true, now - readByWindowMs, now), false)
  assert.equal(readByShown({ kind: 'direct', participants: 2 }, true, now - 1000, now), false)
})

test('who has read it: the members whose read position covers it, not oneself, not a withdrawn member', () => {
  const target = at(1000, 'm5')
  const positions = { me: at(5000, 'x'), a: at(1000, 'm5'), b: at(999, 'm4'), c: at(2000, 'm9'), gone: at(3000, 'm9') }
  assert.deepEqual(messageReaders(positions, ['me', 'a', 'b', 'c', 'gone', 'd'], 'me', ['gone'], target), ['a', 'c'])
  assert.deepEqual(messageReaders({}, ['me', 'a'], 'me', [], target), [])
})

test('the menu counts them from the room it holds; the box asks main for their names, which reads nothing new', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /const readers = owner && !message\.system && readByShown\(\{ kind: owner\.kind, participants: owner\.participantUids\.length \}, own && message\.serverConfirmed, positionMilliseconds\(message\.position\), Date\.now\(\)\)/)
  assert.match(history, /readers\.length \? \{ label: tr\('\{0\}명 읽음', \[readers\.length\]\)/)
  // Review 11-28 15:2x ②: Morse's «읽음» is the filled circle tick (ReadMark, message.tsx:446 — the bubble's :560), not ✓✓.
  assert.match(history, /tr\('\{0\}명 읽음', \[readers\.length\]\), icon: <ReadMark size=\{18\} \/>/)
  assert.match(readFileSync('src/renderer/src/history/message.tsx', 'utf8'), /export function ReadMark\(\{ size = 15 \}: \{ size\?: number \} = \{\}\) \{/)
  // #1162 (the user, 12-28): the tick is cut out of the circle: one path in one colour, nothing white drawn over it.
  const mark = /export function ReadMark[\s\S]*?\n\}/.exec(readFileSync('src/renderer/src/history/message.tsx', 'utf8'))![0]
  assert.match(mark, /<path fill="currentColor" fillRule="evenodd"/); assert.doesNotMatch(mark, /#fff|stroke|<circle/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  // #87 (12-01): the names still come from the room; only the read times are read, once, in readTimes (b0301-read-times).
  assert.match(session, /async messageReaders\(chatId: string, messageId: string\): Promise<\{ uid: string; name: string; readAt\?: number \| null \}\[\]> \{/)
  const body = session.slice(session.indexOf('async messageReaders(chatId: string'), session.indexOf('  private async readTimes('))
  assert.doesNotMatch(body, /this\.reader|getDocument|query\(/)
  assert.match(body, /await this\.readTimes\(chatId, target\)/)
  const values = readFileSync('src/main/network/firestore-values.ts', 'utf8')
  assert.match(values, /withdrawnUids/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string | Record<string, string>>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string | Record<string, string>>
  for (const text of ['{0}명 읽음', '읽은 사람']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
