import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Self-review 3 M2 (reports/desktop/2026-11-13-self-review-3.md, review 13:3x): B618 reads an inquiry room by the view
// its window last gave, and the window gives one only while focused. Scrolled up while unfocused (macOS and Windows scroll
// an inactive window under the pointer), the room kept the view from before — at its end — and the focus that came back
// read the newest message from the other side, off screen, before the window could say what it shows: B618's F2 again.
// tdesktop reads only from what the focused window paints. Now the view goes when the window stops being one to read in,
// and the window gives it again when it is one once more.
const inquiryId = 'inq1', me = 'me', peer = 'peer'
const doc = (id: string, at: number): FirestoreDocument => ({
  name: `${documents}/channelInquiries/${inquiryId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { senderId: { stringValue: peer }, createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, text: { stringValue: id }, type: { stringValue: 'text' } }
} as unknown as FirestoreDocument)
type Thread = { request: { requestId: string; inquiryId: string }; rows: Map<string, FirestoreDocument>; view: { seenId: string | null; atBottom: boolean } | null; marked: { at: number; id: string } | null; sending: { at: number; id: string } | null }

test('a focus that comes back reads nothing by the view from before; the view the window gives then is read', () => {
  let focused = true
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
  const inquiries = new ChannelInquiries(me, credentials as never, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => focused, () => {}, async () => {}, async () => {})
  const rows = new Map([doc('a1', 1), doc('a2', 2)].map(row => [row.name, row]))
  const thread: Thread = { request: { requestId: 'r1', inquiryId }, rows, view: { seenId: 'a1', atBottom: true }, marked: { at: 1_750_000_001_000, id: 'a1' }, sending: null }
  ;(inquiries as unknown as { thread: Thread }).thread = thread
  focused = false; inquiries.activity()
  assert.equal(thread.view, null, 'the window is no longer one to read in: its view goes')
  // (scrolled up meanwhile; a2 arrived off screen)
  focused = true; inquiries.activity()
  assert.equal(thread.sending !== null, false, 'the focus reads nothing before the window says what it shows')
  inquiries.readView(thread.request, { seenId: 'a1', atBottom: false })
  assert.equal(thread.sending !== null, false, 'what it shows is already read')
  inquiries.readView(thread.request, { seenId: 'a2', atBottom: false })
  assert.equal(thread.sending !== null, true, 'what it shows now is read')
})

test('the room window forgets what it gave when it stops being focused or shown, and gives it again on focus', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /if \(document\.visibilityState !== 'visible' \|\| !document\.hasFocus\(\)\) sent = ''/)
  assert.match(panel, /const forget = \(\): void => \{ sent = '' \}\n    window\.addEventListener\('focus', look\); window\.addEventListener\('blur', forget\)/)
  assert.match(panel, /window\.removeEventListener\('blur', forget\)/)
  const main = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  // Self-review 4 S3: «not one to read in» became «really left» (windowAway; a menu over the window keeps the view).
  // Review 19:0x ①: in front again, an open of the room that came due behind goes too (reopenWake) — the view rule stays.
  assert.match(main, /  activity\(\): void \{\n    const state = this\.thread\n    if \(!state\) return\n    if \(this\.windowAway\(\)\) state\.view = null\n(?:    \/\/[^\n]*\n)?    else state\.reopenWake\?\.\(\)\n    this\.markRead\(state\)\n  \}/)
})
