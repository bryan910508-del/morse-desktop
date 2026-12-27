import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { KeptHistory } from '../../src/main/accounts/kept-histories'
import { AheadQueue, renewed } from '../../src/main/accounts/rooms-ahead'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { HistorySnapshot } from '../../src/shared/model'
import { enter, FakeFirestore, later, openAccount, type Opened, type Waits } from './fake-firestore'

// #989 (user 12-26 03:01 «채팅이 와서 채팅방 클릭해서 열면 새로온 메시지가 바로 안보이고 몇초 있다가 생긴다»): a message that comes to a
// room that is closed was read only once the room was opened. tdesktop's closed History takes every new message as it
// comes and draws it in the frame the room opens (history_widget.cpp showHistory → historyLoaded). Now the room's new
// messages are read as they come and put with what is kept of it, so the room opens on them.
const me = 'me-uid', peer = 'peer-uid', other = 'other-uid'
const quick: Waits = { documents: 60, current: 150, resumed: 60, push: 20, query: 60 }
const start = Date.now() - 3600_000, read = start + 199_000
const rooms = (server: FakeFirestore, unread = 0): void => {
  for (let i = 0; i < 200; i++) server.put('a', `a${i}`, start + i * 1000, i % 2 ? peer : me)
  for (let i = 0; i < unread; i++) server.put('a', `n${i}`, start + 300_000 + i * 1000, peer)
  for (let i = 0; i < 5; i++) server.put('b', `b${i}`, start + 100_000 + i * 1000, other)
  server.room('a', peer, { unread, read }); server.room('b', other, { read: start + 200_000 })
}
// One message to room a, as it reaches this device: the socket's word, then the room's row.
const comes = (account: Opened, id: string, unread: number, at = Date.now()): void => {
  account.server.put('a', id, at, peer); account.server.publish()
  account.session.notificationHint({ chatId: 'a', id })
  account.server.room('a', peer, { unread, read }); account.server.publish()
}
const ids = (snapshot: HistorySnapshot): string[] => snapshot.messages.map(message => message.id)
// The pages listened to; a banner reads its own message by a query.
const pagesOf = (server: FakeFirestore, chatId?: string) => server.asked.filter(ask => ask.how !== 'query' && (!chatId || ask.chatId === chatId))

test('#989 a room left and opened again after a message came shows it at once, with its first unread decided', async () => {
  const server = new FakeFirestore(me, quick); rooms(server)
  const account = await openAccount(server)
  try {
    await account.session.history('a'); await later(300); account.session.closeHistory('a')
    comes(account, 'n0', 1); await later(1200)
    const page = await account.session.history('a')
    assert.equal(page.status, 'ready'); assert.equal(ids(page).at(-1), 'n0', 'the first page the window gets has it')
    assert.equal(page.keptStale, undefined, 'and the window decides on it at once')
    assert.equal(server.commits.length, 0, 'nothing is written: a room read ahead is not a room read')
  } finally { await account.close() }
})

test('#989 a room not opened in this run shows the message that came at once', async () => {
  const server = new FakeFirestore(me, quick); rooms(server)
  const account = await openAccount(server)
  try {
    comes(account, 'n0', 1); await later(1200)
    const page = await account.session.history('a')
    assert.equal(page.status, 'ready'); assert.equal(ids(page).at(-1), 'n0'); assert.equal(page.keptStale, undefined)
    assert.equal(pagesOf(server, 'a')[0]!.limit, 31, 'a first page of thirty')
  } finally { await account.close() }
})

test('#989 a room with a hundred unread opens at its first unread at once', async () => {
  const server = new FakeFirestore(me, { ...quick, resumed: 400, current: 900, documents: 400, query: 350 }); rooms(server, 99)
  const account = await openAccount(server)
  try {
    comes(account, 'n99', 100); await later(4000)
    const opened = await enter(account, 'a', 'n0')
    assert.ok(opened.ms < 200, `opened in ${opened.ms} ms`)
  } finally { await account.close() }
})

