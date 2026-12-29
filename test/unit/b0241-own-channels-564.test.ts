// #564 (contracts/564-596-channel-identity.md): a channel that does not name who runs it has its own id where the owner's account stood. What Firestore
// gives and takes passes one door (network/own-channels.ts), so its owner sees and does here what they did before, and everybody else sees the channel.
import assert from 'node:assert/strict'
import { mock, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { FakeFirestore, later, openAccount, type Opened, type Waits } from './fake-firestore'
import { inOwnList, OwnChannels, ownChannels, swapFields, swapPlain } from '../../src/main/network/own-channels'
import { document, documents, ReadFailure, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { ChannelCreation } from '../../src/main/accounts/channel-creation'
import { executeChannelCreation, type ChannelCreationCommand } from '../../src/main/storage/channel-creation-table'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'

type Wire = Record<string, any>
const c = 'c1c1c1c1-0000-4000-8000-000000000001', c2 = 'c2c2c2c2-0000-4000-8000-000000000002', room = `channel_discuss_${c}`, them = 'their-uid'
const s = (value: string): Wire => ({ stringValue: value }), list = (...ids: string[]): Wire => ({ arrayValue: { values: ids.map(s) } }), map = (fields: Wire): Wire => ({ mapValue: { fields } })
const when = (ms: number): Wire => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: 0 } }), start = Date.now() - 86_400_000
const raw = (path: string, fields: Wire, at = start): FirestoreDocument => ({ name: `${documents}/${path}`, updateTime: { seconds: String(Math.floor(at / 1000)), nanos: 0 }, fields }) as unknown as FirestoreDocument
const ownedRow = (uid: string, id: string): FirestoreDocument => raw(`users/${uid}/ownedChannels/${id}`, { discussionChatId: s(`channel_discuss_${id}`), createdAt: when(start) })
const channel = (id: string, owner: string, more: Wire = {}): Wire => ({ id: s(id), name: s('Sea'), description: s(''), type: s('public'), isPublic: { booleanValue: true }, joinPolicy: s('open'), chatMode: s('discussion'),
  ownerId: s(owner), photoURL: s(''), coverURL: s(''), tags: list(), subscriberCount: { integerValue: '1' }, postCount: { integerValue: '0' }, createdAt: when(start), discussionChatId: s(`channel_discuss_${id}`), ...more })
// One account's door with the channel moved, as after a start.
function mine(uid: string, moved = true): OwnChannels {
  const own = new OwnChannels(uid); own.listed([ownedRow(uid, c)])
  own.learn(raw(`channels/${c}`, channel(c, moved ? c : uid))); own.learn(raw(`chats/${room}`, { createdBy: s(moved ? c : uid) }))
  return own
}

test('one id for another: people, maps and lists, never the channel itself nor what was written', () => {
  const from = { senderId: s(c), channelId: s(c), id: s(c), text: s(c), forwardedFromChannelId: s(c), storyId: s(c), originalOwnerId: s(c), participantUids: list(c, them), reactions: map({ like: list(c, 'me') }),
    unreadCounts: map({ [c]: { integerValue: '3' }, me: { integerValue: '9' }, [them]: { integerValue: '1' } }) }
  const to = swapFields(from, c, 'me') as Wire
  assert.deepEqual(to, { ...from, senderId: s('me'), participantUids: list('me', them), reactions: map({ like: list('me') }), unreadCounts: map({ me: { integerValue: '3' }, [them]: { integerValue: '1' } }) })
  assert.equal(swapFields(to, 'nobody', 'me'), to)
  assert.deepEqual(swapPlain({ senderId: c, chatId: room, channelId: c, reactions: { a: [c, them] }, text: c }, '', c, 'me'), { senderId: 'me', chatId: room, channelId: c, reactions: { a: ['me', them] }, text: c })
})

test('a document of mine is read as mine; of an unmoved channel, of a channel I follow, of a story — as it is', () => {
  const own = mine('me'), message = raw(`chats/${room}/messages/m1`, { senderId: s(c), text: s('hi') })
  assert.deepEqual(own.take(message).fields.senderId, s('me'))
  assert.deepEqual(own.take(raw(`channelInquiries/${c}_${them}`, { channelOwnerId: s(c), subscriberUid: s(them) })).fields.channelOwnerId, s('me'))
  const story = raw(`channels/${c}/stories/s1`, { authorId: s('me'), channelId: s(c), seen: list(c) }); assert.equal(own.take(story), story)
  const other = raw(`chats/channel_discuss_${c2}/messages/m1`, { senderId: s(c2) }); assert.equal(own.take(other), other)
  const before = mine('me', false), post = raw(`channels/${c}/posts/p1`, { authorId: s('me') }); assert.equal(before.take(post), post)
  assert.equal(own.unsure(message), false); const fresh = new OwnChannels('me'); fresh.learn(raw(`chats/${room}`, { createdBy: s(c) })); assert.equal(fresh.unsure(message), true)
})

