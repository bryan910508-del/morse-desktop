import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Self-review 6 (reports/desktop/2026-11-14-self-review-6.md, review 23:4x).
// F1: S4 dropped a view whenever the window was not one to read in — a native menu over it too. Under a menu the window
// stays focused (Phase1 17:09:48), so a view it sent then (a seen message deleted or expired under the menu, or Windows
// activating the window as the menu opens) was lost and nothing gave it again when the menu closed. Only a window really
// left drops it now.
// F5: the room decided where it opens on its first page with messages, so a room that opened empty took the first message
// that came while it was open as its entry and drew «읽지 않은 메시지» above it for the rest of the open. It decides on its
// first ready page now, an empty one opening at its end.
const inquiryId = 'inq1'
const doc = (id: string, at: number): FirestoreDocument => ({
  name: `${documents}/channelInquiries/${inquiryId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { senderId: { stringValue: 'peer' }, createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, text: { stringValue: id }, type: { stringValue: 'text' } }
} as unknown as FirestoreDocument)
type Thread = { request: { requestId: string; inquiryId: string }; rows: Map<string, FirestoreDocument>; view: { seenId: string | null; atBottom: boolean } | null; marked: { at: number; id: string } | null; sending: { at: number; id: string } | null }

test('F1: a view sent while a menu is over the window is kept, and read with once the menu closes', () => {
  let menu = true
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
  const inquiries = new ChannelInquiries('me', credentials as never, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => !menu, () => {}, async () => {}, async () => {},
    undefined, undefined, () => false)
  const thread: Thread = { request: { requestId: 'r1', inquiryId }, rows: new Map([doc('a1', 1), doc('a2', 2)].map(row => [row.name, row])), view: null, marked: { at: 1_750_000_001_000, id: 'a1' }, sending: null }
  ;(inquiries as unknown as { thread: Thread }).thread = thread
  inquiries.readView(thread.request, { seenId: 'a2', atBottom: false })
  assert.deepEqual(thread.view, { seenId: 'a2', atBottom: false }, 'kept')
  assert.equal(thread.sending !== null, false, 'not read under the menu')
  menu = false; inquiries.activity()
  assert.equal(thread.sending !== null, true, 'read once it closes')
})

test('F5: the room decides where it opens on its first ready page, an empty one too', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(entry\.current === null && shownReady && thread\) entry\.current = \{ id: !thread\.entryEnd && thread\.unread > 0 && items\.length \? inquiryFirstUnread\(items, thread\.readTill, thread\.unread, !thread\.newerAvailable\) : null, placed: false \}/)
  const main = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(main, /    if \(this\.windowAway\(\)\) return\n    state\.view = view; this\.markRead\(state\)/)
})
