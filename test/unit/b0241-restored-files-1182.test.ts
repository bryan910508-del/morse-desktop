// #1182 (contracts/1182-restore-chat-deleted-for-both.md «앱이 알 것 다섯»): the files of a chat had back, what is done to a message only this account had
// back, the list's line of it, and what this device keeps of a chat whose history went (review 12-28 09:18).
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import './no-line'
import { heldMessage, takeHeldLine } from '../../src/main/accounts/held-messages'
import { MediaCache } from '../../src/main/accounts/media-cache'
import { photoCachePaths } from '../../src/main/media/deleted-photo-cache'
import { downloadMedia, MediaFailure, MediaInterrupted } from '../../src/main/media/download-media'
import { storageBucket, type MediaResource } from '../../src/main/media/media-document'
import { OpenedFiles } from '../../src/main/media/opened-files'
import { PhotoPreviews } from '../../src/main/media/photo-previews'
import { PreviewInterrupted } from '../../src/main/media/preview-interrupted'
import { registerMediaCache } from '../../src/main/accounts/media-cache'
import { roomOfPlace } from '../../src/main/media/storage-place'
import { decodeDialog, decodeMessage, documents, mayHaveLine, roomMedia, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { MediaCacheStore } from '../../src/main/storage/media-cache-table'

const wire = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 0 } }), text = (value: string) => ({ stringValue: value })
const room = (fields: Record<string, unknown> = {}): FirestoreDocument => ({ name: `${documents}/chats/c1`, updateTime: { seconds: '1', nanos: 0 }, fields: { type: text('direct'), participantUids: { arrayValue: { values: [text('me'), text('peer')] } },
  participantInfo: { mapValue: { fields: Object.fromEntries([['me', '나'], ['peer', '하늘']].map(([uid, name]) => [uid, { mapValue: { fields: { displayName: text(name!) } } }])) } }, lastMessageAt: wire(300), ...fields } } as unknown as FirestoreDocument)
