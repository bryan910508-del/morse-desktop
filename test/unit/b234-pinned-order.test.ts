import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PinnedMessages } from '../../src/main/accounts/pinned-messages'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { trackedPinIndex } from '../../src/shared/pinned-tracking'
import { createPinFollow } from '../../src/renderer/src/history/pin-follow'

// backlog #234 (the user 12-06 17:5x «권장대로», the three apps' rule = Telegram's): pins go in the order of the messages, not
// the order they were pinned in, and the bar follows the scroll. tdesktop HistoryWidget::updatePinnedViewer
// (history/history_widget.cpp:9529-9569) tracks around the message at the visible bottom and PinnedTracker
// (history/view/history_view_pinned_tracker.cpp:129-160) shows the nearest pin at or above it — none, the first; a pressed
// pin shows the one before it, and after the first, the last (:9561-9568); the person scrolling down lets go of the press
// (:9571-9587, only a scroll of theirs — handleScroll :5310-5313). Telegram Android: ChatActivity.java:16291 findClosest.
// Old records stay as they are (no move): only the order shown changes.
const chatId = 'chat1', me = 'me', peer = 'peer'
const dialog = {
  summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
    readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null, pinnedForAll: ['p1', 'p3'] },
  cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me
} as unknown as ReadDialog
const doc = (id: string, index: number): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(1_750_000_000 + index * 60), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: id }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } }
} as unknown as FirestoreDocument)
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const reader = (rows: FirestoreDocument[]) => ({ watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => {
  queueMicrotask(() => { events.snapshot(new Map(rows.map(row => [row.name, row]))); events.state('ready') }); return () => {} }, query: async () => rows } as unknown as FirestoreReader)
const at = (seconds: number) => ({ seconds, nanoseconds: 0, id: `m${seconds}` })

test('P234-1 the pins are in the order of their messages, both kinds together', async () => {
  // Pinned for me: p4 then p2 (that order); for everyone: p1, p3. Messages: p1 < p2 < p3 < p4.
  const pins = new PinnedMessages(new AbortController().signal, (async (command: { kind: string }) => command.kind === 'bookmarks-read' ? ['p4', 'p2'] : null) as never, () => {})
  pins.bind(dialog, reader([doc('p1', 1), doc('p2', 2), doc('p3', 3), doc('p4', 4)])); await tick(); await tick()
  assert.deepEqual(pins.snapshot(chatId, 10)!.items.map(item => item.id), ['p1', 'p2', 'p3', 'p4'])
})

test('P234-2 the bar shows the nearest pin at or above the visible bottom; none above — the first; nothing on screen — the last', () => {
  const items = [{ position: at(10) }, { position: at(20) }, { position: at(30) }]
  assert.equal(trackedPinIndex(items, at(25), null), 1)
  assert.equal(trackedPinIndex(items, at(30), null), 2, 'the pin itself at the bottom')
  assert.equal(trackedPinIndex(items, at(5), null), 0)
  assert.equal(trackedPinIndex(items, null, null), 2)
  assert.equal(trackedPinIndex([{ position: null }, { position: null }], at(25), null), 0, 'still loading')
})

test('P234-3 a pressed pin shows the one before it, and the first pressed shows the last', () => {
  const items = [{ position: at(10) }, { position: at(20) }, { position: at(30) }]
  assert.equal(trackedPinIndex(items, at(35), at(30)), 1)
  assert.equal(trackedPinIndex(items, at(35), at(20)), 0)
  assert.equal(trackedPinIndex(items, at(35), at(10)), 2)
})

test('P234-4 the bar follows the visible bottom and lets go of a press on the person\'s scroll down, without drawing the history again', () => {
  const follow = createPinFollow(), seen: string[] = []
  follow.subscribe(() => seen.push(follow.bottom()?.id ?? 'none'))
  follow.setBottom(at(10)); follow.setBottom({ ...at(10) }); follow.setBottom(at(20)); follow.setBottom(null)
  assert.deepEqual(seen, ['m10', 'm20', 'none'], 'told only when the bottom message changes')
  let letGo = 0
  const stop = follow.onScrolledDown(() => { letGo++ })
  follow.scrolledDown(); stop(); follow.scrolledDown()
  assert.equal(letGo, 1)
  const bar = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8'), widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /<PinnedBar accountUid=\{accountUid\} chatId=\{chatId\} follow=\{pinFollow\} onJumped=\{jumpedToPin\} \/>/)
  assert.match(widget, /pinFollow\.setBottom\(seen\)/)
  assert.match(widget, /if \(top > input\.top && \(input\.held \|\| performance\.now\(\) - input\.at < 250\)\) pinFollow\.scrolledDown\(\)/)
  assert.match(bar, /useSyncExternalStore\(follow\.subscribe, \(\) => \{ const bottom = follow\.bottom\(\); return bottom && pressed \? comparePosition\(bottom, pressed\.position!\) >= 0 : null \}\)/)
  assert.match(bar, /useEffect\(\(\) => follow\.onScrolledDown\(\(\) => setClicked\(null\)\), \[follow\]\)/)
  assert.match(bar, /const position = useSyncExternalStore\(follow\.subscribe, \(\) => trackedPinIndex\(items, follow\.bottom\(\), pressed\?\.position \?\? null\)\)/)
  assert.doesNotMatch(bar, /setIndex\(\(position \+ 1\) % items\.length\)/, 'no longer the next in pin order')
})
