import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { afterEach, mock, test } from 'node:test'
import { ChannelsSession } from '../../src/main/accounts/channels'
import { ChannelComments } from '../../src/main/accounts/channel-comments'
import { ChannelPublicPreview } from '../../src/main/accounts/channel-public-preview'
import { FirstList, firstListWait } from '../../src/main/accounts/first-list'
import { InquiryRows } from '../../src/main/accounts/inquiry-rows'
import { channelPostRevision } from '../../src/main/media/channel-post-media-document'
import type { FirestoreReader, ReadCredentials } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #811 and the lists beside it (reports/desktop/2026-12-24-own-channel-row-start.md): the inquiry rows came in after the chat list and moved the rows below
// them, and a channel's comments, subscribers, admins, join requests and join state each started a Listen stream of its own (≈1.7 s), as its posts did
// before 120278197. They are asked on the stream already open (≈0.35 s), and the first list has the inquiry rows in it.
const credentials: ReadCredentials = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 3600000 }) }
const at = { seconds: '1790121600', nanos: 0 }, uid = 'me', root = `${documents}/channels/mine`
const doc = (name: string, fields: Record<string, unknown> = {}): FirestoreDocument => ({ name, updateTime: at, createTime: at, fields } as unknown as FirestoreDocument)
const channel = (more: Record<string, unknown> = {}): FirestoreDocument => doc(root, { ownerId: { stringValue: uid }, name: { stringValue: '내 채널' }, createdAt: { timestampValue: at }, ...more })
const post = doc(`${root}/posts/p1`, { channelId: { stringValue: 'mine' }, authorId: { stringValue: uid }, text: { stringValue: '글' }, visibility: { stringValue: 'public' }, createdAt: { timestampValue: at },
  likedBy: { arrayValue: { values: [] } }, likeCount: { integerValue: '0' }, commentCount: { integerValue: '1' } })
const comment = doc(`${root}/posts/p1/comments/c1`, { channelId: { stringValue: 'mine' }, postId: { stringValue: 'p1' }, authorId: { stringValue: 'ann' }, authorName: { stringValue: '안나' }, text: { stringValue: '댓글' }, createdAt: { timestampValue: at } })
const tick = () => new Promise(resolve => setImmediate(resolve))
interface Added { targetId: number; documents?: { documents: string[] }; query?: { parent: string; structuredQuery: { from: { collectionId: string }[]; where?: { fieldFilter: { field: { fieldPath: string } } } } } }
class FakeStream extends EventEmitter {
  written: { addTarget?: Added; removeTarget?: number }[] = []
  cancelled = false
  write(item: { addTarget?: Added; removeTarget?: number }): boolean { this.written.push(item); return true }
  cancel(): void { this.cancelled = true }
  answer(match: (target: Added) => boolean, docs: FirestoreDocument[]): void {
    const found = this.written.flatMap(item => item.addTarget ? [item.addTarget] : []).filter(match).at(-1); assert.ok(found, 'asked on this stream')
    for (const item of docs) this.emit('data', { documentChange: { document: item, targetIds: [found.targetId] } })
    this.emit('data', { targetChange: { targetChangeType: 'CURRENT', targetIds: [found.targetId] } })
    this.emit('data', { targetChange: { targetChangeType: 'NO_CHANGE', targetIds: [found.targetId], readTime: at, resumeToken: Buffer.from(`t${found.targetId}`) } })
  }
}
const of = (collection: string) => (target: Added): boolean => target.query?.structuredQuery.from[0]?.collectionId === collection
const names = (name: string) => (target: Added): boolean => Boolean(target.documents?.documents.includes(name))
const byField = (field: string) => (target: Added): boolean => target.query?.structuredQuery.where?.fieldFilter.field.fieldPath === field
// Only the connection under the reader is not the real one.
function connect(owner: unknown): FakeStream[] {
  const streams: FakeStream[] = []
  ;(owner as { reader: { client: unknown } }).reader.client = { listen: () => { const stream = new FakeStream(); streams.push(stream); return stream }, close: () => {}, getChannel: () => ({ getConnectivityState: () => 2 }) }
  return streams
}
const ends: (() => void)[] = []
afterEach(() => { for (const end of ends.splice(0)) end() })