const photo = (id: string, seconds: number): FirestoreDocument => ({ name: `${documents}/chats/c1/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { type: text('image'), senderId: text('peer'), chatId: text('c1'), createdAt: wire(seconds), mediaUrl: text(`gs://${storageBucket}/chat_media/c1/${id}.jpg`) } } as unknown as FirestoreDocument)
const alone = (): ReadDialog => decodeDialog(room({ historyRevokedAt: wire(200) }), 'me', () => null)

test('had back for me alone: the files of what everyone else lost are asked for with the message, those after it as before', () => {
  const dialog = alone(); assert.equal(dialog.cutoff, null); assert.equal(dialog.alone?.seconds, 200); assert.equal(mayHaveLine(dialog), true, 'a message not there is refused')
  const [old] = roomMedia(photo('m1', 100), dialog, 'image'), [later] = roomMedia(photo('m2', 250), dialog, 'image')
  assert.deepEqual([old!.path, old!.shared, old!.ownRoom], ['chat_media/c1/m1.jpg', { chatId: 'c1', messageId: 'm1' }, true]); assert.equal(later!.shared, undefined)
  assert.deepEqual(photoCachePaths([old!]).slice(0, 1), ['chat_media/c1/m1.jpg'], 'this chat\'s own, though asked for so')
  assert.equal(decodeMessage(photo('m1', 100), dialog)!.alone, true); assert.equal(decodeMessage(photo('m2', 250), dialog)!.alone, undefined)
  const both = decodeDialog(room({ historyRestoredAt: wire(280) }), 'me'); assert.equal(both.alone, undefined); assert.equal(roomMedia(photo('m1', 100), both, 'image')[0]!.shared, undefined); assert.equal(decodeMessage(photo('m1', 100), both)!.alone, undefined)
})
test('nothing is offered on such a message that the server takes from nobody', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(widget, /function canMutate[\s\S]{0,260}!message\.alone/); assert.match(widget, /const canPinAll = !message\.alone && /); assert.match(widget, /closePoll: message\.poll && own && !message\.poll\.closed && !message\.alone/)
  assert.match(message, /pressable=\{!local && !selecting && !message\.alone/); assert.match(readFileSync('src/renderer/src/history/attachment-cards.tsx', 'utf8'), /votable = !message\.alone && /)
})
test('the list\'s line of it is drawn in this app\'s words, not the server\'s sentence', () => {
  const line = { lastMessage: text('Sky restored the chat'), lastMessageType: text('chatRestored'), lastSystemEvent: { mapValue: { fields: { kind: text('chatRestored'), actorUid: text('peer'), targetUids: { arrayValue: {} }, names: { mapValue: { fields: { peer: text('Sky') } } } } } } }
  const dialog = decodeDialog(room(line), 'me'); assert.equal(dialog.summary.preview, '하늘님이 대화를 되살렸어요'); assert.equal(dialog.memberEvent?.kind, 'chatRestored')
})
// «앱이 알 것 넷» 1: while one has blocked the other, the line is among what is kept for the one who had it back (morse-delete-for-both.js:66-71 of 756e1d6d6).
test('had back for me alone: its line is in the room and in the list, kept for this account and written as the server writes it', () => {
  const kept = heldMessage({ name: `${documents}/chats/c1/senderOnly/back`, updateTime: { seconds: '1', nanos: 0 }, fields: { id: text('back'), chatId: text('c1'), senderId: text('me'), type: text('text'), isSystem: { booleanValue: true }, status: text('sent'),
    createdAt: wire(290), systemKind: text('chatRestored'), systemActorUid: text('me'), systemNames: { mapValue: { fields: { me: text('Me') } } }, text: text('Me restored the chat history') } } as unknown as FirestoreDocument, 'me')!
  const dialog = decodeDialog(room({ historyRevokedAt: wire(200), lastMessage: text(''), lastMessageAt: wire(200) }), 'me', () => null), line = decodeMessage(kept.doc, dialog)!
  assert.deepEqual([line.text, line.system, line.kind, line.alone, line.readEligible], ['나님이 대화를 되살렸어요', true, 'text', undefined, false])
  dialog.held = { list: () => [kept.doc], get: () => kept.doc, reactions: () => null, changed: () => () => {} }
  assert.deepEqual(takeHeldLine(dialog, () => false), { ends: null }); assert.equal(dialog.summary.preview, '나님이 대화를 되살렸어요'); assert.equal(dialog.summary.topMessageId, 'back')
})

const auth = () => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'ac' }) } as never)
async function answering<T>(status: number, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch; globalThis.fetch = (async () => new Response(null, { status })) as typeof fetch
  try { return await run() } finally { globalThis.fetch = original }
}
test('a chat had back a moment ago: a file refused or not found is one to ask for again, and nothing is noted of it; later it is what it was', async () => {
  const dialog: ReadDialog = { ...decodeDialog(room({ historyRestoredAt: wire(280) }), 'me'), settlesUntil: Date.now() + 60_000 }, [resource] = roomMedia(photo('m1', 100), dialog, 'image')
  assert.equal(resource!.settling, true); assert.equal(roomMedia(photo('m1', 100), { ...dialog, settlesUntil: Date.now() - 1 }, 'image')[0]!.settling, undefined)
  const load = (value: MediaResource) => downloadMedia(auth(), value, new AbortController().signal, () => {}, () => {})
  for (const status of [403, 404]) {
    await answering(status, () => assert.rejects(load(resource!), error => error instanceof MediaInterrupted && error.status === status))
    await answering(status, () => assert.rejects(load({ ...resource!, settling: undefined }), error => error instanceof MediaFailure && !(error instanceof MediaInterrupted)))
  }
  const request = { requestId: 'r', messageId: 'm1', version: '1:0', index: 0 }, ask = (value: MediaResource) => { const previews = new PhotoPreviews(auth(), () => value); return previews.load('c1', request).finally(() => previews.close()) }
  await answering(404, () => assert.rejects(ask(resource!), PreviewInterrupted)); await answering(404, async () => assert.equal(await ask({ ...resource!, settling: undefined }), null))
})

