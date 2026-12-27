import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { ChatMessage, MessagePosition } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, pageSize, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// #387 (user 12-17, contracts/desktop-0121-gallery-387.md): a photo opened in a room goes on to the older ones of that room, past what
// the window holds. tdesktop's viewer keeps the room's PhotoVideo ids 48 each side of the one it is on (kIdsLimit,
// media_view_overlay_widget.cpp:218, validateSharedMedia :3935-3957) and asks again once it has gone 28 from there
// (kIdsPreloadAfter :221, validSharedMedia :3899-3933); at the room's first and last there is no arrow (:1646-1647). The server lists
// photos and videos alone (contracts/387-room-media-query.md); while its index is not built, main reads the room's pages and keeps those.
interface Media { open(): Snap; pause(): void; meets(ends: Ends): boolean; more(side: 'older' | 'newer'): Promise<Snap>; mediaResource(request: { requestId: string; messageId: string; version: string; index: number }): unknown; close(): void }
interface Ends { older: MessagePosition | null; newer: MessagePosition | null }
interface Snap { whole: boolean; within: number; hits: { message: ChatMessage; sender: string }[]; older: boolean; newer: boolean; status: string }
type RoomMediaClass = new (id: string, dialog: ReadDialog, at: MessagePosition, reader: FirestoreReader, changed: (snapshot: Snap) => void, revision: () => number, hidden?: (id: string) => boolean, ends?: Ends) => Media
const load = async (): Promise<RoomMediaClass> => ((await import('../../src/main/accounts/room-media')) as unknown as { RoomMedia: RoomMediaClass }).RoomMedia
const strip = async () => (await import('../../src/shared/media-strip')) as unknown as {
  stripIdsLimit: number; stripAskWithin: number
  stripAsk(count: number, position: number, more: { older: boolean; newer: boolean }): 'older' | 'newer' | null
}

const chatId = 'chat1', base = 1_750_000_000
const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], top: null },
  cutoff: null, participantNames: { me: '나', peer: '상대' }, accountUid: 'me' } as unknown as ReadDialog
const name = (at: number): string => `m${String(at).padStart(5, '0')}`
const doc = (at: number, media: boolean, extra: Record<string, unknown> = {}): FirestoreDocument => ({
  name: `${documents}/chats/${chatId}/messages/${name(at)}`, updateTime: { seconds: '5', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + at), nanos: 0 } }, senderId: { stringValue: 'peer' }, status: { stringValue: 'sent' },
    ...media ? { type: { stringValue: 'image' }, mediaUrl: { stringValue: `https://firebasestorage.googleapis.com/v0/b/talky-a38c3.appspot.com/o/chat_media%2F${chatId}%2F${name(at)}.jpg?alt=media` } }
      : { type: { stringValue: 'text' }, text: { stringValue: 'hi' } }, ...extra }
} as unknown as FirestoreDocument)
const place = (at: number): MessagePosition => ({ seconds: base + at, nanoseconds: 0, id: name(at) } as unknown as MessagePosition)

// The room on a server: one photo in every `each` messages. A page goes out as the app asks it — before or after a place, so many at most.
// Asked for photos and videos alone it answers so when its index is built (`index`), and refuses as Firestore does when it is not.
interface Asked { side: 'older' | 'newer'; limit: number; types: string[] | null; query: Record<string, unknown> }
function room(total: number, each: number, index = true, extra: (at: number) => Record<string, unknown> = () => ({})) {
  const all = Array.from({ length: total }, (_, at) => doc(at, at % each === 0, at % each === 0 ? extra(at) : {})), asked: Asked[] = []; const fail: { next: Error | null } = { next: null }
  const reader = {
    query: async (_parent: string, query: { orderBy?: { direction?: string | number }[]; limit?: { value?: number } | number; startAt?: { values?: { timestampValue?: { seconds?: string | number } }[] }; where?: unknown }) => {
      const newer = /ASC/.test(String(query.orderBy?.[0]?.direction)) || query.orderBy?.[0]?.direction === 1, limit = Number(typeof query.limit === 'object' ? query.limit?.value : query.limit)
      const edge = Number(query.startAt?.values?.[0]?.timestampValue?.seconds ?? base + total) - base, where = JSON.stringify(query.where ?? null)
      const types = /"fieldPath":"type"/.test(where) ? [...where.matchAll(/"stringValue":"(\w+)"/g)].map(found => found[1]!) : null
      asked.push({ side: newer ? 'newer' : 'older', limit, types, query: query as Record<string, unknown> })
      if (fail.next) { const error = fail.next; fail.next = null; throw error }
      if (types && !index) throw new ReadFailure('index')
      const rows = types ? all.filter(item => types.includes((item.fields.type as { stringValue: string }).stringValue)) : all, second = (item: FirestoreDocument): number => Number((item.fields.createdAt as unknown as { timestampValue: { seconds: string } }).timestampValue.seconds) - base
      return newer ? rows.filter(item => second(item) > edge).slice(0, limit) : rows.filter(item => second(item) < edge).slice(-limit).reverse()
    },
    watch: () => () => {}
  } as unknown as FirestoreReader
  return { reader, asked, fail }
}
// The viewer's two reads round the one it opened.
const around = async (media: Media): Promise<Snap> => { await media.more('older'); return media.more('newer') }
const at = (snapshot: Snap): number[] => snapshot.hits.map(hit => hit.message.position.seconds - base)

