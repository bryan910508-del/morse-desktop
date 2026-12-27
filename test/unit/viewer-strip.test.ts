import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MediaStripFeed, stripSlots, type StripEntry } from '../../src/shared/media-strip'
import type { ChatMessage } from '../../src/shared/model'
import type { AttachmentKind } from '../../src/shared/media'

// backlog #59 (가) (review 11-27 21:4x 2): the photo viewer pages through the chat's photos and videos, as tdesktop's
// does over the chat's PhotoVideo shared media (media/view/media_view_overlay_widget.cpp:3820-3858 sharedMediaKey,
// :3935-3957 validateSharedMedia, :1638-1648 refreshNavVisibility). (가) is what the window already holds: the open
// chat's loaded history or the shared media panel's list; a server list (나) is not part of it.

type Part = { kind: AttachmentKind; available?: boolean; blind?: boolean }
function message(id: string, seconds: number, kind: ChatMessage['kind'], parts: Part[], extra: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id, chatId: 'c', senderId: 'u', kind, text: '', position: { seconds, nanoseconds: 0, id }, serverConfirmed: true, encrypted: false,
    readEligible: true, state: 'sent', edited: false, version: `v-${id}`, system: false, reactions: [],
    attachments: parts.map((part, index) => ({ index, kind: part.kind, name: `${id}-${index}`, available: part.available ?? true, blind: part.blind ?? false })),
    ...extra
  } as ChatMessage
}
const entry = (value: ChatMessage, sender = 'Morse(Test)'): StripEntry => ({ message: value, sender })
const keys = (slots: ReturnType<typeof stripSlots>): string[] => slots.map(slot => `${slot.entry.message.id}:${slot.index}`)

test('the strip runs over the photos and videos of every message held, oldest first, an album one slot a picture', () => {
  const a = message('a', 30, 'image', [{ kind: 'image' }])
  const b = message('b', 10, 'video', [{ kind: 'video' }])
  const album = message('c', 20, 'image', [{ kind: 'image' }, { kind: 'video' }, { kind: 'image' }])
  assert.deepEqual(keys(stripSlots([a, b, album].map(value => entry(value)), entry(a))), ['b:0', 'c:0', 'c:1', 'c:2', 'a:0'])
})

test('left out: voice, files, stickers, round videos, one-time and unavailable pictures, channel post cards, service lines, sends not through', () => {
  const shown = message('shown', 50, 'image', [{ kind: 'image' }])
  const others = [
    message('voice', 1, 'voice', [{ kind: 'voice' }]),
    message('file', 2, 'file', [{ kind: 'file' }]),
    message('sticker', 3, 'sticker', [{ kind: 'sticker' }]),
    message('round', 4, 'video', [{ kind: 'video' }], { circular: true }),
    message('once', 5, 'image', [{ kind: 'image', blind: true }]),
    message('missing', 6, 'image', [{ kind: 'image', available: false }]),
    message('post', 7, 'image', [{ kind: 'image' }], { channelPost: { channelId: 'ch', postId: 'p', channelName: 'n' } }),
    message('system', 8, 'image', [{ kind: 'image' }], { system: true }),
    message('pending', 9, 'image', [{ kind: 'image' }], { state: 'pending' }),
    message('failed', 10, 'image', [{ kind: 'image' }], { state: 'failed' }),
    message('unsaved', 11, 'image', [{ kind: 'image' }], { version: '' }),
    message('kept', 12, 'image', [{ kind: 'image' }, { kind: 'image', blind: true }, { kind: 'image', available: false }])
  ]
  assert.deepEqual(keys(stripSlots([...others, shown].map(value => entry(value)), entry(shown))), ['kept:0', 'shown:0'])
})

test('the message on screen always keeps its own slots, as the single-message viewer had them, and a newer copy of it is used', () => {
  const shown = message('shown', 5, 'file', [{ kind: 'file' }, { kind: 'image', blind: true }, { kind: 'image', available: false }])
  const other = message('o', 9, 'image', [{ kind: 'image' }])
  assert.deepEqual(keys(stripSlots([entry(other)], entry(shown))), ['shown:0', 'shown:1', 'o:0'])
  const edited = { ...message('o', 9, 'image', [{ kind: 'image' }]), caption: 'new' }
  const slots = stripSlots([entry(edited)], entry(other))
  assert.equal(slots[0]!.entry.message.caption, 'new')
  // A message that went from the list keeps its place while it is shown; its neighbours are still reached.
  const gone = message('g', 7, 'image', [{ kind: 'image' }]), before = message('b', 3, 'image', [{ kind: 'image' }])
  assert.deepEqual(keys(stripSlots([entry(shown), entry(before), entry(other)], entry(gone))), ['b:0', 'g:0', 'o:0'])
})

test('the feed tells the open viewer when the list changes', () => {
  const feed = new MediaStripFeed()
  let calls = 0
  const stop = feed.subscribe(() => { calls += 1 })
  const list = [entry(message('a', 1, 'image', [{ kind: 'image' }]))]
  feed.set(list)
  assert.equal(feed.get(), list)
  assert.equal(calls, 1)
  feed.set(list)
  assert.equal(calls, 1)
  stop(); feed.set([])
  assert.equal(calls, 1)
})

test('window: the history and the shared media panel give the viewer their list; a secret chat does not (an inquiry room: b0241-inquiry-photos-990)', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /export function showMediaViewer\(accountUid: string, chatId: string, message: ChatMessage, index: number, senderName: string, strip\?: MediaStripFeed(?:, removal\?: ViewerRemoval)?(?:, room\?: ViewerRoom)?\): void/)
  // #387: the list is the window's and, past it, the room's as read (room-strip.ts).
  const strip = readFileSync('src/renderer/src/media/room-strip.ts', 'utf8')
  assert.match(strip, /const held = useSyncExternalStore\(feed\.subscribe, feed\.get\)/)
  assert.match(strip, /const entries = useMemo\(\(\) => stripJoin\(held, read\?\.hits \?\? \[\]\), \[held, read\]\)/)
  assert.match(strip, /const slots = useMemo\(\(\) => stripSlots\(entries, shown\.entry\), \[entries, shown\.entry\]\)/)
  // The header, caption and «N / M» belong to the message on screen.
  assert.match(viewer, /<strong className="ellipsis">\{shown\.sender\}<\/strong>/)
  assert.match(viewer, /\{message\.caption && <p className="media-viewer-caption selectable"><LinkedText accountUid=\{accountUid\} text=\{message\.caption\} \/><\/p>\}/)
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /showMediaViewer\(accountUid, chatId, message, index, senderOf\(message\), secret \? undefined : strip\.current(?:,\n\s+\{ removable: [^\n]*\})?\)/)
  assert.match(history, /useEffect\(\(\) => \{ strip\.current\.set\(history\.messages\.map\(message => \(\{ message, sender: senderOf\(message\) \}\)\)\) \}/)
  const shared = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(shared, /showMediaViewer\(accountUid, chatId, message, index, hits\[hitIndex\]!\.sender, filter === 'media' \? strip\.current : undefined, roomRemoval\(accountUid, chatId\)\)/)
  const inquiry = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(inquiry, /showMediaViewer\(accountUid, inquiryId, opened, index, item\.own \? tr\('나'\) : thread\?\.title \?\? '', strip,\n[^\n]*\n[^\n]*origin: \{ kind: 'inquiry', inquiryId \} \}\)\}/)
})