test('what is kept of a chat leaves with its history: all of it, or what was last used before the boundary; another chat\'s and a forward\'s copy stay', async () => {
  assert.deepEqual(['chat_media/c1/a.jpg', 'chat_videos/c1/a.mp4#frame', 'gs://seoul/chat_files/c1/a', 'chat_media/fwd_abc/a', 'channel_posts/c1/a', 'chat_media/c1'].map(roomOfPlace), ['c1', 'c1', 'c1', null, null, null])
  const folder = mkdtempSync(join(tmpdir(), 'morse-1182-')); let now = 1000
  const store = new MediaCacheStore(join(folder, 'cache.db'), 'a'.repeat(64), () => now), cache = new MediaCache(async command => store.execute(command) as never), settle = () => new Promise(done => setTimeout(done, 20))
  try {
    for (const path of ['chat_media/c1/old.jpg', 'chat_media/c2/x.jpg', 'chat_media/fwd_0123456789012345678901/y']) cache.write(path, Buffer.from('x')); await settle(); now = 3000; cache.write('chat_media/c1/new.jpg', Buffer.from('x')); await settle()
    const left = async () => (await Promise.all(['chat_media/c1/old.jpg', 'chat_media/c1/new.jpg', 'chat_media/c2/x.jpg', 'chat_media/fwd_0123456789012345678901/y'].map(path => cache.has(path)))).map(Number).join('')
    assert.equal(await left(), '1111'); cache.forgetRooms([{ chatId: 'c1', before: 2000 }]); await settle(); assert.equal(await left(), '0111')
    cache.forgetRooms([{ chatId: 'c1', before: null }]); await settle(); assert.equal(await left(), '0011')
  } finally { store.close(); rmSync(folder, { recursive: true, force: true }) }
})
test('a file whose chat is not known goes a month after it was last opened; a chat\'s own, a changed one and a newer one stay', async () => {
  const root = mkdtempSync(join(tmpdir(), 'morse-1182-old-')), credentials = { signal: new AbortController().signal }, opened: string[] = [], day = 24 * 60 * 60 * 1000
  const paths = ['chat_files/fwd_a/1', 'chat_files/fwd_a/2', 'chat_files/fwd_a/3', 'chat_files/c1/4'], held = new Map(paths.map(path => [MediaCache.key(path), Buffer.from('words')]))
  registerMediaCache(credentials, new MediaCache((async (command: { kind: string; key: string }) => command.kind === 'media-cache-read' ? held.get(command.key)?.slice() ?? null : null) as never))
  const files = new OpenedFiles(credentials as never, ((_chat: string, request: { messageId: string }) => ({ path: paths.find(path => path.endsWith(request.messageId)), summary: { index: 0, kind: 'file', name: `${request.messageId}.txt`, available: true, blind: false } })) as never,
    join(root, 'opened'), () => {}, { open: async (path: string) => { opened.push(path); return '' }, show: () => {}, confirm: async () => true, keepIn: () => join(root, 'downloads') } as never)
  const show = (id: string) => files.open('c1', { requestId: 'r', messageId: id, version: '1:0', index: 0 }), here = () => opened.slice(0, 4).map(path => Number(existsSync(path))).join('')
  try {
    for (const id of ['1', '2', '3', '4']) await show(id)
    await writeFile(opened[1]!, 'my own words'); await files.forgetOld(Date.now() + 29 * day); assert.equal(here(), '1111')
    const old = new Date(Date.now() - 31 * day); for (const path of opened) await utimes(dirname(path), old, old)
    await show('3'); await files.forgetOld(); assert.equal(here(), '0111'); assert.equal(existsSync(join(root, 'downloads')), false, 'nothing of the person\'s is moved')
  } finally { await files.close(true); rmSync(root, { recursive: true, force: true }) }
})
test('a file written out to be opened goes too; one the person changed is put with their downloads', async () => {
  const root = mkdtempSync(join(tmpdir(), 'morse-1182-files-')), downloads = join(root, 'downloads'), credentials = { signal: new AbortController().signal }, opened: string[] = [], held = new Map<string, Uint8Array>()
  const cache = new MediaCache((async (command: { kind: string; key: string; data: Uint8Array }) => command.kind === 'media-cache-write' ? void held.set(command.key, command.data) : command.kind === 'media-cache-read' ? held.get(command.key)?.slice() ?? null : command.kind === 'media-cache-has' ? held.has(command.key) : null) as never)
  registerMediaCache(credentials, cache)
  for (const path of ['c1/a', 'c1/b', 'c2/a']) cache.write(`chat_files/${path}`, Buffer.from('words')); await new Promise(done => setTimeout(done, 20))
  const files = new OpenedFiles(credentials as never, ((chat: string, request: { messageId: string }) => ({ path: `chat_files/${chat}/${request.messageId}`, summary: { index: 0, kind: 'file', name: `${request.messageId}.txt`, available: true, blind: false } })) as never,
    join(root, 'opened'), () => {}, { open: async (path: string) => { opened.push(path); return '' }, show: () => {}, confirm: async () => true, keepIn: () => downloads } as never)
  try {
    for (const [chat, id] of [['c1', 'a'], ['c1', 'b'], ['c2', 'a']] as const) await files.open(chat, { requestId: 'r', messageId: id, version: '1:0', index: 0 })
    await writeFile(opened[1]!, 'my own words'); await files.forgetRooms([{ chatId: 'c1', before: null }])
    assert.deepEqual(opened.map(existsSync), [false, false, true]); assert.equal(readFileSync(join(downloads, 'b.txt'), 'utf8'), 'my own words'); assert.equal(existsSync(join(downloads, 'a.txt')), false)
  } finally { await files.close(true); rmSync(root, { recursive: true, force: true }) }
})
