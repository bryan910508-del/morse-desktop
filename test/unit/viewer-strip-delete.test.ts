import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as strip from '../../src/shared/media-strip'
import type { StripEntry, StripSlot } from '../../src/shared/media-strip'
import type { ChatMessage } from '../../src/shared/model'
import type { LocalOutgoing } from '../../src/shared/delivery'
import { localMediaVersion } from '../../src/shared/media'
import { localChatMessage } from '../../src/renderer/src/history/local-media'

// backlog #59 (review 11-30 07:1x 3, Android's rule, the review's call): the message on screen deleted — Telegram Android's
// PhotoViewer messagesDeleted (PhotoViewer.java:4541-4593 @f2908b14) takes it out of the list and shows what is now at its
// place, the next one, or the last when it was at the end, and closes when the list is empty. Here the viewer kept showing
// it (media-strip.ts stripSlots keeps a message that left the list). The window holds an unbroken span of the history (or of
// the shared media panel's list), so a message gone from inside that span is deleted; one outside it is only out of the
// window, which moved — it stays on screen, as before.
const image = (id: string, seconds: number, parts = 1): ChatMessage => ({
  id, chatId: 'c', senderId: 'u', kind: 'image', text: '', position: { seconds, nanoseconds: 0, id }, serverConfirmed: true, encrypted: false,
  readEligible: true, state: 'sent', edited: false, version: `v-${id}`, system: false, reactions: [],
  attachments: Array.from({ length: parts }, (_, index) => ({ index, kind: 'image', name: `${id}-${index}`, available: true, blind: false }))
}) as unknown as ChatMessage
const text = (id: string, seconds: number): ChatMessage => ({ ...image(id, seconds), kind: 'text', attachments: [] }) as unknown as ChatMessage
const entry = (message: ChatMessage): StripEntry => ({ message, sender: 'Morse(Test)' })
type After = { kind: 'keep' } | { kind: 'show'; slot: StripSlot } | { kind: 'close' }
const after = (strip as unknown as { stripAfterDelete?(entries: readonly StripEntry[], shown: StripEntry, reaches?: { older: boolean; newer: boolean }, came?: boolean): After }).stripAfterDelete
const shown = (value: After): string => value.kind === 'show' ? `${value.slot.entry.message.id}:${value.slot.index}` : value.kind

test('the shown photo deleted: the next one shows, the last when it was the last, and the viewer closes when none is left', () => {
  assert.equal(typeof after, 'function', 'stripAfterDelete')
  const a = image('a', 10), b = image('b', 20), album = image('c', 30, 3), d = image('d', 40), start = text('t0', 5), end = text('t9', 50)
  assert.equal(shown(after!([a, b, album, d, start, end].map(entry), entry(b))), 'keep', 'still in the list')
  assert.equal(shown(after!([a, album, d, start, end].map(entry), entry(b))), 'c:0', 'the next: an album from its first picture')
  assert.equal(shown(after!([a, b, start, end].map(entry), entry(album))), 'b:0', 'the album was the last: the last that is left')
  assert.equal(shown(after!([a, b, album, start, end].map(entry), entry(d))), 'c:2', 'the last picture of the last album')
  assert.equal(shown(after!([start, end].map(entry), entry(b))), 'close', 'no photo or video left')
})

test('out of the window, not deleted: a message outside the span the window holds stays on screen', () => {
  const a = image('a', 10), b = image('b', 20), c = image('c', 30), late = text('t9', 50)
  assert.equal(shown(after!([b, c, late].map(entry), entry(a))), 'keep', 'older than the window')
  assert.equal(shown(after!([a, b].map(entry), entry(c))), 'keep', 'newer than the window')
  assert.equal(shown(after!([], entry(a))), 'keep', 'nothing held: nothing to tell')
})

