import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import { OpeningRooms } from '../../src/main/accounts/opening-rooms'
import { PhotoPreviews } from '../../src/main/media/photo-previews'
import type { MediaResource } from '../../src/main/media/media-document'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { mediaResources, storageBucket } from '../../src/main/media/media-document'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { nextPhotoLoad, photoLoadAsks, photoLoadStart, photoLoadView } from '../../src/renderer/src/history/photo-load'

// #619 (the user 12-23: «데스크탑 사진이나 영상 문제가 한두개가 아니다», reports/desktop/2026-12-23-media-sweep-619.md S1 · S2 · S8 · S17): photos
// of a chat that waited for a press though nothing had refused them.
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(64, 1)])
const doc = (index: number): FirestoreDocument => {
  const id = `m${String(index).padStart(3, '0')}`
  return { name: `${documents}/chats/${chatId}/messages/${id}`, updateTime: { seconds: '1', nanos: 0 },
    fields: { createdAt: { timestampValue: { seconds: String(base + index), nanos: 0 } }, senderId: { stringValue: peer }, text: { stringValue: '' }, status: { stringValue: 'sent' }, type: { stringValue: 'image' },
      mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(`chat_media/${chatId}/${id}.jpg`)}?alt=media&token=t` } } } as unknown as FirestoreDocument
}
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false,
  readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me } as unknown as ReadDialog
const tick = () => new Promise(resolve => setTimeout(resolve, 5))
const credentials = (): ReadCredentials => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) }) as unknown as ReadCredentials
const request = (messageId: string, version: string) => ({ requestId: 'r1', messageId, version, index: 0 })

// An open chat of photos whose next page up answers when it is told to.
function opened() {
  const rows = Array.from({ length: 100 }, (_, i) => doc(i + 1)); let answer = (): void => {}, revision = 0
  const reader = {
    // The live page only; the rows kept beside it (row-groups.ts) hear nothing new.
    watch: (target: { query?: unknown }, _s: AbortSignal, events: WatchEvents) => { if (target.query) queueMicrotask(() => { events.snapshot(new Map(rows.slice(19).map(row => [row.name, row]))); events.state('ready') }); return () => {} },
    query: () => new Promise<FirestoreDocument[]>(done => { answer = () => done(rows.slice(0, 19).reverse()) })
  } as unknown as FirestoreReader
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision)
  history.start()
  return { history, answer: () => answer() }
}

test('#619 S2: a photo coming while the page above is read still comes; acting on the message waits', async () => {
  const { history, answer } = opened(); await tick()
  const shown = history.snapshot, newest = shown.messages.at(-1)!, ask = request(newest.id, newest.version)
  assert.equal(history.mediaResource(ask)?.summary.kind, 'image')
  const net = globalThis.fetch; let send = (): void => {}
  globalThis.fetch = (async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(png.subarray(0, 20))); send = () => { c.enqueue(new Uint8Array(png.subarray(20))); c.close() } } }), { status: 200, headers: { 'content-length': String(png.length) } })) as typeof fetch
  const previews = new PhotoPreviews(credentials(), (_chat, each) => history.mediaResource(each))
  try {
    const coming = previews.load(chatId, ask); await tick()
    const page = history.older(shown.before!)
    assert.equal(history.mediaResource(ask)?.path, `chat_media/${chatId}/${newest.id}.jpg`, 'the row is on screen')
    assert.equal(history.actionMessage(newest.id, newest.version), null)
    send(); assert.ok(await coming, 'drawn, not left with an arrow')
    answer(); await page; assert.ok(history.actionMessage(newest.id, newest.version))
  } finally { globalThis.fetch = net; previews.close(); history.close() }
})

test('#619 S1: a picture asked for before its chat is open here waits for it, and is drawn with no press', async () => {
  let state: 'closed' | 'opening' | 'open' = 'closed'
  const rooms = new OpeningRooms(() => state !== 'open', 60), net = globalThis.fetch; let asked = 0
  globalThis.fetch = (async () => { asked++; return new Response(new Uint8Array(png), { status: 200, headers: { 'content-length': String(png.length) } }) }) as typeof fetch
  const resource: MediaResource = { path: 'chat_media/chat1/m1.jpg', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } }
  const previews = new PhotoPreviews(credentials(), () => state === 'open' ? resource : null)
  try {
    let url: string | null | undefined
    const first = rooms.opened(chatId).then(() => previews.load(chatId, request('m1', '1:0'))).then(value => { url = value })
    await tick(); state = 'opening'; rooms.changed(chatId); await tick(); assert.deepEqual([url, asked], [undefined, 0], 'still waiting')
    rooms.changed('other'); state = 'open'; rooms.changed(chatId); await first; assert.ok(url); assert.equal(asked, 1)
    await rooms.opened(chatId)
    // One that does not open is a line that dropped, never «no such picture».
    state = 'closed'; await assert.rejects(rooms.opened(chatId), { message: 'Chat not open yet' })
    // Closing lets go of what waits.
    const left = rooms.opened(chatId); state = 'open'; rooms.close(); await left
  } finally { globalThis.fetch = net; previews.close() }
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.equal(session.split('this.openingRooms.opened(chatId)').length, 5, 'a photo, a video frame (#613), a round video (#631) and a sticker')
  assert.match(session, /await Promise\.race\(\[this\.openingRooms\.opened\(chatId\), left\]\)/)
  assert.match(session, /return this\.openingRooms\.opened\(chatId\)\.then\(\(\) => \{ if \(this\.locked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\); return this\.closed \? null : this\.photoPreviews\.loadSticker/)
  // The page reaches the window first; then what waited goes on.
  assert.match(session, /this\.events\.history\(dialog\.summary\.id, snapshot\)\n\s*this\.openingRooms\.changed\(dialog\.summary\.id\)/)
})

test('#619 S1: a chat is opening until its first page is here, or it failed', async () => {
  const { history } = opened(); assert.equal(history.opening, true)
  await tick(); assert.equal(history.opening, false); history.close(); assert.equal(history.opening, false)
})

test('#619 S8: a sticker refused while the screen was locked is asked for again when the lock lifts', () => {
  const refused = nextPhotoLoad(photoLoadStart, 'refused')
  assert.deepEqual([photoLoadAsks(refused), refused.held], [false, false], 'neither asked again and again nor the word')
  assert.equal(photoLoadAsks(nextPhotoLoad(refused, 'available')), true)
  const source = readFileSync('src/renderer/src/history/message.tsx', 'utf8'), view = source.slice(source.indexOf('function StickerView('), source.indexOf('function SendingRing('))
  assert.match(view, /background-photo-availability' && event\.available\) step\('available'\)/); assert.match(view, /\.catch\(\(\) => \{ if \(alive\) step\('refused'\) \}\)/)
})

test('#619 S17: a cell of the shared-media grid takes its small copy with automatic download off, and a press opens the viewer', async () => {
  const net = globalThis.fetch, asked: string[] = [], old = 1_760_000_000_000
  globalThis.fetch = (async (url: unknown) => { asked.push(decodeURIComponent(String(url))); return new Response(new Uint8Array(png), { status: 200, headers: { 'content-length': String(png.length) } }) }) as typeof fetch
  const sized = { path: 'chat_media/c1/m1.jpg', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false }, photo: { longEdge: 4000, createdAt: old } } as MediaResource
  const previews = new PhotoPreviews(credentials(), () => sized, null, { since: async () => old - 86_400_000, now: () => old + 60_000_000 })
  try {
    assert.equal(await previews.load('c1', { ...request('m1', '1:0'), fit: 300 }, 0), null); assert.equal(asked.length, 0, 'a bubble keeps to the setting')
    assert.ok(await previews.load('c1', { ...request('m1', '1:0'), fit: 300, grid: true }, 0)); assert.equal(asked.length, 1); assert.match(asked[0]!, /m1@m|m1_m|@m/)
  } finally { globalThis.fetch = net; previews.close() }
  const held = nextPhotoLoad(photoLoadStart, 'answered-none')
  assert.equal(photoLoadView(held, true, false, true).fetches, false); assert.equal(photoLoadView(held, true, false, false).fetches, true)
})