async function openChannel() {
  const session = new ChannelsSession(uid, credentials, () => {}); ends.push(() => session.close())
  session.connection(true); session.setVisible(true); const streams = connect(session); await tick()
  streams[0]!.answer(of('subscriptions'), []); streams[0]!.answer(of('channels'), [channel()]); await tick()
  assert.equal(streams.length, 1)
  return { session, streams, stream: streams[0]! }
}

test('a channel\'s subscribers, admins, join requests and join state are asked on the stream already open', async () => {
  const { session, streams, stream } = await openChannel(), request = { requestId: 'r', channelId: 'mine' }
  const shown = { subscribers: () => session.snapshot.subscribers, admins: () => session.snapshot.admins, joinRequests: () => session.snapshot.joinRequests }
  for (const [list, collection, row] of [['subscribers', 'subscribers', {}], ['admins', 'admins', {}], ['joinRequests', 'joinRequests', { status: { stringValue: 'pending' } }]] as const) {
    session[list].open(request); await tick(); assert.equal(streams.length, 1, list)
    stream.answer(of(collection), [doc(`${root}/${collection}/ann`, row)])
    assert.deepEqual([shown[list]()?.status, shown[list]()?.rows.length], ['ready', 1], list)
  }
  session.membership.open(request); await tick(); assert.equal(streams.length, 1, 'membership')
  stream.answer(names(`${root}/subscribers/${uid}`), [channel()]); assert.deepEqual([session.snapshot.membership?.status, session.snapshot.membership?.info?.owned], ['ready', true])
  // The stream started again — it is every channel's now: what was read stays, as the comments' does.
  stream.emit('error', Object.assign(new Error('gone'), { code: 14 }))
  assert.deepEqual([shown.subscribers()?.status, shown.admins()?.status, shown.joinRequests()?.status, session.snapshot.membership?.status], ['ready', 'ready', 'ready', 'ready'])
  assert.deepEqual([shown.subscribers()?.rows.length, shown.admins()?.rows.length, shown.joinRequests()?.rows.length], [1, 1, 1])
})

test('one list refused ends alone, and one that never answered says it waits', async () => {
  const { session, stream } = await openChannel()
  session.subscribers.open({ requestId: 'r', channelId: 'mine' }); session.admins.open({ requestId: 'a', channelId: 'mine' }); await tick()
  const target = stream.written.flatMap(item => item.addTarget ?? []).find(of('subscribers'))!.targetId
  stream.emit('data', { targetChange: { targetChangeType: 'REMOVE', targetIds: [target], cause: { code: 7, message: 'no' } } })
  assert.equal(session.snapshot.subscribers?.status, 'error'); assert.equal(session.snapshot.status, 'ready'); assert.equal(stream.cancelled, false)
  stream.emit('error', Object.assign(new Error('gone'), { code: 14 })); assert.equal(session.snapshot.admins?.status, 'loading')
})

test('a post\'s comments are asked on the stream its channel is shown by, and leaving them ends only them', async () => {
  const { session, streams, stream } = await openChannel(), reader = (session as unknown as { reader: FirestoreReader }).reader
  const comments = new ChannelComments(uid, credentials, () => ({ reader, post, channel: channel() }), () => {}); ends.unshift(() => comments.clear())
  comments.open({ selectionId: 's', requestId: 'r', channelId: 'mine', postId: 'p1', revision: channelPostRevision(post) }); await tick()
  assert.equal(streams.filter(each => each.written.some(item => item.addTarget && of('comments')(item.addTarget))).length, 1); assert.equal(streams.length, 1)
  stream.answer(of('comments'), [comment]); assert.deepEqual([comments.snapshot?.status, comments.snapshot?.items.length], ['ready', 1])
  // The names of who wrote them are asked there too, and go with them.
  const asked = stream.written.flatMap(item => item.addTarget ?? []), from = asked.findIndex(of('comments')), before = stream.written.length
  comments.dismiss('s'); assert.deepEqual(stream.written.slice(before).map(item => item.removeTarget), asked.slice(from).map(item => item.targetId)); assert.equal(stream.cancelled, false)
})