test('G387-1 the viewer asks for more within the last twenty of an end it has, as tdesktop\'s — within three while a read goes through messages', async () => {
  // Review 12-19 08:2x ③ and 12-20 06:0x: tdesktop asks again once 28 of the 48 are gone (20 left); a read through messages (up to 400)
  // starts within the last three, as Telegram-iOS's (index <= 2 · >= count - 3) and Android's.
  const { stripIdsLimit, stripAskWithin, stripAskWithinMessages, stripAsk } = await strip() as unknown as { stripIdsLimit: number; stripAskWithin: number; stripAskWithinMessages: number; stripAsk(count: number, position: number, more: { older: boolean; newer: boolean }, within: number): string | null }
  assert.equal(stripIdsLimit, 48); assert.equal(stripAskWithin, 21); assert.equal(stripAskWithinMessages, 3)
  const both = { older: true, newer: true }
  assert.equal(stripAsk(97, 48, both, 21), null, 'in the middle'); assert.equal(stripAsk(97, 21, both, 21), null); assert.equal(stripAsk(97, 75, both, 21), null)
  assert.equal(stripAsk(97, 20, both, 21), 'older', 'twenty left'); assert.equal(stripAsk(97, 76, both, 21), 'newer')
  assert.equal(stripAsk(97, 3, both, 3), null, 'the fourth'); assert.equal(stripAsk(97, 2, both, 3), 'older', 'the third'); assert.equal(stripAsk(97, 94, both, 3), 'newer')
  assert.equal(stripAsk(1, 0, both, 21), 'older', 'one alone: the older first'); assert.equal(stripAsk(1, 0, { older: false, newer: true }, 21), 'newer')
  assert.equal(stripAsk(5, 0, { older: false, newer: false }, 21), null, 'the whole room')
})

test('G387-2 a photo opened deep in a room reaches its first photo and its last, each once, with no hole', async () => {
  const RoomMedia = await load(), { reader } = room(1200, 4); let revision = 0
  const media = new RoomMedia('v1', dialog, place(600), reader, () => {}, () => ++revision)
  let value = await around(media)
  assert.ok(value.hits.some(hit => hit.message.id === name(596)) && value.hits.some(hit => hit.message.id === name(604)), 'both neighbours at once')
  for (let i = 0; i < 40 && value.older; i++) value = await media.more('older')
  for (let i = 0; i < 40 && value.newer; i++) value = await media.more('newer')
  assert.equal(value.older, false); assert.equal(value.newer, false)
  assert.deepEqual(at(value).sort((a, b) => a - b).filter(v => v !== 600), Array.from({ length: 300 }, (_, i) => i * 4).filter(v => v !== 600), 'every photo of the room')
  media.close()
})

test('G387-3 one ask is bounded: 48 found, or five of the room\'s pages read; the next one goes on from there', async () => {
  const RoomMedia = await load(); let revision = 0
  const dense = room(2000, 1, false), a = new RoomMedia('v1', dialog, place(1999), dense.reader, () => {}, () => ++revision)
  const first = await around(a); assert.ok(first.hits.length >= 48 && first.hits.length <= 2 * pageSize, `${first.hits.length} found`); a.close()
  const bare = room(2000, 1500, false), b = new RoomMedia('v2', dialog, place(1999), bare.reader, () => {}, () => ++revision)
  await around(b); const reads = bare.asked.filter(item => item.side === 'older' && !item.types).length
  assert.ok(reads >= 1 && reads <= 5, `${reads} pages`); assert.ok(bare.asked.every(item => item.limit <= pageSize + 1))
  let value = await b.more('older'); for (let i = 0; i < 10 && value.older && !at(value).includes(1500); i++) value = await b.more('older')
  assert.ok(at(value).includes(1500), 'a photo 499 messages up is reached'); b.close()
})

