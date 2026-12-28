import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type HeldRoom, type ReadDialog } from '../../src/main/network/firestore-values'
import { storageBucket } from '../../src/main/media/media-document'
import type { GonePhotos } from '../../src/main/media/deleted-photo-cache'

// Self-reading 12-25 (#906 with b0301-deleted-photo-cache): a photo the server keeps for this account alone (held-messages.ts) is not among the room's rows,
// and only those took their pictures out of this device's cache as they were deleted. A kept one's stay on the disk after it is gone here, for everyone, on
// another device or with the history. It goes the same way now, and a picture one of them still shows is not cleared under it.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const photo = (id: string, seconds: number, senderId = me, file = id): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + seconds), nanos: 0 } }, senderId: { stringValue: senderId }, text: { stringValue: '' }, status: { stringValue: 'sent' }, type: { stringValue: 'image' },
    mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(`chat_media/${chatId}/${file}.jpg`)}?alt=media&token=t` } } } as unknown as FirestoreDocument)
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

async function room(rows: FirestoreDocument[], held: FirestoreDocument[]) {
  let kept = held, revision = 0; const hidden = new Set<string>(), gone: { ids: string[]; cleared: string[] }[] = []
  const heldRoom = { list: () => kept, get: (name: string) => kept.find(row => row.name.endsWith(`/${name}`)) ?? null, reactions: () => null, changed: () => () => {} } as unknown as HeldRoom
  const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' },
    pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me, held: heldRoom } as unknown as ReadDialog
  const reader = { watch: (target: { query?: unknown }, _s: AbortSignal, events: WatchEvents) => {
    if (target.query) queueMicrotask(() => { events.snapshot(new Map(rows.map(row => [row.name, row]))); events.state('ready') }); return () => {} }, query: async () => [] } as unknown as FirestoreReader
  const take = (items: GonePhotos[], inUse: (path: string) => boolean): void => { gone.push({ ids: items.map(item => item.messageId), cleared: items.flatMap(item => item.paths).filter(path => !inUse(path) && !path.includes('@')) }) }
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision, id => hidden.has(id), () => true, () => [], () => null, take)
  history.start(); await tick()
  return { history, gone, hide: (id: string) => { hidden.add(id); history.hiddenChanged() }, hold: (next: FirestoreDocument[]) => { kept = next; history.heldChanged() } }
}
const path = (file: string): string => `chat_media/${chatId}/${file}.jpg`

test('a kept photo deleted for everyone, or on another device, takes its pictures out of the cache', async () => {
  const { history, gone, hold } = await room([photo('r1', 1, peer)], [photo('h1', 2), photo('h2', 3)])
  assert.deepEqual(history.snapshot.messages.map(message => message.id), ['r1', 'h1', 'h2'])
  hold([photo('h2', 3)]); assert.deepEqual(gone, [{ ids: ['h1'], cleared: [path('h1')] }])
  hold([photo('h2', 3)]); hold([photo('h2', 3), photo('h3', 4)]); assert.equal(gone.length, 1, 'said once, and one that comes takes nothing away')
})

test('a kept photo deleted for me takes them at once', async () => {
  const { gone, hide, hold } = await room([], [photo('h1', 2)])
  hide('h1'); assert.deepEqual(gone, [{ ids: ['h1'], cleared: [path('h1')] }])
  hold([]); assert.equal(gone.length, 1, 'and not again when the server has let go of it')
})

test('a history clear counts the kept ones on both sides of its boundary', async () => {
  const { history } = await room([photo('r1', 1, peer), photo('r2', 6, peer, 'both')], [photo('h1', 2), photo('h2', 3, me, 'both'), photo('h3', 7)])
  const { gone, inUse } = history.clearedPhotos({ seconds: base + 4, nanoseconds: 0, id: 'x' })
  assert.deepEqual(gone.map(item => item.messageId).sort(), ['h1', 'h2', 'r1'])
  assert.deepEqual([path('h1'), path('r1'), path('both'), path('h3')].map(inUse), [false, false, true, true])
})

test('a picture a kept message still shows stays when another message of the room goes', async () => {
  const { gone, hide } = await room([photo('r1', 1, me, 'same')], [photo('h1', 2, me, 'same')])
  hide('r1'); assert.deepEqual(gone, [{ ids: ['r1'], cleared: [] }])
  hide('h1'); assert.deepEqual(gone[1], { ids: ['h1'], cleared: [path('same')] }, 'neither is shown any more')
})