test('a public channel looked into: the channel, then its posts, on one stream', async () => {
  const preview = new ChannelPublicPreview(uid, credentials, () => true, () => {}, () => {}); ends.push(() => { void preview.close() })
  const begin = preview as unknown as { begin(request: object): void; owner: object }; begin.begin({ requestId: 'r', searchRequestId: null, channelId: 'mine', linkedPostId: null, version: '0:0' })
  const streams = connect(begin.owner); await tick()
  streams[0]!.answer(names(root), [channel({ type: { stringValue: 'public' }, isPublic: { booleanValue: true }, ownerId: { stringValue: 'ann' } })]); assert.equal(preview.snapshot?.status, 'ready', preview.snapshot?.message)
  preview.loadPosts('r'); await tick(); assert.equal(streams.length, 1)
  streams[0]!.answer(of('posts'), [post]); assert.deepEqual([preview.snapshot?.postStatus, preview.snapshot?.posts.length], ['ready', 1])
})

test('the inquiry rooms, one\'s own and one\'s channels\', are asked on one stream, and known when both have answered', async () => {
  let changes = 0; const rows = new InquiryRows(uid, credentials, () => {}, () => { changes++ }); ends.push(() => rows.close())
  rows.resume(); const streams = connect(rows); await tick(); assert.equal(streams.length, 1)
  streams[0]!.answer(byField('subscriberId'), []); assert.equal(rows.known, false); streams[0]!.answer(byField('channelOwnerId'), []); assert.equal(rows.known, true); assert.equal(changes, 2)
  rows.pause(); assert.equal(rows.known, false); assert.equal(streams[0]!.cancelled, true)
})

test('a list shown from nothing waits a moment for the inquiry rows, and no longer than that', () => {
  mock.timers.enable({ apis: ['setTimeout'] }); let whole = false, changed = 0
  try {
    const list = new FirstList(() => whole, () => { changed++ })
    list.listed(); assert.equal(list.held, true); list.answered(); assert.equal(list.held, true, 'not all of it yet')
    whole = true; list.answered(); assert.deepEqual([list.held, changed], [false, 1]); mock.timers.tick(firstListWait); assert.equal(changed, 1)
    // On screen it is never taken off it.
    whole = false; list.listed(); assert.equal(list.held, false)
    // Read again from nothing: held again, and shown without the rest when that is late.
    list.cleared(); list.listed(); assert.equal(list.held, true); mock.timers.tick(firstListWait - 1); assert.equal(list.held, true); mock.timers.tick(1); assert.deepEqual([list.held, changed], [false, 2])
    // The rest first: nothing to wait for. Closed while held: nothing is told.
    list.cleared(); whole = true; list.listed(); assert.equal(list.held, false)
    list.cleared(); whole = false; list.listed(); list.cleared(); mock.timers.tick(firstListWait); assert.deepEqual([list.held, changed], [false, 2])
    assert.ok(firstListWait <= 500)
  } finally { mock.timers.reset() }
})

test('the session asks for the inquiry rooms beside the chats, and the window is given both at once', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), main = readFileSync('src/main/index.ts', 'utf8')
  const refresh = session.slice(session.indexOf('  refresh(): void {'), session.indexOf('  private applyNames('))
  assert.ok(refresh.indexOf('this.inquiryRows.resume()') > 0 && refresh.indexOf('this.inquiryRows.resume()') < refresh.indexOf("observe('chats')"), 'before the chats are read')
  assert.match(session, /new FirstList\(\(\) => this\.clearsKnown && this\.inquiryRows\.known && this\.held\.told, /)
  assert.match(session, /this\.status = 'ready'; this\.message = ''; this\.firstList\.listed\(\)/)
  assert.match(session, /private clearVisible\([^)]*\): void \{[\s\S]{0,900}?this\.firstList\.cleared\(\)\n\s*this\.status = status;/)
  assert.match(session, /this\.inquiryRows\.setMine\(mine\.inquiries\); this\.clearsKnown = true; this\.firstList\.answered\(\)/)
  assert.match(session, /if \(active\(\) && state === 'error' && !this\.clearsKnown\) \{ this\.clearsKnown = true; this\.firstList\.answered\(\)/, 'a refused read is not waited for')
  assert.match(session, /inquiryRowList\(\) \{ return this\.closed \|\| this\.status !== 'ready' \|\| !this\.clearsKnown \? \[\] : this\.inquiryRows\.snapshot\(\) \}/, 'never a room this account took out')
  assert.match(main, /const dialogs = held \? \[\] : active\?\.dialogs\(\) \?\? \[\]/); assert.match(main, /inquiryRows: appLocked \|\| held \|\| !active \? \[\] :/); assert.match(main, /dialogStatus: held \? 'loading' :/)
})