test('what I write in it names the channel; a post has who wrote it beside it; the channel takes no list of accounts', () => {
  const own = mine('me'), update = (path: string, fields: Wire, more: Wire = {}): Wire => ({ update: { name: `${documents}/${path}`, fields }, ...more })
  const { writes, extra } = own.outgoing([
    update(`channels/${c}/posts/p1`, { authorId: s('me'), text: s('me') }, { currentDocument: { exists: false } }),
    update(`chats/${room}`, { lastReadAt: map({ me: when(start) }) }, { updateMask: { fieldPaths: ['lastReadAt.me'] } }),
    update(`chats/${room}/watchers/me`, { uid: s('me') }),
    update(`channels/${c}`, { adminIds: list('a'), ownerInfo: map({}), name: s('Sky') }, { updateMask: { fieldPaths: ['adminIds', 'ownerInfo.displayName', 'name'] } }),
    update(`channels/${c}/posts/p1`, {}, { updateMask: { fieldPaths: [] }, updateTransforms: [{ fieldPath: 'likedBy', appendMissingElements: { values: [s('me')] } }] }),
    update('users/me', { displayName: s('me') })
  ])
  assert.equal(extra, 1); assert.equal(writes.length, 7)
  assert.deepEqual(writes[0]!.update.fields, { authorId: s(c), text: s('me') })
  assert.deepEqual(writes[6], { update: { name: `${documents}/channels/${c}/posts/p1/writer/author`, fields: { uid: s('me') } }, currentDocument: { exists: false } })
  assert.deepEqual([Object.keys(writes[1]!.update.fields.lastReadAt.mapValue.fields), writes[1]!.updateMask.fieldPaths], [[c], [`lastReadAt.\`${c}\``]])
  assert.deepEqual([writes[2]!.update.name.split('/').at(-1), writes[2]!.update.fields.uid], [c, s(c)])
  assert.deepEqual([Object.keys(writes[3]!.update.fields), writes[3]!.updateMask.fieldPaths], [['name'], ['name']])
  assert.deepEqual(writes[4]!.updateTransforms[0].appendMissingElements.values, [s(c)])
  assert.deepEqual(writes[5]!.update.fields.displayName, s('me'))
  // Its admin (it is not mine): only a post's own words change; an unmoved channel's take nothing.
  const admin = new OwnChannels('ad'); admin.listed([]); admin.learn(raw(`channels/${c}`, channel(c, c)))
  const post = update(`channels/${c}/posts/p2`, { authorId: s('ad') }, { currentDocument: { exists: false } }), like = update(`channels/${c}/posts/p2`, { likedBy: list('ad') })
  const by = admin.outgoing([post, like]); assert.deepEqual([by.extra, by.writes[0]!.update.fields.authorId, by.writes[1], by.writes[2]!.update.fields.uid], [1, s(c), like, s('ad')])
  assert.deepEqual(mine('me', false).outgoing([post, like]), { writes: [post, like], extra: 0 })
  // Who a deletion names: the channel for the owner and for an admin who took away another's, me for my own.
  assert.deepEqual([own.revoker(room, 'me'), own.revoker(room, them), admin.revoker(room, 'ad')], [c, c, 'ad'])
  const adminIn = new OwnChannels('ad'); adminIn.listed([]); adminIn.learn(raw(`chats/${room}`, { createdBy: s(c) })); assert.deepEqual([adminIn.revoker(room, them), adminIn.revoker(room, 'ad'), adminIn.revoker('g1', them)], [c, 'ad', 'ad'])
  assert.deepEqual([own.file(`chats/${room}`), own.file('chats/g1'), admin.file(`channels/${c}`)], [{ ownerUid: c, asChannel: c }, { ownerUid: 'me' }, { ownerUid: 'ad' }])
  assert.equal(own.path(`${documents}/chats/${room}/messages/m1/pollVotes/me`), `${documents}/chats/${room}/messages/m1/pollVotes/${c}`)
  assert.equal(own.path(`${documents}/chats/g1/messages/m1/pollVotes/me`), `${documents}/chats/g1/messages/m1/pollVotes/me`)
})

