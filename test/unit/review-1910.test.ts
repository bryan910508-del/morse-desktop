import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import type { ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { reachability } from '../../src/main/network/reachability'

// Review 19:0x (three apps alike).
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => { throw new Error('offline') } }
const inquiryId = 'ch-a_me', room = `${documents}/channelInquiries/${inquiryId}`
const roomDoc = (): FirestoreDocument => ({ name: room, updateTime: { seconds: '1', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { channelOwnerId: { stringValue: 'owner1' }, subscriberId: { stringValue: 'me' }, channelId: { stringValue: 'ch-a' }, channelName: { stringValue: '채널' },
    unreadForSubscriber: { integerValue: '0' } } } as unknown as FirestoreDocument)
function rig(away: () => boolean) {
  let reads = 0, answer: () => Promise<FirestoreDocument | null> = async () => { throw new ReadFailure('network') }
  const shown: string[] = []
  const reader = {
    getDocument: async () => { reads += 1; return answer() },
    watch: (_target: unknown, _signal: AbortSignal, _events: WatchEvents) => () => {},
    query: async () => [],
  }
  let inquiries: ChannelInquiries
  const said = (): void => { const value = inquiries?.snapshot?.thread as unknown as { status: string } | undefined; if (value && shown.at(-1) !== value.status) shown.push(value.status) }
  inquiries = new ChannelInquiries('me', credentials, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), () => !away(), said,
    async () => {}, async () => {}, undefined, undefined, away, () => null)
  ;(inquiries as unknown as { reader: unknown }).reader = reader
  const thread = { requestId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301', inquiryId }
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setImmediate(resolve)) }
  const status = () => (inquiries.snapshot!.thread! as unknown as { status: string }).status
  return { inquiries, thread, settle, status, shown, reads: () => reads, answer: (next: () => Promise<FirestoreDocument | null>) => { answer = next } }
}

// ①: a room with no copy in the list waited for the network to be said back (reachability) — when it was there all along
// (the server failed, the read ran out of time) nothing ever said so, and the room stayed «문의를 열지 못했습니다».
test('① a room whose read failed opens again after a wait that doubles, with no word from the network', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const r = rig(() => false)
    r.inquiries.openThread(r.thread); await r.settle()
    assert.equal(r.status(), 'error')
    assert.equal(r.reads(), 1)
    mock.timers.tick(1000); await r.settle()
    assert.equal(r.reads(), 2, 'after 1 s')
    mock.timers.tick(1000); await r.settle()
    assert.equal(r.reads(), 2, 'the next wait is 2 s')
    mock.timers.tick(1000); await r.settle()
    assert.equal(r.reads(), 3)
    r.answer(async () => roomDoc())
    mock.timers.tick(4000); await r.settle()
    assert.equal(r.reads(), 4)
    assert.notEqual(r.status(), 'error', 'open')
    mock.timers.tick(120000); await r.settle()
    assert.equal(r.reads(), 4, 'once open, no more tries')
    r.inquiries.closeThread()
  } finally { mock.timers.reset() }
})

test('① behind, the try that comes due waits for the window to be in front again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    let away = true
    const r = rig(() => away)
    r.inquiries.openThread(r.thread); await r.settle()
    mock.timers.tick(5000); await r.settle()
    assert.equal(r.reads(), 1, 'not while behind')
    away = false
    r.inquiries.activity(); await r.settle()
    assert.equal(r.reads(), 2, 'in front again: now')
    r.inquiries.closeThread()
  } finally { mock.timers.reset() }
})

// Self-review 14 #1 · #2: a try that fails again leaves the notice as it was (no spinner in between); the network's word
// starts the waits again from 1 s.
test('① the notice stays through tries that fail; the network\'s word starts the waits again', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const r = rig(() => false)
    r.inquiries.openThread(r.thread); await r.settle()
    mock.timers.tick(1000); await r.settle()
    mock.timers.tick(2000); await r.settle()
    assert.equal(r.reads(), 3)
    assert.deepEqual(r.shown.slice(r.shown.indexOf('error')), ['error'], 'no spinner between the tries')
    reachability.returned('test'); await r.settle()
    assert.equal(r.reads(), 4, 'the network\'s word: at once')
    mock.timers.tick(1000); await r.settle()
    assert.equal(r.reads(), 5, 'and the wait starts again from 1 s')
    r.inquiries.closeThread()
  } finally { mock.timers.reset() }
})

// Self-review 10 P1: the inquiry room's list could not take focus (a chat's can, history-scroll tabIndex -1), so a key
// that moved it never reached the room's own input listeners — a person on keys alone could hardly let the hold go.
test('② the inquiry room\'s list takes focus, as a chat\'s does', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /<div ref=\{list\} className="channel-comments-list inquiry-messages" onScroll=\{onListScroll\} tabIndex=\{-1\}>/)
  assert.match(readFileSync('src/renderer/src/styles/channels.css', 'utf8'), /\.inquiry-messages \{[^}]*outline: none \}/, 'no ring, as the chat\'s list (self-review 14 #4)')
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /onScroll=\{onScroll\} tabIndex=\{-1\}/)
})

// Self-review 5 R3: ↓ in a window that reaches the newest went to the end within it and left main's unread wait and the
// tail's hold until the next live snapshot — the button is outside the list, so the list's own input never heard it.
test('③ R3: ↓ lets the first unread go as the person\'s own scroll does, whichever window', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /async function jumpLatest\(entryCut = false\): Promise<void> \{\n(?:\s*\/\/[^\n]*\n)*\s*sentRelease\.current\?\.\(\)\n\s*bottom\.current = true; pendingScroll\.current = 'bottom'/)
})
