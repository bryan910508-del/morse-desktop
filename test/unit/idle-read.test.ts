import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ChannelInquiries } from '../../src/main/accounts/channel-inquiries'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 11:1x ① (reports/desktop/2026-11-16-1217-open.md §4 ①): a window in front and at its end read every message that
// came while the person was away from the computer — the sender saw «읽음», the badge went to 0. tdesktop's
// MainWindow::markingAsRead needs !isIdle (mainwindow.cpp:597-607): no input for config.offlineIdleTimeout (30 s,
// mtproto_config.h:22) while a window is active, the presence's own idle (api_updates.cpp:1005-1012); input is the
// system's last input time or the app's own (application.cpp:1390-1394 · :723-770); back, checkIdleFinish (900 ms,
// :1064-1074) and the window reads what it shows (window_controller.cpp:189-194). Desktop used the idle time for the
// presence only (index.ts updatePresence); its read gate canReadWindow had none.
type Gate = { markingAsRead(window: { inFront: boolean; menuOpen: boolean; idleMs: number }): boolean; offlineIdleTimeout: number
  IdleWatch: new () => { value: boolean; changed(idleMs: number): boolean } }
type Reading = { windowReading(page: { visibilityState: string; hasFocus(): boolean }): boolean; setReadingIdle(value: boolean): void
  onReadingResumed(listener: () => void): () => void; readingIdle(): boolean
  listenReadingInput(target: { addEventListener(type: string, listener: (event: { screenX?: number; screenY?: number }) => void, options: unknown): void }): void }
async function gate(): Promise<Gate> {
  const module = await import('../../src/main/platform/reading-idle').catch(() => null) as Gate | null
  assert.ok(module, 'main has one read gate that knows the person is away')
  return module
}
async function reading(): Promise<Reading> {
  const module = await import('../../src/renderer/src/app/reading-window').catch(() => null) as Reading | null
  assert.ok(module, 'the window has the same gate')
  return module
}

test('① main: in front, no menu, the person away for the presence\'s idle limit — nothing is read; not away — as before', async () => {
  const { markingAsRead, offlineIdleTimeout } = await gate()
  assert.equal(offlineIdleTimeout, 30000, 'tdesktop\'s default, the one the presence already uses')
  assert.equal(markingAsRead({ inFront: true, menuOpen: false, idleMs: 31000 }), false)
  assert.equal(markingAsRead({ inFront: true, menuOpen: false, idleMs: 30000 }), false)
  assert.equal(markingAsRead({ inFront: true, menuOpen: false, idleMs: 29000 }), true, 'not away: read as before')
  assert.equal(markingAsRead({ inFront: true, menuOpen: true, idleMs: 0 }), false)
  assert.equal(markingAsRead({ inFront: false, menuOpen: false, idleMs: 0 }), false)
})

test('① main: the presence\'s look at the idle time says when the person went away and when they came back, once each', async () => {
  const { IdleWatch } = await gate()
  const watch = new IdleWatch()
  assert.equal(watch.changed(5000), false)
  assert.equal(watch.changed(30000), true); assert.equal(watch.value, true)
  assert.equal(watch.changed(45000), false)
  assert.equal(watch.changed(1000), true); assert.equal(watch.value, false)
})

test('① main: the read gate and the presence take the one idle signal; coming back tells the reads; no timer of its own', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /function canReadWindow\(\): boolean \{\n {2}return markingAsRead\(\{ inFront: windowInFront\(\), menuOpen: contextMenus\.open, idleMs: powerMonitor\.getSystemIdleTime\(\) \* 1000 \}\)\n\}/)
  assert.match(main, /const online = shown && \(focused \|\| now < presenceBlurUntil\) && !systemIdle\(idle\)\n {2}if \(readingIdle\.changed\(idle\)\) \{\n {4}for \(const session of accounts\.all\) session\.readingActivityChanged\(\)\n {4}emit\(\{ type: 'reading-idle', idle: readingIdle\.value \}\)/)
  assert.doesNotMatch(main, /const offlineIdleTimeout = /, 'one limit, in reading-idle.ts')
  assert.equal((main.match(/getSystemIdleTime\(\)/g) ?? []).length, 3, 'the presence, the read gate and the app lock — no new poll')
})