test('the socket: my words and reactions are mine; not told yet whose — it is read again', () => {
  const own = mine('me')
  assert.deepEqual(own.event({ chatId: room, senderId: c, text: 'x' }), { chatId: room, senderId: 'me', text: 'x' })
  assert.deepEqual(own.event({ chatId: room, messageId: 'm', reactions: { a: [c] } }), { chatId: room, messageId: 'm', reactions: { a: ['me'] } })
  assert.deepEqual(own.said(`chats/${room}`, { actorUid: 'me', reactions: { a: [c] } }), { actorUid: 'me', reactions: { a: ['me'] } })
  const body = { chatId: 'g1', senderId: them }; assert.equal(own.event(body), body)
  const fresh = new OwnChannels('me'); assert.equal(fresh.event({ chatId: room, senderId: c }), null); const theirs = { chatId: room, senderId: them }; assert.equal(fresh.event(theirs), theirs)
})

const quick: Waits = { documents: 5, current: 10, resumed: 5, push: 5, query: 5 }
let count = 0
function server(uid = `me-${++count}`): FakeFirestore { return new FakeFirestore(uid, quick) }
const until = async (told: () => boolean, ms = 4000): Promise<void> => { const end = Date.now() + ms; while (!told() && Date.now() < end) await later(10); assert.equal(told(), true) }
function discussion(from: FakeFirestore, owner: string, unread = 0): void {
  from.put(room, 'd1', start, owner, 'mine'); from.put(room, 'd2', start + 1000, them, 'theirs')
  from.room(room, them, { kind: 'group', fields: { name: s('Sea'), channelId: s(c), isChannelDiscussion: { booleanValue: true }, createdBy: s(owner), participantUids: list(owner, them),
    participantInfo: map({ [owner]: map({ displayName: s('Sea') }), [them]: map({ displayName: s('Ann') }) }), unreadCounts: map({ [owner]: { integerValue: String(unread) } }) } })
}
const reads = (account: Opened) => ({ row: () => account.session.contextDialog(room), channels: () => account.session.channels.snapshot.items.map(item => [item.id, item.owned]) })

test('the whole account: my channel, its discussion, my words and what is unread are as before the move', async () => {
  for (const moved of [false, true]) {
    const from = server(), me = from.self, owner = moved ? c : me
    from.docs.set(ownedRow(me, c).name, ownedRow(me, c)); from.doc(`channels/${c}`, channel(c, owner, moved ? {} : { adminIds: list() }), start); discussion(from, owner, 1)
    const account = await openAccount(from), see = reads(account); account.session.channels.setVisible(true, false)
    try {
      await until(() => Boolean(see.row()) && see.channels().length > 0)
      assert.deepEqual([see.row()!.unreadCount, see.row()!.participantUids.includes(me), see.row()!.participantUids.includes(c)], [1, true, false], `moved ${moved}`)
      assert.deepEqual(see.channels(), [[c, true]])
      await account.session.history(room); await until(() => account.shown.get(room)?.messages.length === 2)
      assert.deepEqual(account.shown.get(room)!.messages.map(message => message.senderId).sort(), [me, them].sort())
    } finally { await account.close() }
  }
})

test('moved while the app is open: nothing leaves the lists', async () => {
  const from = server(), me = from.self
  from.docs.set(ownedRow(me, c).name, ownedRow(me, c)); from.doc(`channels/${c}`, channel(c, me, { adminIds: list() }), start); discussion(from, me)
  const account = await openAccount(from), see = reads(account); account.session.channels.setVisible(true, false)
  try {
    await until(() => Boolean(see.row()) && see.channels().length > 0)
    let gone = 0; const watch = setInterval(() => { if (!see.row() || !see.channels().length) gone++ }, 2)
    from.messages.delete(room); discussion(from, c); from.publish(); await later(150)
    from.doc(`channels/${c}`, channel(c, c), Date.now()); from.publish(); await later(300); clearInterval(watch)
    assert.equal(gone, 0); assert.deepEqual([see.channels(), see.row()!.participantUids.includes(me)], [[[c, true]], true])
  } finally { await account.close() }
})

test('a server that knows no such list, and a channel I only follow: as before', async () => {
  const from = server(), me = from.self
  from.denied.add('ownedChannels'); from.doc(`channels/${c}`, channel(c, me), start); discussion(from, me)
  const account = await openAccount(from), see = reads(account); account.session.channels.setVisible(true, false)
  try { await until(() => Boolean(see.row()) && see.channels().length > 0); assert.deepEqual([see.channels(), ownChannels(me).known, ownChannels(me).owns(c)], [[[c, true]], true, false]) } finally { await account.close() }
})

