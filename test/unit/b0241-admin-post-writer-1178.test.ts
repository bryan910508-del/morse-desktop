import './b384-dom-stub'
// #1178 (contracts/564-596-channel-identity.md): in a channel that names nobody every post is by the channel, an admin's own as well. Who wrote it stands beside it
// for the channel's admins alone, and is asked for once: one's own may be changed and deleted, and is not reported.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { ChannelOperations, type ChannelOperationSession } from '../../src/main/accounts/channel-operations'
import { decodeChannelPost } from '../../src/main/accounts/channel-posts'
import { executeChannelOperation, type ChannelOperationCommand } from '../../src/main/storage/channel-operation-table'
import { OwnChannels, ownChannels } from '../../src/main/network/own-channels'
import { documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { desktop } from '../../src/renderer/src/app/store'
import { postSafetyItems } from '../../src/renderer/src/channels/post-menu'
import { openWithWriter } from '../../src/renderer/src/channels/post-writer'

const c = 'moved1', at = `${documents}/channels/${c}`, postPath = (id: string): string => `${at}/posts/${id}`, s = (value: string) => ({ stringValue: value })
const time = { seconds: '1790121600', nanos: 0 }, doc = (name: string, fields: object): FirestoreDocument => ({ name, updateTime: time, fields } as unknown as FirestoreDocument)
const post = (id: string, author = c): FirestoreDocument => doc(postPath(id), { channelId: s(c), authorId: s(author), text: s('글'), visibility: s('public'), createdAt: { timestampValue: time } })
const refusal = (): never => { throw new ReadFailure('permission', 'PERMISSION_DENIED') }

test('asked once: mine is read as mine from then on, another admin\'s and one nobody is named for stay the channel\'s', async () => {
  const own = new OwnChannels('me'), asked: string[] = []; let told = 0; own.subscribe(mine => { if (mine) told++ }); own.listed([]); await Promise.resolve(); told = 0
  const read = async (path: string): Promise<FirestoreDocument | null> => { asked.push(path); return path.includes('/mine/') ? doc(path, { uid: s('me') }) : path.includes('/other/') ? doc(path, { uid: s('them') }) : null }
  assert.equal(own.asMe(post('mine')).fields.authorId!.stringValue, c)
  for (const [id, mine] of [['mine', true], ['mine', true], ['other', false], ['other', false], ['old', false], ['old', false]] as const) assert.equal(await own.writes(postPath(id), false, read), mine)
  await Promise.resolve(); assert.deepEqual([asked.map(path => path.split('/').slice(-3).join('/')), told], [['mine/writer/author', 'other/writer/author', 'old/writer/author'], 1])
  assert.deepEqual(['mine', 'other', 'old'].map(id => own.asMe(post(id)).fields.authorId!.stringValue), ['me', c, c])
  const shown = decodeChannelPost(own.asMe(post('mine')), c, 'member', 'me'), other = decodeChannelPost(post('other'), c, 'member', 'me'), plain = decodeChannelPost(post('p', 'them'), c, 'member', 'me')
  assert.deepEqual([[shown.own, shown.byChannel], [other.own, other.byChannel], [plain.own, plain.byChannel]], [[true, undefined], [false, true], [false, undefined]])
})

test('refused, the channel is not asked again until I am an admin there; a line that is away has said nothing', async () => {
  const own = new OwnChannels('me'); let asked = 0; own.listed([])
  const no = async (): Promise<never> => { asked++; return refusal() }, yes = async (path: string): Promise<FirestoreDocument> => { asked++; return doc(path, { uid: s('me') }) }
  assert.equal(await own.writes(postPath('a'), false, no), false); assert.equal(await own.writes(postPath('b'), false, no), false); assert.equal(asked, 1)
  assert.equal(await own.writes(postPath('a'), true, yes), true); assert.equal(await own.writes(postPath('b'), false, yes), true); assert.equal(asked, 3)
  await assert.rejects(own.writes(postPath('c'), false, async () => { throw new ReadFailure('network') })); assert.equal(await own.writes(postPath('c'), false, yes), true)
})

test('a post made here is mine without asking', async () => {
  const own = new OwnChannels('me'); own.listed([]); own.learn(doc(at, { ownerId: s(c), name: s('Sea') }))
  const line = own.line({ commit: (_request: unknown, _meta: unknown, _options: unknown, back: (error: null, answer: object) => void) => { back(null, { writeResults: [{}, {}], commitTime: time }); return { cancel: () => {} } }, getDocument: () => { throw new Error('asked') } } as never, raw => raw as never)
  await new Promise<void>(resolve => { line.commit({ writes: [{ update: { name: postPath('new'), fields: { authorId: s('me') } }, currentDocument: { exists: false } }] }, null as never, { deadline: new Date() }, () => resolve()) })
  assert.equal(await own.writes(postPath('new'), false, async () => { throw new Error('asked') }), true); assert.equal(own.asMe(post('new')).fields.authorId!.stringValue, 'me')
})

const turn = (ms = 30): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
test('the queue: my own post is changed and deleted by an admin who may delete no other, a later start as well; another\'s is refused', async () => {
  for (const [uid, writer, wanted] of [['admin1', 'admin1', ['text', 'remove-post']], ['admin2', 'them', []], ['admin3', null, []]] as const) {
    ownChannels(uid).listed([])
    const docs = new Map<string, FirestoreDocument>([[at, doc(at, { ownerId: s(c), name: s('Sea') })], [postPath('p'), post('p')], [`${at}/admins/${uid}`, doc(`${at}/admins/${uid}`, { userId: s(uid), permissions: { mapValue: { fields: { canPostMessages: { booleanValue: true } } } } })]])
    if (writer) docs.set(`${postPath('p')}/writer/author`, doc(`${postPath('p')}/writer/author`, { uid: s(writer) }))
    const writes: string[] = []
    const session = (): ChannelOperationSession => ({ read: async path => docs.get(path) ?? null, like: async () => {}, text: async () => { writes.push('text') }, removePost: async () => { writes.push('remove-post') }, removeComment: async () => {}, close: () => {} })
    const db = new Database(':memory:')
    db.exec('CREATE TABLE channel_operations (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT \'\', created_at INTEGER NOT NULL)')
    const queue = new ChannelOperations(uid, { signal: new AbortController().signal } as never, () => {}, async <T>(command: ChannelOperationCommand) => executeChannelOperation(db, command) as T, () => {}, () => {}, session, 0, () => {})
    await queue.load(); await queue.enqueue({ kind: 'post-text', id: crypto.randomUUID(), channelId: c, postId: 'p', original: '글', text: '고친 글' }); await turn()
    await queue.enqueue({ kind: 'post-delete', id: crypto.randomUUID(), channelId: c, postId: 'p' }); await turn()
    assert.deepEqual(writes, wanted, String(writer))
  }
})

const value = Object.getOwnPropertyDescriptor(desktop, 'value'), page = window as unknown as { morse: unknown }
afterEach(() => { if (value) Object.defineProperty(desktop, 'value', value); else delete (desktop as { value?: unknown }).value })
test('the menu: one\'s own and a named post at once, a channel\'s post after the answer — once, and not over another screen; my own is not reported', async () => {
  let locked = false; Object.defineProperty(desktop, 'value', { configurable: true, get: () => ({ activeAccountUid: 'me', appLock: { locked }, channels: { items: [{ id: c, status: 'ready', owned: false }] } }) })
  const answers: ((own: boolean) => void)[] = [], opened: boolean[] = [], open = (own: boolean): void => { opened.push(own) }
  page.morse = { wroteChannelPost: () => new Promise<boolean>(resolve => { answers.push(resolve) }) }
  openWithWriter('me', c, { id: 'a', own: true }, open); openWithWriter('me', c, { id: 'a', own: false }, open); assert.deepEqual([opened, answers.length], [[true, false], 0])
  openWithWriter('me', c, { id: 'a', own: false, byChannel: true }, open); openWithWriter('me', c, { id: 'a', own: false, byChannel: true }, open); assert.deepEqual([opened.length, answers.length], [2, 1])
  answers[0]!(true); await turn(1); assert.deepEqual(opened, [true, false, true])
  openWithWriter('me', c, { id: 'b', own: false, byChannel: true }, open); locked = true; answers[1]!(true); await turn(1); assert.equal(opened.length, 3)
  locked = false
  const names = (own: boolean): number => postSafetyItems('me', { id: c, name: 'Sea' }, { id: 'a', own }).length
  assert.deepEqual([names(true), names(false)], [1, 2])
})