test('G387-4 a message deleted for me is not in it, and a secret room is never read for it', async () => {
  const RoomMedia = await load(), { reader } = room(40, 4); let revision = 0
  const media = new RoomMedia('v1', dialog, place(20), reader, () => {}, () => ++revision, id => id === name(16))
  assert.ok(!at(await around(media)).includes(16)); media.close()
  const secret = { ...dialog, summary: { ...dialog.summary, kind: 'secret' } } as ReadDialog, quiet = room(40, 4)
  await assert.rejects(async () => new RoomMedia('v2', secret, place(20), quiet.reader, () => {}, () => ++revision).open()); assert.equal(quiet.asked.length, 0)
})

test('G387-5 main opens what this list holds, and only while it is open', async () => {
  const RoomMedia = await load(), { reader } = room(400, 4); let revision = 0
  const media = new RoomMedia('v1', dialog, place(200), reader, () => {}, () => ++revision), value = await around(media)
  const hit = value.hits.find(item => item.message.id === name(196))!, ask = { requestId: 'r', messageId: hit.message.id, version: hit.message.version, index: 0 }
  assert.ok(media.mediaResource(ask)); assert.equal(media.mediaResource({ ...ask, version: 'other' }), null); media.close(); assert.equal(media.mediaResource(ask), null)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /this\.roomMedia\?\.mediaResource\(request\)/)
})

test('G387-6 the viewer asks as it goes, shows each picture\'s own sender, time and caption, and counts the room once all of it is known, until then only an album', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(readFileSync('src/renderer/src/media/room-strip.ts', 'utf8'), /stripAsk\(at\.slots\.length, at\.position, \{[^}]*\}, now\.current\.read\?\.within \?\? stripAskWithin\)/)
  assert.match(viewer, /<strong className="ellipsis">\{shown\.sender\}<\/strong>/)
  assert.match(viewer, /const count = whole \? \{ at: position, of: slots\.length \} : \{ at: inAlbum, of: album\.length \}/)
  assert.match(viewer, /count\.of > 1 && count\.at >= 0 \? ` · \$\{count\.at \+ 1\} \/ \$\{count\.of\}` : ''/)
  assert.match(readFileSync('src/renderer/src/media/room-strip.ts', 'utf8'), /whole: !feed\.partial && stripWhole\(held, feed\.ends, read\)/)
  assert.match(viewer, /openChatAt\(accountUid, chatId, message\.id\)/, '«대화에서 보기» goes to the one on screen')
})

// Review 12-19 07:0x: one read at a time, none by itself, none twice, stopped with the viewer; what the window holds is not read again.
test('G387-7 opening reads nothing; one read at a time; closed, it stops, and the next viewer of the room has what was read', async () => {
  const RoomMedia = await load(), { reader, asked } = room(1200, 4); let revision = 0
  const media = new RoomMedia('v1', dialog, place(600), reader, () => {}, () => ++revision, undefined, { older: place(600), newer: null })
  assert.deepEqual([media.open().older, media.open().newer, asked.length], [true, false, 0], 'the window goes to the newest: that side is not read')
  const [one, two] = await Promise.all([media.more('older'), media.more('older')]); assert.equal(one, two, 'the same read')
  const pages = asked.length, found = at(one).length; assert.ok(found >= 48 && pages <= 5); assert.ok(at(one).every(v => v < 600))
  media.pause(); await media.more('older'); assert.equal(asked.length, pages, 'nothing is read for a closed viewer')
  assert.equal(at(media.open()).length, found); assert.equal(asked.length, pages, 'nothing is read again')
  assert.ok(media.meets({ older: place(600), newer: null }) && media.meets({ older: place(500), newer: null })); assert.ok(!media.meets({ older: place(700), newer: null }), 'a hole between them'); media.close()
})

test('G387-8 the window\'s own list stands where it goes; what was read only past it, so one deleted there is not brought back', async () => {
  const { stripJoin } = (await import('../../src/shared/media-strip')) as unknown as { stripJoin(held: unknown[], read: unknown[]): { message: { id: string } }[] }
  const one = (v: number) => ({ message: { id: name(v), position: place(v) }, sender: '' })
  assert.deepEqual(stripJoin([one(10), one(30)], [one(5), one(20), one(40)]).map(item => item.message.id), [10, 30, 5, 40].map(name))
  assert.equal(stripJoin([], [one(5)]).length, 1); assert.equal(stripJoin([one(1)], []).length, 1)
})

