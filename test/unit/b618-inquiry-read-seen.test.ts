import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as inquiries from '../../src/main/accounts/channel-inquiries'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// B618 (reports/desktop/2026-11-13-b615-crosscheck.md F2, review 10:4x): an inquiry room read the other side's newest
// message whenever it was open in the focused window — on every snapshot and every focus change — whatever the room
// showed: read further up, a message that arrived was read at once and the other side saw it read. Now the room's window
// says, as a chat's visible-read does, which message from the other side is the lowest on screen and whether the room is
// at its end; the room is read to that message, and to the newest only at its end. tdesktop reads only what is shown
// (HistoryInner paint → readTill the lowest visible; at the bottom, till the last).
const me = 'me', peer = 'peer', inquiryId = 'inq1'
const doc = (id: string, at: number, sender = peer): FirestoreDocument => ({
  name: `${documents}/channelInquiries/${inquiryId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { senderId: { stringValue: sender }, createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, text: { stringValue: id }, type: { stringValue: 'text' } }
} as unknown as FirestoreDocument)
const rows = [doc('a1', 1), doc('a2', 2), doc('mine', 3, me), doc('a3', 4), doc('a4', 5)]
type View = { seenId: string | null; atBottom: boolean }
const target = (inquiries as unknown as { inquiryReadTarget?: (rows: Iterable<FirestoreDocument>, uid: string, view: View | null, marked: { at: number; id: string } | null) => { at: number; id: string } | null }).inquiryReadTarget
// Self-review 18 F2: what is read here is a place (createdAt, id) — the one this rule gives for the row on screen.
const place = (id: string) => target!(rows, me, { seenId: id, atBottom: false }, null)

// Review 18:1x (가): this side's own messages are read to as well (Telegram Android's thread · monoforum read, ChatActivity
// :16184-16186), so `mine` seen on screen is a target now and the newest at the end is whoever's.
test('the room is read to the lowest message on screen, and to the newest only at its end', () => {
  assert.equal(typeof target, 'function', 'one rule picks what the room reads')
  assert.equal(target!(rows, me, null, null), null, 'nothing before the window says what it shows')
  assert.equal(target!(rows, me, { seenId: 'a2', atBottom: false }, null)?.id, 'a2', 'read further up: what is on screen, not a3 · a4')
  assert.equal(target!(rows, me, { seenId: 'a2', atBottom: true }, null)?.id, 'a4', 'at its end: the newest')
  assert.equal(target!(rows, me, { seenId: 'a2', atBottom: false }, place('a3')), null, 'never back below what is read')
  assert.equal(target!(rows, me, { seenId: 'a4', atBottom: true }, place('a4')), null, 'once')
  assert.equal(target!(rows, me, { seenId: 'mine', atBottom: false }, null)?.id, 'mine', 'this side\'s own on screen too (가)')
  assert.equal(target!(rows, me, { seenId: 'gone', atBottom: false }, null), null, 'only a message the room has')
})

test('the room reads by that rule on every snapshot and focus, with the view its window last gave', () => {
  const source = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  const mark = source.slice(source.indexOf('  private markRead(state: ThreadState): void {'), source.indexOf('  private markRead(state: ThreadState): void {') + 900)
  assert.match(mark, /inquiryReadTarget\(state\.rows\.values\(\), this\.uid, this\.ownView\(state, view\), state\.marked, state\.value\?\.readTill \?\? null\)/)
  assert.doesNotMatch(mark, /newestFromOther\(state\.rows/, 'not the newest whatever is shown')
  assert.match(source, /  readView\(request: InquiryThreadRequest, view: InquiryReadView\): void \{/)
  const main = readFileSync('src/main/index.ts', 'utf8'), preload = readFileSync('src/preload/index.ts', 'utf8')
  assert.match(main, /handle\('inquiry-read-view', \(uid, raw, view\) => \{ openInquiries\(uid\)\?\.readView\(inquiryThreadRequest\(raw\), inquiryReadView\(view\)\) \}\)/)
  assert.match(preload, /inquiryReadView: \(uid, request, view\) => ipcRenderer\.invoke\('morse:inquiry-read-view', uid, request, view\)/)
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /window\.morse\.inquiryReadView\(accountUid, \{ requestId, inquiryId \}, /)
})