const readerOf = (from: FakeFirestore, uid = from.self): FirestoreReader => {
  const reader = new FirestoreReader({ uid, signal: new AbortController().signal, authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Date.now() + 3600000 }) } as never)
  ;(reader as unknown as { client: unknown }).client = from.client(); return reader
}
test('a list that was refused is asked for again: in an hour, and when the line is back — not twice in a minute; the rules given meanwhile, the channel is mine', () => {
  const from = server(), me = from.self, end = new AbortController(), reader = new FirestoreReader({ uid: me, signal: end.signal, authorize: async () => { throw new Error('no line') } } as never)
  const asked: { snapshot(rows: Map<string, FirestoreDocument>): void; state(state: string): void }[] = [], waiting = (reader as unknown as { waiting: Set<() => void> }).waiting
  const back = (): void => { const all = [...waiting]; waiting.clear(); for (const wake of all) wake() }
  ;(reader as unknown as { watch: unknown }).watch = (_query: unknown, _signal: unknown, events: never) => { asked.push(events) }
  mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() })
  try {
    reader.listOwnChannels(end.signal); asked[0]!.state('error'); assert.deepEqual([asked.length, ownChannels(me).known, ownChannels(me).owns(c)], [1, true, false])
    back(); assert.equal(asked.length, 1); mock.timers.tick(61_000); back(); assert.equal(asked.length, 2)
    asked[1]!.state('error'); mock.timers.tick(3_599_000); assert.equal(asked.length, 2); mock.timers.tick(1_001); assert.equal(asked.length, 3); back(); assert.equal(asked.length, 3, 'one at a time')
    asked[2]!.snapshot(new Map([['a', ownedRow(me, c)]])); assert.equal(ownChannels(me).owns(c), true)
    asked[2]!.state('error'); assert.equal(ownChannels(me).owns(c), true, 'what was told stays'); end.abort(); mock.timers.tick(7_200_000); back(); assert.equal(asked.length, 3)
  } finally { mock.timers.reset(); reader.close() }
})
test('one read at the start waits until it is known whose the channel is, and says so when it never is', async () => {
  const from = server(), reader = readerOf(from); from.doc(`channels/${c}`, channel(c, c), start)
  try {
    let said: FirestoreDocument | null = null; const asked = reader.getDocument(`${documents}/channels/${c}`, new AbortController().signal).then(doc => { said = doc })
    await later(120); assert.equal(said, null); ownChannels(from.self).listed([ownedRow(from.self, c)]); await asked
    assert.deepEqual(said!.fields.ownerId, s(from.self)); assert.equal(inOwnList('channels', said!, from.self), true)
    await assert.rejects(new OwnChannels('nobody').ready(new AbortController().signal, 20), (error: unknown) => error instanceof ReadFailure && error.code === 'network')
  } finally { reader.close() }
})

test('a write refused because the channel was moved a moment ago goes once more as the channel, and only then', async () => {
  const from = server(), own = ownChannels(from.self); own.listed([ownedRow(from.self, c)]); from.doc(`channels/${c}`, channel(c, c), start)
  const like = { update: { name: `${documents}/channels/${c}/posts/p1`, fields: { likedBy: list(from.self) } } }
  const send = (): Promise<[Wire | null, Wire]> => new Promise(done => { own.line(from.client() as never, document).commit({ writes: [like] }, {} as never, { deadline: new Date() }, (error, response) => done([error as Wire | null, response])) })
  from.judge = writes => JSON.stringify(writes).includes(from.self) ? 7 : 0
  const [error, answer] = await send(); assert.equal(error, null); assert.equal(answer.writeResults.length, 1)
  assert.deepEqual(from.commits.map(commit => commit.writes[0].update.fields.likedBy), [list(from.self), list(c)])
  from.judge = () => 7; from.commits.length = 0; assert.equal((await send())[0]!.code, 7); assert.equal(from.commits.length, 1)
})