test('#989 many messages in a moment are read together, and one room at a time', async () => {
  const server = new FakeFirestore(me, quick); rooms(server)
  const account = await openAccount(server)
  try {
    await account.session.history('a'); await later(300); account.session.closeHistory('a')
    const before = server.asked.length
    for (let i = 0; i < 8; i++) { comes(account, `n${i}`, i + 1); if (i === 3) { server.put('b', 'late', Date.now(), other); server.room('b', other, { unread: 1, read: start + 200_000 }); server.publish(); account.session.notificationHint({ chatId: 'b', id: 'late' }) } await later(40) }
    await later(1500)
    const asked = server.asked.slice(before).filter(ask => ask.how !== 'query'), a = asked.filter(ask => ask.chatId === 'a')
    assert.ok(a.length >= 1 && a.length <= 3, `${a.length} reads for eight messages`)
    for (let i = 1; i < a.length; i++) assert.ok(a[i]!.at - a[i - 1]!.at >= 480, 'half a second between two of one room')
    // Each room's read ends before the next begins (a resumed page takes 60 ms here, a fresh one 150).
    for (let i = 1; i < asked.length; i++) assert.ok(asked[i]!.at - asked[i - 1]!.at >= (asked[i - 1]!.how === 'fresh' ? 140 : 50), 'one at a time')
    const page = await account.session.history('a')
    assert.deepEqual(ids(page).slice(-8), Array.from({ length: 8 }, (_, i) => `n${i}`)); assert.equal(page.keptStale, undefined)
    account.session.closeHistory('a')
    assert.equal(ids(await account.session.history('b')).at(-1), 'late')
  } finally { await account.close() }
})

test('#989 what waited while the app was away is there once the list has come, the first fifteen rooms only (#1167)', async () => {
  const server = new FakeFirestore(me, quick)
  for (let room = 0; room < 18; room++) { for (let i = 0; i < 3; i++) server.put(`r${room}`, `r${room}m${i}`, start + (20 - room) * 60_000 + i * 1000, peer); server.room(`r${room}`, peer, { unread: 1, read: start + (20 - room) * 60_000 + 1000 }) }
  const account = await openAccount(server)
  try {
    await later(3900)
    assert.deepEqual([...new Set(server.asked.filter(ask => ask.how === 'fresh').map(ask => ask.chatId))].sort(), Array.from({ length: 15 }, (_, i) => `r${i}`).sort())
    assert.equal(ids(await account.session.history('r7')).at(-1), 'r7m2')
  } finally { await account.close() }
})

test('#989 the line gone after the message came: the room still opens on it', async () => {
  const server = new FakeFirestore(me, quick); rooms(server)
  const account = await openAccount(server)
  try {
    comes(account, 'n0', 1); await later(1000)
    server.away = true; server.drop()
    const page = await account.session.history('a')
    assert.equal(page.status, 'ready'); assert.equal(ids(page).at(-1), 'n0')
  } finally { await account.close() }
})

test('#989 a secret chat, a locked app, another account in the window and a room this account left are not read ahead', async () => {
  const server = new FakeFirestore(me, quick); rooms(server)
  server.put('s', 's0', start, peer); server.room('s', peer, { kind: 'secret', unread: 1 })
  let inWindow = false
  const account = await openAccount(server, { inWindow: () => inWindow })
  try {
    comes(account, 'n0', 1); await later(700)
    assert.equal(pagesOf(server).length, 0, 'not of an account the window does not show')
    inWindow = true; account.session.enterWindow(); await later(700)
    assert.deepEqual([...new Set(pagesOf(server).map(ask => ask.chatId))].sort(), ['a', 'b'], 'its rooms once it comes to the window, and never the secret one')
    account.session.setLocked(true); const before = pagesOf(server).length
    comes(account, 'n1', 2); await later(700)
    assert.equal(pagesOf(server).length, before, 'nothing under the lock')
    account.session.setLocked(false); await later(900)
    assert.equal(ids(await account.session.history('a')).at(-1), 'n1', 'read again once it is open')
    account.session.closeHistory('a')
    server.rooms.delete('a'); server.publish(); await later(200)
    assert.equal((await account.session.history('a')).messages.length, 0, 'a room left shows nothing')
  } finally { await account.close() }
})

test('#989 a history cleared, a message taken back, deleted for me or run out is not drawn from what was read ahead', async () => {
  const server = new FakeFirestore(me, quick); rooms(server)
  const account = await openAccount(server)
  try {
    comes(account, 'n0', 1); await later(900)
    // Taken back by its sender: the room's line goes back to the one before.
    server.remove('a', 'n0'); server.room('a', peer, { unread: 0, read }); server.publish(); await later(900)
    assert.equal(ids(await account.session.history('a')).at(-1), 'a199')
    account.session.closeHistory('a')
    comes(account, 'n1', 1); await later(900)
    const inner = account.session as unknown as { hiddenMessages: { has(chatId: string, id: string): boolean } }, has = inner.hiddenMessages.has.bind(inner.hiddenMessages)
    inner.hiddenMessages.has = (chatId, id) => id === 'n1' || has(chatId, id)
    assert.equal(ids(await account.session.history('a')).at(-1), 'a199')
    account.session.closeHistory('a')
    // One that deletes itself, its time come while the room is closed.
    server.put('a', 'n2', Date.now(), peer).fields.deleteAt = { timestampValue: { seconds: String(Math.floor(Date.now() / 1000) + 1), nanos: 0 } }
    server.room('a', peer, { unread: 1, read }); server.publish(); account.session.notificationHint({ chatId: 'a', id: 'n2' }); await later(2100)
    assert.ok(!ids(await account.session.history('a')).includes('n2'))
    account.session.closeHistory('a')
    // The person's history cleared up to now.
    const now = Date.now()
    server.room('a', peer, { unread: 0, read, fields: { historyRevokedAt: { timestampValue: { seconds: String(Math.floor(now / 1000)), nanos: 0 } } } }); server.publish(); await later(100)
    assert.ok(!(await account.session.history('a')).messages.length, 'nothing of what was before')
    assert.equal(server.commits.length, 0)
  } finally { await account.close() }
})

