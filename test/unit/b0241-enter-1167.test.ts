import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { HistorySnapshot } from '../../src/shared/model'
import { FakeFirestore, later, openAccount, type Opened, type Waits } from './fake-firestore'

// #1167 (the user, 12-28 05:11, for the fifth time: «채팅방 입장할 때 잠깐씩 말풍선들 사라지고 «불러오는 중…» 나오는 거 하지 말라고 했는데 왜 그러니»): a room
// opened shows what it can at once, and what stands in it never goes to nothing while the line comes and goes. Over the real Listen stream (fake-firestore.ts).
const me = 'me-uid', quick: Waits = { documents: 120, current: 260, resumed: 120, push: 20, query: 120 }, start = Date.now() - 86_400_000
const plain = { lastSenderId: { stringValue: 'peer' }, lastMessageQuoted: { booleanValue: false } }
function rooms(server: FakeFirestore, count: number, unread: Record<string, number> = {}, messages = 40): void {
  for (let r = 0; r < count; r++) {
    for (let i = 0; i < messages; i++) server.put(`r${r}`, `r${r}m${i}`, start + (count - r) * 600_000 + i * 1000, 'peer')
    server.room(`r${r}`, 'peer', { unread: unread[`r${r}`] ?? 0, read: start + (count - r) * 600_000 + (messages - (unread[`r${r}`] ?? 0) - 1) * 1000, fields: plain })
  }
}
// Everything the window is told of a room from now on: how many messages stood in it.
const told = (account: Opened, chatId: string): number[] => { const seen: number[] = []; account.heard.push((id, snapshot) => { if (id === chatId) seen.push(snapshot.messages.length) }); return seen }
const neverEmpty = (seen: number[], what: string): void => { const first = seen.findIndex(Boolean); assert.ok(first >= 0, `${what}: ${seen}`); assert.equal(seen.slice(first).includes(0), false, `${what}: ${seen}`) }
const fresh = (server: FakeFirestore): string[] => server.asked.filter(ask => ask.how === 'fresh').map(ask => ask.chatId)
const with_ = async (server: FakeFirestore, run: (account: Opened) => Promise<void>): Promise<void> => { const account = await openAccount(server); try { await run(account) } finally { await account.close() } }

test('㉠ a room nothing is kept of opens on its last line, which stays until its page is there', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 1)
  await with_(server, async account => {
    const seen = told(account, 'r0'), page = await account.session.history('r0')
    assert.equal(page.messages.length, 1, 'its last line at once'); assert.equal(page.keptStale, true)
    await later(600); neverEmpty([page.messages.length, ...seen], 'as its page came'); assert.equal(seen.at(-1), 30)
  })
})

test('㉡ the rooms at the top of the list are read once the list stands: opened first in this run, they are whole at once', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 18, { r9: 3 })
  await with_(server, async account => {
    await later(15 * 300 + 900)
    assert.deepEqual(fresh(server), ['r9', ...[0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14].map(r => `r${r}`)], 'fifteen, one by one, the one with something unread first')
    const page = await account.session.history('r7'); assert.equal(page.status, 'ready'); assert.equal(page.messages.length, 30); assert.equal(page.keptStale, undefined)
    server.publish(); await later(400); assert.equal(fresh(server).length, 15, 'once in a run'); assert.equal(server.commits.length, 0, 'nothing is read for the others')
    account.session.closeHistory('r7')
    // A lock lets all of it go; unlocked, they are read again.
    account.session.setLocked(true); await later(100); const before = fresh(server).length; await later(400); assert.equal(fresh(server).length, before, 'nothing under the lock')
    account.session.setLocked(false); await later(900); assert.ok(fresh(server).length > before)
  })
})

test('㉡ the room the pointer is on is read before the others', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 20)
  await with_(server, async account => {
    account.session.nearRoom('r17'); account.session.nearRoom('none'); await later(700)
    assert.equal(fresh(server).slice(0, 2).includes('r17'), true, String(fresh(server)))
    const page = await account.session.history('r17'); assert.equal(page.messages.length, 30)
  })
})

test('㉡ a room pressed while its page is on its way shows its last line meanwhile', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2)
  await with_(server, async account => {
    await later(60); const seen = told(account, 'r0'), page = await account.session.history('r0')
    assert.equal(fresh(server)[0], 'r0'); assert.equal(page.messages.length, 1); await later(700)
    neverEmpty([page.messages.length, ...seen], 'on its way'); assert.equal(seen.at(-1), 30); assert.equal(fresh(server).filter(id => id === 'r0').length, 1, 'not asked for twice')
  })
})

test('㉡ so does one with a single unread message, right at the start; with more the room waits for the first of them', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2, { r0: 1, r1: 3 })
  await with_(server, async account => {
    await later(60); const seen = told(account, 'r0'), page = await account.session.history('r0'); assert.deepEqual([page.messages.length, page.keptStale], [1, true])
    await later(900); neverEmpty([page.messages.length, ...seen], 'one unread'); assert.ok(seen.at(-1)! > 1); assert.notEqual(account.shown.get('r0')!.keptStale, true)
  })
})