test('G387-9 a photo past the window that is deleted while the viewer is open goes from the list, and main no longer opens it', async () => {
  const RoomMedia = await load(), { reader } = room(400, 4); let revision = 0, told: Snap | null = null
  const watched: { names: string[]; events: { snapshot(entries: Map<string, FirestoreDocument>): void } }[] = []
  const live = { ...reader, watch: (target: { documents: { documents: string[] } }, _signal: unknown, events: never) => { watched.push({ names: target.documents.documents, events }); return () => {} } } as unknown as FirestoreReader
  const media = new RoomMedia('v1', dialog, place(200), live, next => { told = next }, () => ++revision), value = await media.more('older')
  const gone = value.hits.find(hit => hit.message.id === name(196))!.message, group = watched.find(item => item.names.some(item => item.endsWith(name(196))))!
  group.events.snapshot(new Map(group.names.filter(item => !item.endsWith(name(196))).map(item => [item, doc(Number(item.slice(-5)), true)])))
  assert.equal(at(told!).includes(196), false); assert.equal(at(told!).length, value.hits.length - 1, 'the others stay')
  assert.equal(media.mediaResource({ requestId: 'r', messageId: gone.id, version: gone.version, index: 0 }), null); media.close()
})

test('G387-10 paged on before a picture is here, the next one opens at once: the earlier download is given up, not waited for, and never refuses it', async () => {
  // Phase1 12-19 (0f94e026): ← pressed quickly left «이전 다운로드를 정리하고 있습니다…» on screen, and on the last one too. tdesktop drops what
  // it was showing and shows the next (moveToEntity → clearStreaming, media_view_overlay_widget.cpp:7922-7948).
  const { MediaSession } = await import('../../src/main/media/media-session'), fetch = globalThis.fetch, png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(64, 1)])
  globalThis.fetch = (async (url: string) => { await new Promise(done => setTimeout(done, String(url).includes('slow') ? 600 : 5)); return new Response(new Uint8Array(png), { status: 200, headers: { 'content-length': String(png.length) } }) }) as typeof fetch
  try {
    const session = new MediaSession({ signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'c' }) } as never,
      (_chat: string, ask: { messageId: string }) => ({ path: `chat_media/chat1/${ask.messageId}.png`, summary: { index: 0, kind: 'image', name: 'p', available: true, blind: false } }) as never, () => {})
    const ask = (id: string) => ({ requestId: `r-${id}`, messageId: id, version: '1:0', index: 0 }), start = Date.now()
    const slow = session.open('chat1', ask('slow1')).then(() => 'shown', () => 'given up'), slow2 = session.open('chat1', ask('slow2')).then(() => 'shown', () => 'given up')
    const shown = await session.open('chat1', ask('next')); assert.equal(shown.requestId, 'r-next'); assert.ok(Date.now() - start < 400, 'not after the slow ones')
    assert.equal(session.busy, false, 'nothing the person waits for'); assert.deepEqual(await Promise.all([slow, slow2]), ['given up', 'given up'])
    session.clear('r-slow1'); assert.equal((await session.open('chat1', ask('next'))).requestId, 'r-next'); await session.close()
  } finally { globalThis.fetch = fetch }
})

