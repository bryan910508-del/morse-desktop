import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as readBy from '../../src/shared/read-by'
import * as tools from '../../src/shared/account-tools'
import * as values from '../../src/main/network/firestore-values'
import { AccountSession } from '../../src/main/accounts/session'
import { serverDoes } from '../../src/shared/server-parts'

// Review 12-01 14:2x queue ③ (backlog #87, contracts/read-times.md, server 574db1c6 — 2-16, so the apps' 3월): «N명 읽음»
// says when each read it, as Telegram's «Seen by» does (TI MessageReadStats.swift:46-56, TA MessageSeenView.java:91,
// tdesktop api_who_reacted.cpp): the room's chats/{c}/readTimes listed once when the list opens; a member's time is the
// first read move covering the message (7 days kept). An account that hides its own read time (users/{me}.privacy.
// hideReadTime, set through syncPrivacySettings) sees no one's; the setting sits under the last seen choice (TA
// PrivacyControlActivity.java:2200).
const readTimeOf = (readBy as unknown as { readTimeOf?(moves: { at: { at: number; id: string }; readAt: number }[], target: { at: number; id: string }, now: number): number | null }).readTimeOf
const hideOf = (tools as unknown as { hideReadTimeOf?(stored: boolean | undefined): boolean }).hideReadTimeOf
const movesOf = (values as unknown as { readMovesOf?(doc: unknown): { at: { at: number; id: string }; readAt: number }[] }).readMovesOf
const day = 86400000

test('R-1 a member\'s time is the first move that covers the message, within the 7 days kept', () => {
  assert.equal(typeof readTimeOf, 'function', 'readTimeOf')
  const now = 1_800_000_000_000
  const moves = [{ at: { at: 100, id: 'a' }, readAt: now - 3000 }, { at: { at: 200, id: 'b' }, readAt: now - 1000 }]
  assert.equal(readTimeOf!(moves, { at: 100, id: 'a' }, now), now - 3000)
  assert.equal(readTimeOf!(moves, { at: 150, id: 'x' }, now), now - 1000)
  assert.equal(readTimeOf!(moves, { at: 300, id: 'c' }, now), null, 'not read by the record: time not known')
  assert.equal(readTimeOf!([{ at: { at: 200, id: 'b' }, readAt: now - 8 * day }], { at: 150, id: 'x' }, now), null, 'older than 7 days')
})

test('R-2 a readTimes document reads into moves; a broken move is left out', () => {
  assert.equal(typeof movesOf, 'function', 'readMovesOf')
  const ts = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1e6 } })
  const doc = { name: 'projects/p/databases/(default)/documents/chats/g/readTimes/u1', fields: { uid: { stringValue: 'u1' }, moves: { arrayValue: { values: [
    { mapValue: { fields: { at: ts(1_700_000_000_123), id: { stringValue: 'm1' }, readAt: ts(1_700_000_100_000) } } },
    { mapValue: { fields: { at: ts(1_700_000_000_500), readAt: ts(1_700_000_200_000) } } }] } } } }
  assert.deepEqual(movesOf!(doc), [{ at: { at: 1_700_000_000_123, id: 'm1' }, readAt: 1_700_000_100_000 }])
})

test('R-3 the setting is off unless stored true', () => {
  assert.equal(typeof hideOf, 'function', 'hideReadTimeOf')
  assert.equal(hideOf!(undefined), false); assert.equal(hideOf!(false), false); assert.equal(hideOf!(true), true)
})

function session(hidden: boolean) {
  const now = Date.now(), asked: string[] = []
  const position = { seconds: Math.floor((now - 60000) / 1000), nanoseconds: 0, id: 'm1' }
  const ts = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1e6 } })
  const owner = Object.assign(Object.create(AccountSession.prototype), {
    closed: false, locked: false, profile: { uid: 'me' }, credentials: { signal: new AbortController().signal },
    index: new Map([['g', { summary: { id: 'g', kind: 'group', participantUids: ['me', 'u1', 'u2'], withdrawnUids: [],
      readPositions: { u1: { at: now, id: 'z' }, u2: { at: now, id: 'z' } } }, participantNames: { u1: '가', u2: '나' } }]]),
    selected: { dialog: { summary: { id: 'g' } }, snapshot: { messages: [{ id: 'm1', senderId: 'me', serverConfirmed: true, position }] } },
    reader: {
      getDocument: async (path: string) => { asked.push(`get:${path.split('/documents/')[1]}`); return { name: path, fields: hidden ? { privacy: { mapValue: { fields: { hideReadTime: { booleanValue: true } } } } } : {} } },
      query: async (parent: string, query: { from: { collectionId: string }[] }) => { asked.push(`list:${parent.split('/documents/')[1]}/${query.from[0]!.collectionId}`)
        return [{ name: `${parent}/readTimes/u1`, fields: { moves: { arrayValue: { values: [{ mapValue: { fields: { at: ts(now - 30000), id: { stringValue: 'k' }, readAt: ts(now - 5000) } } }] } } } }] }
    }
  }) as { messageReaders(chatId: string, messageId: string): Promise<{ uid: string; name: string; readAt?: number | null }[]> }
  return { owner, asked, now }
}

test('R-4 main lists the room\'s read times once and gives each reader theirs; hidden, it asks for none', async t => {
  // Before 1-05 no server writes them: with the part off nothing is asked, and the list names the readers alone.
  const was = serverDoes.readTimes; serverDoes.readTimes = false; t.after(() => { serverDoes.readTimes = was })
  const before = session(false)
  assert.deepEqual((await before.owner.messageReaders('g', 'm1')).map(reader => 'readAt' in reader), [false, false]); assert.deepEqual(before.asked, [])
  serverDoes.readTimes = true
  const shown = session(false)
  const readers = await shown.owner.messageReaders('g', 'm1')
  assert.deepEqual(shown.asked, ['get:users/me', 'list:chats/g/readTimes'])
  assert.deepEqual(readers.map(reader => [reader.uid, reader.readAt === undefined ? 'absent' : reader.readAt === null ? null : 'time']), [['u1', 'time'], ['u2', null]])
  const hidden = session(true)
  const names = await hidden.owner.messageReaders('g', 'm1')
  assert.deepEqual(hidden.asked, ['get:users/me'])
  assert.deepEqual(names.map(reader => 'readAt' in reader), [false, false])
})

test('R-5 the list shows the time, the last seen box has the setting, both in en and ru', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /\{typeof reader\.readAt === 'number' && <small>\{tr\('\{0\}에 읽음', \[(?:dialogTime|savedFromTime)\(reader\.readAt\)\]\)\}<\/small>\}/)
  const boxes = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(boxes, /\{serverDoes\.readTimes && privacyKey === 'lastSeen' && <HideReadTime accountUid=\{accountUid\} \/>\}/)
  assert.match(boxes, /window\.morse\.setHideReadTime\(accountUid, next\)/)
  assert.match(readFileSync('src/main/api/account-tools.ts', 'utf8'), /this\.call\('syncPrivacySettings', \{ hideReadTime: value \}\)/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    for (const key of ['읽은 시각 숨기기', '{0}에 읽음', '읽은 시각 설정을 저장하지 못했습니다.']) assert.ok(words[key], `${lang}: ${key}`)
  }
})