test('㉢ the pinned bar says its message at once: the one the page holds, and the one it had when the room was left', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2, {}, 60)
  const pin = (id: string) => server.room('r0', 'peer', { read: start + 1e9, fields: { ...plain, pinnedForAllMessageIds: { arrayValue: { values: [{ stringValue: id }] } } } })
  pin('r0m2') // Far above the page.
  await with_(server, async account => {
    const bar = () => account.session.pinnedMessages()?.items.map(item => [item.status, item.preview])
    await later(1200); await account.session.history('r0'); await later(500); assert.deepEqual(bar(), [['ready', 'r0m2']])
    account.session.closeHistory('r0'); await account.session.history('r1'); await account.session.history('r0'); assert.deepEqual(bar(), [['ready', 'r0m2']], 'as it was left')
    account.session.closeHistory('r0'); pin('r0m55'); server.publish(); await later(500)
    await account.session.history('r0'); assert.deepEqual(bar(), [['ready', 'r0m55']], 'the page holds it')
    account.session.setLocked(true); account.session.setLocked(false); await account.session.history('r0')
    assert.equal(account.session.pinnedMessages()?.items[0]?.preview === 'r0m2', false)
  })
})

test('㉢ a pin the server refuses leaves the room as it is, and one that ran out while the room was closed is not said again', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2, {}, 60)
  const pinned = (room: string, id: string) => server.room(room, 'peer', { read: start + 1e9, fields: { ...plain, pinnedForAllMessageIds: { arrayValue: { values: [{ stringValue: id }] } } } })
  server.refused.add('r0m2'); pinned('r0', 'r0m2'); pinned('r1', 'r1m2')
  const ends = Date.now() + 3000, short = server.messages.get('r1')!.find(doc => doc.name.endsWith('/r1m2'))!
  Object.assign(short.fields, { deleteAt: { timestampValue: { seconds: String(Math.floor(ends / 1000)), nanos: (ends % 1000) * 1e6 } } })
  await with_(server, async account => {
    const bar = () => account.session.pinnedMessages()?.items.map(item => [item.status, item.preview])
    await later(1200); const seen = told(account, 'r0'), page = await account.session.history('r0'); await later(500)
    assert.deepEqual(bar(), [['loading', '']], '#1186: not known, so in no bar, and asked for again'); neverEmpty([page.messages.length, ...seen], 'beside a refused pin'); assert.equal(account.shown.get('r0')!.status, 'ready')
    server.put('r0', 'new', Date.now(), 'peer'); server.publish(); await later(300); assert.equal(account.shown.get('r0')!.messages.at(-1)!.id, 'new', 'and goes on being told')
    account.session.closeHistory('r0'); await account.session.history('r1'); await later(200); assert.deepEqual(bar(), [['ready', 'r1m2']]); account.session.closeHistory('r1')
    await later(Math.max(0, ends - Date.now()) + 50); await account.session.history('r1'); assert.equal(bar()![0]![1], '', 'its words are gone with it')
  })
})

test('㉢ ㉣ words of loading stand nowhere at once', () => {
  const read = (name: string): string => readFileSync(`src/renderer/src/history/${name}.tsx`, 'utf8')
  assert.doesNotMatch(read('pinned-bar'), /불러오는 중/)
  assert.match(read('compose'), /useSlow\(!loaded\)/); assert.match(read('compose'), /useSlow\(reply\.status === 'loading'\)/); assert.match(read('message'), /useSlow\(preview\.state === 'loading'\)/)
})

test('㉤ what stands in a room stays while the line is cut and comes back, opened, opening, left up and brought down', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 3, {}, 300)
  await with_(server, async account => {
    let seen = told(account, 'r2')
    const page = await account.session.history('r2'); server.drop(); await later(30); server.drop(); await later(3200); neverEmpty([page.messages.length, ...seen], 'cut while it opens'); assert.equal(seen.at(-1), 30)
    server.away = true; server.drop(); await later(500); server.away = false; await later(6500); neverEmpty(seen, 'cut while it stands')
    // Up in the history, then down with one press: the page there stays until the newest is here.
    const target = { seconds: Math.floor((start + 600_000 + 40_000) / 1000), nanoseconds: ((start + 600_000 + 40_000) % 1000) * 1e6, id: 'r2m40' }
    const history = (account.session as unknown as { selected: { jump(at: unknown): Promise<HistorySnapshot> } }).selected
    assert.equal((await history.jump(target)).newerAvailable, true); await later(200)
    seen = told(account, 'r2'); const down = account.session.latestHistory('r2'); assert.ok(down.messages.length > 0, 'the page stays'); assert.equal(down.newerAvailable, true)
    // The window's own reads as it scrolls do not keep it away from the newest.
    assert.equal((await account.session.newerHistory('r2', down.after!)).newerAvailable, true); assert.equal((await account.session.history('r2', down.before!)).messages.length, down.messages.length)
    server.drop(); await later(3000); neverEmpty([down.messages.length, ...seen], 'brought down'); assert.equal(account.shown.get('r2')!.messages.at(-1)!.id, 'r2m299'); assert.equal(account.shown.get('r2')!.newerAvailable, false)
    assert.equal(account.shown.get('r2')!.messages.some(message => message.id === 'r2m40'), false, 'no gap inside the page')
  })
})

test('㉤ the window stands where it is until the newest page is here, then goes to its end', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /if \(current\.current\.newerAvailable\) \{ latestWait\.current = true; pendingScroll\.current = null; bottom\.current = false \}/)
  assert.match(widget, /next\.status !== 'ready' \|\| \(latestWait\.current && !next\.newerAvailable\) \|\|\n[^\n]+\{\n\s+latestWait\.current = false; pendingScroll\.current = 'bottom'; bottom\.current = true/)
})