// #417: a list that goes to the room's own end knows that nothing stands past it, so the room's newest (or first) photo gone from it is deleted too.
test('#417: the room\'s newest photo deleted, or its first: the viewer moves on where the list goes to that end', () => {
  const a = image('a', 10), b = image('b', 20), c = image('c', 30), all = { older: true, newer: true }
  assert.equal(shown(after!([a, b].map(entry), entry(c), all)), 'b:0', 'the newest is gone: the one before it')
  assert.equal(shown(after!([b, c].map(entry), entry(a), all)), 'b:0', 'the first is gone: the next')
  assert.equal(shown(after!([text('t', 5)].map(entry), entry(c), all)), 'close', 'no photo left')
  assert.equal(shown(after!([a, b].map(entry), entry(c), { older: true, newer: false })), 'keep', 'the list stops before the newest: only out of the window')
  assert.equal(shown(after!([b, c].map(entry), entry(a), { older: false, newer: true })), 'keep')
  assert.equal(shown(after!([a, b].map(entry), entry({ ...c, state: 'sending' } as ChatMessage), all)), 'keep', 'one still on its way is not judged by its place')
  assert.equal(shown(after!([], entry(c), all)), 'keep', 'a list that is being read again says nothing')
})
// The user's own log (tap-check, 12-24): a press on a photo just sent did nothing, and the next opened it — until the server's copy came the row handed its
// picture no way to open. What the room draws until then is localChatMessage's: said to be 'sent', with the device's own version, and not in the list, which
// holds the server's messages — by its place alone it would be taken for a deleted one, and the photo before it shown, or the viewer closed.
test('one\'s own picture on its way stays on screen, whatever stands before or after it, until it has been in the list and left it', () => {
  const a = image('a', 10), b = image('b', 20), late = text('t9', 50), all = { older: true, newer: true }
  const mine = localChatMessage({ id: 'mine', chatId: 'c', sequence: 1, text: '', createdAt: 30000, state: 'uploading', reason: '', busy: true, media: { kind: 'image', caption: '', metadata: {}, parts: [{ index: 0, name: 'p.jpg', size: 9 }] } } as unknown as LocalOutgoing, 'u')
  assert.deepEqual([mine.state, mine.version], ['sent', localMediaVersion])
  assert.equal(shown(after!([a, b].map(entry), entry(mine), all)), 'keep', 'the newest'); assert.equal(shown(after!([text('t', 5)].map(entry), entry(mine), all)), 'keep', 'the only one')
  assert.equal(shown(after!([a, late].map(entry), entry(mine))), 'keep', 'something came after it began')
  assert.equal(shown(after!([a, b].map(entry), entry(mine), all, true)), 'b:0', 'it had come, and was deleted')
})
test('#417: the room and the shared media say how far their list goes, before the list itself, and never from a page that is not current', () => {
  const room = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), panel = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(room, /const settled = history\.status === 'ready' && !history\.kept\n\s*strip\.current\.reaches = \{ older: settled && !history\.hasMore, newer: settled && !history\.newerAvailable \}\n\s*strip\.current\.set\(/)
  assert.match(panel, /strip\.current\.reaches = \{ older: value\?\.hasMore === false, newer: Boolean\(value\) \}\n\s*strip\.current\.set\(/)
})

test('the viewer follows it: a deleted message moves it on or closes it', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /const next = stripAfterDelete\(entries, shown, feed\.reaches, came\.current === shown\.message\.id\)/)
  assert.match(viewer, /if \(next\.kind === 'close'\) close\(\)/)
  assert.match(viewer, /else if \(next\.kind === 'show'\) \{ setPlace\(\{ entry: next\.slot\.entry, index: next\.slot\.index \}\); setRequestId\(crypto\.randomUUID\(\)\) \}/)
})
test('a press on one\'s own picture opens it from the moment it is sent; the viewer asks main for it once the server has it', () => {
  const row = readFileSync('src/renderer/src/history/message.tsx', 'utf8'), viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  // A file opens on this device and a video plays only from the server's copy: a press on those waits for it, as before.
  assert.match(row, /const onOpen = local && message\.kind !== 'image' \? \(\) => \{\} : props\.onOpenMedia\n/)
  assert.equal(row.match(/<Attachments [^\n]*own=\{own\} onOpen=\{onOpen\} local=\{sending\}(?: time=\{[^\n]*?\})? \/>/g)?.length, 2)
  assert.match(viewer, /const sending = shown\.message\.version === localMediaVersion && came\.current !== shown\.message\.id\n/)
  assert.match(viewer, /if \(sending\) return\n\s*const version = [^\n]*entries\.find\(item => item\.message\.id === shown\.message\.id\)\?\.message\.version[^\n]*\n\s*void window\.morse\.openMedia\(accountUid, chatId, \{ requestId, messageId: shown\.message\.id, version, index \}\)[\s\S]{0,900}requestId, sending\]\)/)
  assert.match(viewer, /removable: !sending && removal\?\.removable\(message\) === true/)
})
