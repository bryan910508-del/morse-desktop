import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Self-review 4 S3 · S4 (review 16:1x ②; Phase1 4f8b821 at 17:09:48, reports/desktop/2026-11-14-self-review-5.md §7): a
// native popup menu does not blur the window on macOS — isFocused true and no 'blur' through popup and close, the page's
// document.hasFocus() true throughout. But main's read gate counts an open menu (canReadWindow !contextMenus.open), so the
// inquiry room's view was cleared as the menu opened and the window, never blurred, never gave it again: a message that came
// meanwhile stayed unread until the next scroll or change.
// S3: the view now goes only when the window is really away (blurred, hidden, minimized, screen locked, another account).
// S4: a view that arrives while the window is not one to read in — one sent just before a blur and handled after it — is
// dropped instead of kept and read on the next focus.
const inquiryId = 'inq1'
const doc = (id: string, at: number): FirestoreDocument => ({
  name: `${documents}/channelInquiries/${inquiryId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { senderId: { stringValue: 'peer' }, createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, text: { stringValue: id }, type: { stringValue: 'text' } }
} as unknown as FirestoreDocument)
type Thread = { request: { requestId: string; inquiryId: string }; rows: Map<string, FirestoreDocument>; view: { seenId: string | null; atBottom: boolean } | null; marked: { at: number; id: string } | null; sending: { at: number; id: string } | null }
const room = (foreground: () => boolean, away: () => boolean) => {
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
  const inquiries = new ChannelInquiries('me', credentials as never, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), foreground, () => {}, async () => {}, async () => {},
    undefined, undefined, away)
  const rows = new Map([doc('a1', 1), doc('a2', 2)].map(row => [row.name, row]))
  const thread: Thread = { request: { requestId: 'r1', inquiryId }, rows, view: { seenId: 'a1', atBottom: true }, marked: { at: 1_750_000_001_000, id: 'a1' }, sending: null }
  ;(inquiries as unknown as { thread: Thread }).thread = thread
  return { inquiries, thread }
}

test('S3: a menu over the focused window keeps the room\'s view; it is read with it once the menu closes', () => {
  let menu = false
  const { inquiries, thread } = room(() => !menu, () => false)
  menu = true; inquiries.activity()
  assert.deepEqual(thread.view, { seenId: 'a1', atBottom: true }, 'the window was not left: its view stays')
  assert.equal(thread.sending !== null, false, 'nothing is read while the menu is open')
  menu = false; inquiries.activity()
  assert.equal(thread.sending !== null, true, 'the menu closed: the room at its end reads a2')
})

test('S3: a window really left still loses its view', () => {
  let away = false
  const { inquiries, thread } = room(() => !away, () => away)
  away = true; inquiries.activity()
  assert.equal(thread.view, null)
})

test('S4: a view that arrives while the window is not one to read in is dropped', () => {
  let away = true
  const { inquiries, thread } = room(() => !away, () => away)
  thread.view = null
  inquiries.readView(thread.request, { seenId: 'a2', atBottom: true })
  assert.equal(thread.view, null, 'not kept for the next focus')
  away = false; inquiries.activity()
  assert.equal(thread.sending !== null, false, 'the focus reads nothing before the window says what it shows')
})

test('main tells a window really away from a menu over it', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /function canReadWindow\(\): boolean \{\n {2}return markingAsRead\(\{ inFront: windowInFront\(\), menuOpen: contextMenus\.open, idleMs: powerMonitor\.getSystemIdleTime\(\) \* 1000 \}\)\n\}/)
  assert.match(main, /windowAway: \(\) => !accountMayRead\(windowInFront\(\), accounts\.active\?\.profile\.uid, uid\),/)
})