test('#1214 an invitation to a moved channel names the channel, to another its owner; moved a moment ago, it goes once more', async () => {
  const invite = (uid: string): Wire => ({ update: { name: `${documents}/channelInvites/Ab3dEf`, fields: { channelId: s(c), creatorId: s(uid), usedCount: { integerValue: '0' }, requiresApproval: { booleanValue: true } } }, currentDocument: { exists: false } })
  const made = mine('me').outgoing([invite('me')]); assert.deepEqual(made, { writes: [invite(c)], extra: 0 })
  assert.deepEqual(mine('me', false).outgoing([invite('me')]).writes, [invite('me')]); assert.deepEqual(new OwnChannels('me').outgoing([invite('me')]).writes, [invite('me')])
  const from = server(), own = ownChannels(from.self); own.listed([ownedRow(from.self, c)]); from.doc(`channels/${c}`, channel(c, c), start); from.judge = writes => JSON.stringify(writes).includes(from.self) ? 7 : 0
  const error = await new Promise(done => { own.line(from.client() as never, document).commit({ writes: [invite(from.self)] }, {} as never, { deadline: new Date() }, failed => done(failed)) })
  assert.equal(error, null); assert.deepEqual(from.commits.map(commit => commit.writes[0].update.fields.creatorId), [s(from.self), s(c)])
})

const owner = { ownerId: '', profileVersion: '1:0', ownerInfo: { userId: 'me', displayName: 'Me', photoURL: '', publicKey: '' } }
function creation(uid: string, answers: Array<Wire | Error>, on = true) {
  const db = new Database(':memory:'); db.exec('CREATE TABLE channel_creations(id TEXT PRIMARY KEY,payload TEXT,state TEXT NOT NULL)')
  const asked: Wire[] = [], state = { on, line: true }
  const make = (): ChannelCreation => new ChannelCreation(uid, { signal: new AbortController().signal } as never, network => { if (network && !state.line) throw new Error('offline') }, () => ({ ...owner, ownerId: uid }),
    async <T>(command: ChannelCreationCommand, validate: () => void) => { validate(); return executeChannelCreation(db, command, uid) as T }, () => {}, async () => state.on,
    (async (_auth: unknown, name: string, data: Wire) => { assert.equal(name, 'createMorseChannel'); asked.push(data); const answer = answers.shift()!; if (answer instanceof Error) throw answer; return answer }) as never)
  return { make, asked, state, kept: () => executeChannelCreation(db, { kind: 'channel-creation-read' }, uid) }
}
const id = (n: number): string => `aaaaaaaa-0000-4000-8000-00000000000${n}`, lost = (): Error => new MorseCallableFailure('unknown', 'UNKNOWN', '', 'ECONNRESET')
const made = (uid: string, created = true): Wire => ({ channelId: c2, discussionChatId: `channel_discuss_${c2}`, ownerId: uid, created })

test('a new channel: an answer that never came is asked for again under one request, also after a restart and with other words', async () => {
  const uid = `new-${++count}`, r = creation(uid, [lost(), lost(), made(c2, false), made(c2)]), first = r.make()
  await assert.rejects(first.make({ id: id(1), name: 'Sea', description: '' }), /연결/)
  await assert.rejects(first.make({ id: id(2), name: 'Sea', description: '' }), /연결/)
  const second = r.make(); r.state.on = false
  assert.deepEqual(await second.make({ id: id(3), name: 'Sky', description: '' }), { channelId: c2, earlier: true })
  assert.deepEqual(r.asked.map(item => item.requestId), [id(1), id(1), id(1)]); assert.equal(r.kept(), null)
  assert.deepEqual([ownChannels(uid).owns(c2), ownChannels(uid).inChannel(c2)], [true, c2])
  r.state.on = true; assert.deepEqual(await second.make({ id: id(4), name: 'Air', description: '' }), { channelId: c2, earlier: false }); assert.equal(r.asked[3]!.requestId, id(4))
})

test('a new channel the way before: the switch is off, or the server has no such command; refused and offline', async () => {
  const uid = `old-${++count}`, off = creation(uid, [], false); assert.equal(await off.make().make({ id: id(1), name: 'Sea', description: '' }), null); assert.equal(off.asked.length, 0)
  const none = creation(uid, [new MorseCallableFailure('unknown', 'UNKNOWN', '', 'no-function')]); assert.equal(await none.make().make({ id: id(1), name: 'Sea', description: '' }), null); assert.equal(none.kept(), null)
  const refused = creation(uid, [new MorseCallableFailure('answered', 'INVALID_ARGUMENT'), made(uid)]), one = refused.make()
  await assert.rejects(one.make({ id: id(1), name: 'Sea', description: '' }), /이름을 확인/); assert.equal(refused.kept(), null)
  assert.equal((await one.make({ id: id(2), name: 'Sea', description: '' }))!.channelId, c2); assert.equal(refused.asked[1]!.requestId, id(2)); assert.equal(ownChannels(uid).inChannel(c2), uid)
  const away = creation(uid, []); away.state.line = false; await assert.rejects(away.make().make({ id: id(1), name: 'Sea', description: '' }), /offline/); assert.deepEqual([away.asked.length, away.kept()], [0, null])
})
