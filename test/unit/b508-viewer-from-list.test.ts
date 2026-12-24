import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ViewedMessage } from '../../src/main/accounts/viewed-message'
import { MessageSearch } from '../../src/main/accounts/message-search'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { MediaRequest } from '../../src/shared/media'

// #508 (user, 0.241.61): a video opens from the chat and not from the shared media list — «현재 메시지에서 열 수 있는 첨부를 확인하지
// 못했습니다.». The list alone knew the message (older than the room's first page), and what the list lost the viewer lost.
// tdesktop's viewer keeps the item it opened; a list keeps its rows while the line is away.
const chatId = 'chat1'
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null },
  cutoff: null, participantNames: { me: '나', peer: '상대' }, accountUid: 'me' } as unknown as ReadDialog
const name = (id: string): string => `${documents}/chats/${chatId}/messages/${id}`
const video = (id: string, seconds = '5', extra: Record<string, unknown> = {}): FirestoreDocument => ({ name: name(id), updateTime: { seconds, nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000000', nanos: 0 } }, senderId: { stringValue: 'peer' }, status: { stringValue: 'sent' }, type: { stringValue: 'video' }, text: { stringValue: '' },
    mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/talky-a38c3.firebasestorage.app/o/chat_videos%2F${chatId}%2F${id}.mp4?alt=media` }, ...extra } } as unknown as FirestoreDocument)
const request = (id: string, version = '5:0'): MediaRequest => ({ requestId: 'r1', messageId: id, version, index: 0 })
function server(docs: FirestoreDocument[]) {
  const state = { docs, reads: 0, watches: [] as WatchEvents[], down: false }
  const reader = { getDocument: async (path: string) => { state.reads++; if (state.down) throw new ReadFailure('network'); return state.docs.find(doc => doc.name === path) ?? null },
    query: async () => { if (state.down) throw new ReadFailure('network'); return [...state.docs] },
    watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { state.watches.push(events); queueMicrotask(() => { events.snapshot(new Map(state.docs.map(doc => [doc.name, doc]))); events.state('ready') }); return () => {} } } as unknown as FirestoreReader
  return { state, reader }
}
const settle = () => new Promise(resolve => setImmediate(resolve))
const viewer = (reader: FirestoreReader, hidden: (id: string) => boolean = () => false) => {
  let gone = 0
  return { viewed: new ViewedMessage(id => id === chatId ? dialog : null, (_chat, id) => hidden(id), () => reader, new AbortController().signal, () => { gone++ }), told: () => gone }
}

test('#508: what the list had stays with the viewer when the list is gone, by the message and not its version', async () => {
  const { state, reader } = server([video('v1')]), { viewed } = viewer(reader)
  await viewed.hold(chatId, 'v1', video('v1')); await settle()
  assert.equal(state.reads, 0, 'the list had it')
  assert.equal(viewed.resource(chatId, request('v1'))?.path, `chat_videos/${chatId}/v1.mp4`)
  assert.equal(viewed.resource(chatId, request('v1', '9:9'))?.summary.available, true, 'a reaction or a caption later')
  assert.equal(viewed.resource('other', request('v1')), null); assert.equal(viewed.resource(chatId, request('v2')), null)
  viewed.clear(); assert.equal(viewed.resource(chatId, request('v1')), null)
})

test('#508: with no list it is read once from the server; away, it is not there, and trying again finds it', async () => {
  const { state, reader } = server([video('v1')]), { viewed } = viewer(reader)
  state.down = true; await viewed.hold(chatId, 'v1', null)
  assert.equal(viewed.resource(chatId, request('v1')), null)
  state.down = false; await viewed.hold(chatId, 'v1', null)
  assert.ok(viewed.resource(chatId, request('v1'))); assert.equal(state.reads, 2)
})

test('#508: deleted, hidden for me or refused, it goes from the viewer; a line that drops changes nothing', async () => {
  const { state, reader } = server([video('v1')]), { viewed, told } = viewer(reader)
  await viewed.hold(chatId, 'v1', null); await settle()
  state.watches[0]!.reconnecting?.(new ReadFailure('network')); state.watches[0]!.state('loading', new ReadFailure('network'))
  assert.ok(viewed.resource(chatId, request('v1')))
  const before = told(); state.watches[0]!.snapshot(new Map())
  assert.equal(viewed.resource(chatId, request('v1')), null); assert.equal(told(), before + 1, 'the open viewer is told')
  await viewed.hold(chatId, 'v1', null); state.watches.at(-1)!.state('error', new ReadFailure('permission'))
  assert.equal(viewed.resource(chatId, request('v1')), null)
  const mine = viewer(reader, id => id === 'v1').viewed
  await mine.hold(chatId, 'v1', null); assert.equal(mine.resource(chatId, request('v1')), null)
  const deleted = viewer(server([video('v1', '6', { isDeleted: { booleanValue: true } })]).reader).viewed
  await deleted.hold(chatId, 'v1', null); assert.equal(deleted.resource(chatId, request('v1')), null)
})

test('#508: the list keeps its rows and opens them after the line dropped and came back', async () => {
  const { state, reader } = server([video('v1')]); let revision = 0
  const search = new MessageSearch('s', dialog, '', reader, () => {}, () => ++revision, 'media')
  await search.more(); await settle()
  const watch = state.watches[0]!
  watch.state('loading', new ReadFailure('network')); watch.reconnecting?.(new ReadFailure('network'))
  assert.deepEqual([search.snapshot.status, search.snapshot.hits.length], ['ready', 1])
  assert.ok(search.mediaResource(request('v1'))); assert.equal(search.mediaDocument('v1')?.name, name('v1')); assert.equal(search.mediaDocument('v2'), null)
  watch.state('error', new ReadFailure('permission'))
  assert.deepEqual([search.snapshot.status, search.snapshot.hits.length, search.mediaDocument('v1')], ['error', 0, null], 'a refusal empties it, as before')
})

test('#508: the session holds what only a list knows before it opens it, and lets go with the viewer and the room', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /await this\.viewed\.hold\(chatId, request\.messageId, known \?\? \(this\.search\?\.dialog\.summary\.id === chatId \? this\.search\.mediaDocument\(request\.messageId\) : null\)\)\n\s+if \(this\.openingMedia !== request\.requestId\) throw/)
  assert.match(session, /this\.search\.mediaResource\(request\) : null\)(?:\n\s+\?\? \(this\.roomMedia\?\.dialog\.summary\.id === chatId \? this\.roomMedia\?\.mediaResource\(request\) : null\))? \?\? this\.viewed\.resource\(chatId, request\)/)
  assert.match(session, /this\.media\.clear\(\); this\.openingMedia = ''; this\.viewed\.clear\(\)\n/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /accounts\.active\.closeMedia\(identifier\(requestId\)\)/)
})