test('#989 a room opened while its first page is on its way takes that page', async () => {
  const server = new FakeFirestore(me, { ...quick, documents: 300, current: 600 }); rooms(server)
  const account = await openAccount(server)
  try {
    comes(account, 'n0', 1); await later(150)
    const opened = await enter(account, 'a', 'n0')
    assert.ok(opened.ms < 560, `opened in ${opened.ms} ms: the rest of that read, not another`)
    await later(300)
    assert.deepEqual(pagesOf(server, 'a').map(ask => ask.how), ['fresh', 'resumed'], 'and its own listen goes on from it')
  } finally { await account.close() }
})

// What is kept of a room, renewed: thirty rows and one more, what was under them, and the page as it is now.
const row = (n: number): FirestoreDocument => ({ name: `${documents}/chats/a/messages/k${n}`, fields: { createdAt: { timestampValue: { seconds: String(1000 + n), nanos: 0 } } } } as unknown as FirestoreDocument)
const down = (from: number, to: number): FirestoreDocument[] => Array.from({ length: from - to + 1 }, (_, i) => row(from - i))
const numbers = (docs: readonly FirestoreDocument[] = []): number[] => docs.map(doc => Number(doc.name.split('/k')[1]))
test('#989 what is kept is renewed: rows pushed out stay under the page, a gap drops them, a deleted one is named', () => {
  const kept: KeptHistory = { query: 'q', limit: 31, documents: down(100, 70), token: 't1', older: down(70, 51), hasMore: true }
  const next = renewed(kept, { documents: down(103, 73), token: 't2' }, 'q', 31, 'a')
  assert.deepEqual([numbers(next.documents)[0], next.documents.length, next.token, next.limit], [103, 31, 't2', 31])
  assert.deepEqual(numbers(next.older), Array.from({ length: 23 }, (_, i) => 73 - i), 'joined, nothing missing between')
  assert.equal(next.hasMore, true); assert.equal(next.gone, undefined, 'pushed out is not deleted')
  // More came than the page holds: what was kept no longer meets it.
  const far = renewed(kept, { documents: down(200, 170), token: 't3' }, 'q', 31, 'a')
  assert.equal(far.older, undefined); assert.equal(far.gone, undefined)
  // A whole page at most.
  assert.equal(renewed({ ...kept, older: down(70, 21) }, { documents: down(110, 80), token: 't4' }, 'q', 31, 'a').older!.length, 50)
  // A short history: one deleted, and the one seen deleted before it.
  const short = renewed({ query: 'q', limit: 31, documents: down(5, 1), token: 't1', gone: [row(0)] }, { documents: down(6, 4), token: 't2' }, 'q', 31, 'a')
  assert.deepEqual(numbers(short.gone), [0, 3, 2, 1]); assert.equal(short.older, undefined)
  assert.deepEqual(renewed(null, { documents: down(3, 1), token: 't' }, 'q', 31, 'a'), { query: 'q', limit: 31, documents: down(3, 1), token: 't' })
})

test('#989 a read that gets no answer lets the next room go, and its own room may ask again', async () => {
  const reads: string[] = [], cut: string[] = []
  const queue = new AheadQueue({ wants: () => true, read: (room, signal) => { reads.push(room); return room === 'b' ? Promise.resolve() : new Promise(done => signal.addEventListener('abort', () => { cut.push(room); done() })) } }, 60)
  queue.ask('a'); queue.ask('b')
  assert.deepEqual(reads, ['a']); await later(120)
  assert.deepEqual([reads, cut], [['a', 'b'], ['a']])
  await later(500); queue.ask('a'); assert.deepEqual(reads, ['a', 'b', 'a'])
  queue.clear(); assert.deepEqual(cut, ['a', 'a'])
})