// Review 12-19 08:2x ②: a photo read past the window is forwarded from the viewer. Main reads that message once more and follows it
// until the next one (or the room goes): what was deleted or changed since is refused as the history's is.
test('G387-11 a photo past the window is held for a forward only as the server has it now, and no longer once it goes', async () => {
  type Held = { hold(id: string, version: string): Promise<boolean>; forwardable(id: string, version: string): { id: string } | null; forwardResource(request: unknown): unknown; more(side: string): Promise<Snap>; pause(): void; close(): void }
  const RoomMedia = await load(), { reader } = room(400, 4); let revision = 0; const now = new Map<string, FirestoreDocument | null>(), seen: { name: string; events: { snapshot(entries: Map<string, FirestoreDocument>): void } }[] = []
  const live = { ...reader, getDocument: async (path: string) => now.has(path) ? now.get(path)! : doc(Number(path.slice(-5)), true),
    watch: (target: { documents: { documents: string[] } }, _signal: unknown, events: never) => { if (target.documents.documents.length === 1) seen.push({ name: target.documents.documents[0]!, events }); return () => {} } } as unknown as FirestoreReader
  const media = new RoomMedia('v1', dialog, place(200), live, () => {}, () => ++revision) as unknown as Held, value = await media.more('older')
  const hit = (n: number) => value.hits.find(item => item.message.id === name(n))!.message, one = hit(196), two = hit(192), request = { requestId: 'r', messageId: one.id, version: one.version, index: 0 }
  assert.equal(media.forwardable(one.id, one.version), null, 'not asked yet'); assert.equal(await media.hold(one.id, one.version), true)
  media.pause(); assert.equal(media.forwardable(one.id, one.version)?.id, one.id, 'the viewer closes as the chats are chosen'); assert.ok(media.forwardResource(request)); assert.equal(media.forwardable(one.id, 'other'), null)
  seen.at(-1)!.events.snapshot(new Map()); assert.equal(media.forwardable(one.id, one.version), null, 'deleted meanwhile'); assert.equal(media.forwardResource(request), null)
  now.set(doc(192, true).name, null); assert.equal(await media.hold(two.id, two.version), false, 'deleted before'); assert.equal(await media.hold(name(5), '1:0'), false, 'one it never read')
  assert.equal(await media.hold(one.id, 'other'), false, 'changed since'); media.close(); assert.equal(await media.hold(one.id, one.version), false)
})