const inquiryId = 'inq1'
const doc = (id: string, at: number): FirestoreDocument => ({
  name: `${documents}/channelInquiries/${inquiryId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { senderId: { stringValue: 'peer' }, createdAt: { timestampValue: { seconds: String(1_750_000_000 + at), nanos: 0 } }, text: { stringValue: id }, type: { stringValue: 'text' } }
} as unknown as FirestoreDocument)
type Thread = { request: { requestId: string; inquiryId: string }; rows: Map<string, FirestoreDocument>; view: { seenId: string | null; atBottom: boolean } | null; marked: { at: number; id: string } | null; sending: { at: number; id: string } | null }
const room = (foreground: () => boolean) => {
  const credentials = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
  const inquiries = new ChannelInquiries('me', credentials as never, () => {}, () => ({ authorName: '나', authorPhotoURL: null }), foreground, () => {}, async () => {}, async () => {},
    undefined, undefined, () => false)
  const rows = new Map([doc('a1', 1), doc('a2', 2)].map(row => [row.name, row]))
  const thread: Thread = { request: { requestId: 'r1', inquiryId }, rows, view: { seenId: 'a1', atBottom: true }, marked: { at: 1_750_000_001_000, id: 'a1' }, sending: null }
  ;(inquiries as unknown as { thread: Thread }).thread = thread
  return { inquiries, thread }
}

test('① an inquiry room in front at its end: a message that comes while the person is away is not read; back, what it shows is', async () => {
  const { markingAsRead } = await gate()
  let idleMs = 45000
  const { inquiries, thread } = room(() => markingAsRead({ inFront: true, menuOpen: false, idleMs }))
  inquiries.activity()
  assert.equal(thread.sending !== null, false, 'a2 came while away: not read')
  assert.deepEqual(thread.view, { seenId: 'a1', atBottom: true }, 'the window stays the one in front: its view is kept, as under a menu')
  idleMs = 0; inquiries.activity()
  assert.equal(thread.sending !== null, true, 'back: the room at its end reads a2')
})

test('① not away: an inquiry room in front at its end reads as before', async () => {
  const { markingAsRead } = await gate()
  const { inquiries, thread } = room(() => markingAsRead({ inFront: true, menuOpen: false, idleMs: 2000 }))
  inquiries.activity()
  assert.equal(thread.sending !== null, true)
})

test('① window: away, nothing reads; the app\'s own input ends it at once and what reads looks again', async () => {
  const { windowReading, setReadingIdle, onReadingResumed, listenReadingInput, readingIdle } = await reading()
  const page = { visibilityState: 'visible', hasFocus: () => true }
  assert.equal(windowReading(page), true)
  let looked = 0
  const stop = onReadingResumed(() => { looked += 1 })
  setReadingIdle(true)
  assert.equal(windowReading(page), false, 'away: no chat, channel post or inquiry bar read')
  const listeners = new Map<string, (event: { screenX?: number; screenY?: number }) => void>()
  listenReadingInput({ addEventListener: (type, listener) => { listeners.set(type, listener) } })
  for (const type of ['keydown', 'pointerdown', 'touchstart', 'wheel', 'mousemove']) assert.ok(listeners.has(type), type)
  listeners.get('wheel')!({})
  assert.equal(readingIdle(), false); assert.equal(windowReading(page), true)
  assert.equal(looked, 1, 'back: what the window shows is read again')
  // A mouse move counts only where the pointer went somewhere else (mainwindow.cpp:665).
  listeners.get('mousemove')!({ screenX: 10, screenY: 10 })
  setReadingIdle(true)
  listeners.get('mousemove')!({ screenX: 10, screenY: 10 })
  assert.equal(readingIdle(), true, 'the pointer did not move')
  listeners.get('mousemove')!({ screenX: 11, screenY: 10 })
  assert.equal(readingIdle(), false)
  assert.equal(looked, 2)
  setReadingIdle(false); assert.equal(looked, 2, 'said once')
  stop()
})

test('① window: the chat read, the channel post read and the inquiry bar ask the one gate; main\'s word reaches it', () => {
  const visible = readFileSync('src/renderer/src/history/visible-read.ts', 'utf8')
  assert.match(visible, /committed\.current\.history\.status === 'ready' && windowReading\(\)\n/)
  assert.match(visible, /const stopResumed = onReadingResumed\(\(\) => \{ bottomAsked = ''; changed\(\) \}\)/)
  const posts = readFileSync('src/renderer/src/channels/post-reads.ts', 'utf8')
  assert.match(posts, /if \(!windowReading\(\) \|\| !visible\.size\) return/)
  assert.match(posts, /const stopResumed = onReadingResumed\(report\)/)
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /const reading = follower\.following && !thread\.newerAvailable && layers === 0 && windowReading\(\)\n/)
  for (const source of [visible, posts]) assert.doesNotMatch(source, /document\.hasFocus\(\)/, 'no read asks the focus alone')
  const app = readFileSync('src/renderer/src/main.tsx', 'utf8')
  assert.match(app, /else if \(event\.type === 'reading-idle'\) setReadingIdle\(event\.idle\)/)
  assert.match(app, /listenReadingInput\(window\)\ncreateRoot/)
})