test('G387-12 the viewer offers «전달» on it, and main lets it be forwarded and nothing else', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8'), session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(viewer, /\{canForwardMessage\(message, copyProtected\) && <button/); assert.match(viewer, /if \(!inWindow\) await window\.morse\.holdRoomMedia\(accountUid, chatId, message\.id, message\.version\)/)
  const context = session.slice(session.indexOf('  contextMessage(chatId: string'), session.indexOf('  // B282: every room this account may send to'))
  assert.match(context, /dialog\.summary\.kind === 'secret'/); assert.match(context, /const past = this\.roomMedia\?\.dialog\.summary\.id === chatId \? this\.roomMedia\.forwardable\(messageId, version\) : null/)
  assert.match(context, /forward: !this\.locked && !dialog\.summary\.service && canForwardMessage\(past, this\.roomContentProtected\(dialog\.summary\)\), reply: false, edit: false, delete: false, reaction: false/)
  assert.equal([...session.matchAll(/this\.forwardResource\(/g)].length, 2, 'a single forward and a batch, and a room'); assert.doesNotMatch(session, /this\.selected!\.mediaResource\(/)
})

// contracts/387-room-media-query.md (12-20): type in [image, video], createdAt and the id both down (older) or both up (newer), from the last
// one on, fifty at a time; fewer than fifty is the end. The server leaves nothing out, so a page may hold none for the viewer.
test('G387-13 the room\'s photos and videos alone are asked for, fifty at a time, both ways, past what this account cleared', async () => {
  const RoomMedia = await load(), { reader, asked } = room(1200, 4); let revision = 0
  const media = new RoomMedia('v1', { ...dialog, cutoff: place(100) } as ReadDialog, place(600), reader, () => {}, () => ++revision); const value = await around(media)
  assert.deepEqual(asked.map(item => [item.side, item.limit, item.types]), [['older', 50, ['image', 'video']], ['newer', 50, ['image', 'video']]], 'one page a side'); assert.equal(value.within, 21)
  assert.deepEqual(at(value), [...Array.from({ length: 50 }, (_, i) => 400 + i * 4), ...Array.from({ length: 50 }, (_, i) => 604 + i * 4)])
  for (const { side, query } of asked) { const order = query.orderBy as { field: { fieldPath: string }; direction: string }[], way = side === 'older' ? 'DESCENDING' : 'ASCENDING'
    assert.deepEqual(order.map(item => [item.field.fieldPath, item.direction]), [['createdAt', way], ['__name__', way]]); assert.match(JSON.stringify(query.where), /"op":"AND".*"fieldPath":"createdAt".*"op":"GREATER_THAN"/) }
  media.close()
})

test('G387-14 fifty that this viewer does not show are not the room\'s end: the same ask goes on', async () => {
  const RoomMedia = await load(), { reader, asked } = room(800, 4, true, where => where >= 400 && where < 600 ? { isCircleVideo: { booleanValue: true }, type: { stringValue: 'video' } } : {}); let revision = 0
  const media = new RoomMedia('v1', dialog, place(600), reader, () => {}, () => ++revision), value = await media.more('older')
  assert.equal(asked.length, 2); assert.ok(at(value).length >= 40 && at(value).every(second => second < 400)); assert.equal(value.older, true)
  let last = value; for (let i = 0; i < 5 && last.older; i++) last = await media.more('older'); assert.equal(last.older, false); assert.equal(Math.min(...at(last)), 0); media.close()
})

test('G387-15 an index that is not there is no end: the room\'s pages are read as before, the index not asked again; a lost line is neither', async () => {
  const RoomMedia = await load(), { reader, asked } = room(1200, 4, false); let revision = 0
  const media = new RoomMedia('v1', dialog, place(600), reader, () => {}, () => ++revision); let value = await media.more('older')
  assert.ok(asked[0]!.types && asked.slice(1).every(item => !item.types)); assert.ok(at(value).length >= 48); assert.equal(value.older, true); assert.equal(value.within, 3, 'from now on within three')
  for (let i = 0; i < 40 && value.older; i++) value = await media.more('older'); assert.equal(at(value).length, 150); assert.equal(asked.filter(item => item.types).length, 1); media.close()
  const other = room(1200, 4), line = new RoomMedia('v2', dialog, place(600), other.reader, () => {}, () => ++revision); other.fail.next = new ReadFailure('network')
  value = await line.more('older'); assert.deepEqual([value.hits.length, value.older, value.within, other.asked.length], [0, true, 21, 1], 'nothing read, not ended')
  value = await line.more('older'); assert.equal(value.hits.length, 50); assert.ok(other.asked[1]!.types); line.close()
})

// Review 12-20 06:36, the three apps alike: «n / 전체» only once both of the room's ends are read. The count is of what the viewer pages
// through — each picture of an album, no circle, none deleted for me.
test('G387-16 the room is whole when both its ends were read, not when a read failed, an index is missing or the list was cut short', async () => {
  const RoomMedia = await load(); let revision = 0
  const { reader } = room(1200, 4), media = new RoomMedia('v1', dialog, place(600), reader, () => {}, () => ++revision)
  assert.equal(media.open().whole, false); let value = await around(media); assert.equal(value.whole, false)
  for (let i = 0; i < 9 && value.older; i++) value = await media.more('older'); assert.deepEqual([value.older, value.whole], [false, false], 'one end alone')
  for (let i = 0; i < 9 && value.newer; i++) value = await media.more('newer'); assert.equal(value.whole, true); media.close()
  const lost = room(40, 4, false), b = new RoomMedia('v2', dialog, place(20), lost.reader, () => {}, () => ++revision, undefined, { older: place(20), newer: null })
  lost.fail.next = new ReadFailure('index'); const through = b.more('older'); value = await through; assert.deepEqual([value.hits.length, value.whole], [5, true], 'no index: the messages were read to the room\'s first')
  const c = new RoomMedia('v3', dialog, place(20), lost.reader, () => {}, () => ++revision, undefined, { older: place(20), newer: null })
  lost.fail.next = new ReadFailure('network'); value = await c.more('older'); assert.deepEqual([value.older, value.whole], [true, false], 'a lost line is no end'); b.close(); c.close()
  const large = room(400, 1, true, () => ({ caption: { stringValue: 'x'.repeat(100000) } })), d = new RoomMedia('v4', dialog, place(399), large.reader, () => {}, () => ++revision, undefined, { older: place(399), newer: null })
  value = await d.more('older'); for (let i = 0; i < 9 && value.older; i++) value = await d.more('older'); assert.deepEqual([value.older, value.whole], [false, false], 'stopped for its size, not at the end'); d.close()
})

test('G387-17 a window that holds the whole room needs no read for it; a viewer of one message has no room to count', async () => {
  const { stripWhole } = (await import('../../src/shared/media-strip')) as unknown as { stripWhole(held: readonly unknown[], ends: Ends, read: { whole: boolean } | null): boolean }
  assert.equal(stripWhole([{}], { older: null, newer: null }, null), true); assert.equal(stripWhole([], { older: null, newer: null }, null), false)
  assert.equal(stripWhole([{}], { older: place(3), newer: null }, null), false, 'not read yet')
  assert.equal(stripWhole([{}], { older: place(3), newer: null }, { whole: false }), false); assert.equal(stripWhole([{}], { older: place(3), newer: null }, { whole: true }), true)
})
