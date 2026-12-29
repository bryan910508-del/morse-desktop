// #1166 (contracts/1166-recently-deleted-chats.md): a 1:1 deleted «for me only» can be had back for seven days. The account's boundary goes back then, which
// until now only ever moved on; the screen shows names, photos and days, and asks for the passcode each time.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeHiddenChat, type HiddenChatCommand } from '../../src/main/storage/hidden-chat-table'
import { executeHistoryClear, type HistoryClearCommand } from '../../src/main/storage/history-clear-table'
import { FakeFirestore, later, openAccount, type Opened, type Waits } from './fake-firestore'
import { mounted, settle, type Drawn } from './mounted'
import { HiddenChats, decodeHistoryClears, type MyHistoryClear } from '../../src/main/accounts/hidden-chats'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { daysLeft, forgetChatsRequest, nextDayChange } from '../../src/shared/recently-deleted'
import type { DialogSummary, MessagePosition } from '../../src/shared/model'

const read = (path: string): string => readFileSync(path, 'utf8')
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
const paper = Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, focused: true, hasFocus(): boolean { return this.focused } })
put('window', page); put('document', paper); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
const bridge = (own: Record<string, unknown>): void => { page.morse = new Proxy({ language: 'ko', onEvent: () => () => {}, ...own }, { get: (all, name) => name in all ? all[name as keyof typeof all] : () => new Promise(() => {}) }) }
bridge({})

const day = 86_400_000, me = 'me-uid', start = Date.now() - 2 * day
const wire = (ms: number) => ({ timestampValue: { seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1_000_000 } })
const clearDoc = (room: string, fields: { cutoff: number; removeRow?: boolean; undo?: [number | null, number, ('both' | 'cleared')[]?][]; restoredAt?: number; sees?: [number, number | null] }): FirestoreDocument => ({ name: `${documents}/users/${me}/historyClears/chat_${room}`,
  updateTime: { seconds: String(Math.floor(Date.now() / 1000)), nanos: 0 }, fields: { kind: { stringValue: 'chat' }, roomId: { stringValue: room }, cutoff: wire(fields.cutoff), removeRow: { booleanValue: fields.removeRow ?? true },
    ...(fields.undo ? { undo: { arrayValue: { values: fields.undo.map(([cutoff, until, how]) => ({ mapValue: { fields: { cutoff: cutoff === null ? { nullValue: null } : wire(cutoff), until: wire(until), ...Object.fromEntries((how ?? []).map(word => [word, { booleanValue: true }])) } } })) } } } : {}),
    ...(fields.sees ? { sees: { mapValue: { fields: { cutoff: wire(fields.sees[0]), before: fields.sees[1] === null ? { nullValue: null } : wire(fields.sees[1]) } } } } : {}),
    ...(fields.restoredAt ? { restoredAt: wire(fields.restoredAt) } : {}) } } as unknown as FirestoreDocument)

const at = (seconds: number, nanoseconds = 0, id = ''): MessagePosition => ({ seconds, nanoseconds, id })
const row = (id: string, top: MessagePosition): DialogSummary => ({ id, kind: 'direct', top, preview: 'x' }) as unknown as DialogSummary
const one = (value: MyHistoryClear) => new Map([['c1', value]])

test('the document: the last deletion says until when; a restore says that it was one', () => {
  const { chats } = decodeHistoryClears([clearDoc('c1', { cutoff: 9000, undo: [[null, 5000], [4000, 7123]] }), clearDoc('c2', { cutoff: 0, removeRow: false, restoredAt: 8001 }), clearDoc('c3', { cutoff: 9000 })], me)
  assert.deepEqual(chats.get('c1'), { cutoff: at(9), removeRow: true, until: 7123 })
  assert.deepEqual(chats.get('c2'), { cutoff: at(0), removeRow: false, restored: '8:1000000' }); assert.deepEqual(chats.get('c3'), { cutoff: at(9), removeRow: true })
})
test('days: rounded up, the last one is one; looked at again when a day ends', () => {
  assert.deepEqual([7 * day, 6 * day + 1, 6 * day, day, 1, 0, -5].map(left => daysLeft(1000 + left, 1000)), [7, 7, 6, 1, 1, 0, 0])
  assert.equal(nextDayChange([{ until: 1000 + 3 * day + 50 }, { until: 1000 + day }, { until: 900 }], 1000), 50); assert.equal(nextDayChange([{ until: 1000 + 2 * day }], 1000), day); assert.equal(nextDayChange([{ until: 900 }], 1000), null)
  assert.deepEqual(forgetChatsRequest(['a', 'b', 'a']), ['a', 'b']); for (const raw of [null, [], [1], ['a/b'], 'a']) assert.throws(() => forgetChatsRequest(raw))
})
test('a restore on another device undoes this device\'s own boundary, for good; a deletion made here after it stands until its answer is heard', async () => {
  const kept: unknown[] = [], hidden = new HiddenChats(async command => { kept.push(command); return [] as never }, () => {})
  let waits = false; hidden.waiting = () => waits
  const top = at(100, 0, 'm'), room = row('c1', top)
  await hidden.hide('c1', top); assert.equal(hidden.hides(room), true)
  hidden.setServer(one({ cutoff: at(100), removeRow: true, until: 5 })); assert.equal(hidden.hides(room), true)
  assert.equal(hidden.setServer(one({ cutoff: at(0), removeRow: false, restored: 'r1' })), true)
  assert.equal(hidden.hides(room), false); assert.equal(hidden.cutoff('c1'), null, '1970 is no boundary')
  assert.equal(hidden.dropUndone(), true); assert.equal(hidden.dropUndone(), false); assert.deepEqual(kept.at(-1), { kind: 'hidden-chat-set', chatId: 'c1', on: false })
  // Deleted again here: the document still tells of the restore for a while.
  waits = true; await hidden.hide('c1', top); assert.equal(hidden.hides(room), true); assert.equal(hidden.dropUndone(), false)
  waits = false; assert.equal(hidden.hides(room), true, 'answered, not heard yet')
  hidden.setServer(one({ cutoff: at(100), removeRow: true, until: 9 })); assert.equal(hidden.hides(room), true)
  // Restored elsewhere while a newer deletion still waits here: that one is yet to come.
  waits = true; hidden.setServer(one({ cutoff: at(0), removeRow: false, restored: 'r2' })); assert.equal(hidden.hides(room), true); waits = false; assert.equal(hidden.hides(room), false)
  // Cleared before it was deleted: back to that.
  hidden.setServer(one({ cutoff: at(50), removeRow: false, restored: 'r3' })); assert.deepEqual(hidden.cutoff('c1'), at(50))
})

const quick: Waits = { documents: 40, current: 80, resumed: 40, push: 10, query: 40 }, accounts: Opened[] = []
after(async () => { for (const account of accounts) await account.close() })
async function open(server: FakeFirestore, answer: (name: string, data: Record<string, unknown>) => unknown) {
  const account = await openAccount(server); accounts.push(account)
  const calls: [string, Record<string, unknown>][] = [], { session } = account
  const call = async (name: string, data: Record<string, unknown>): Promise<unknown> => { calls.push([name, data]); return answer(name, data) }
  const inside = session as unknown as { delivery: Record<string, unknown>; accountTools: Record<string, unknown>; historyClears: Record<string, unknown> }
  // The two tables of this device, as its store keeps them.
  const db = new Database(':memory:'); db.exec(`CREATE TABLE hidden_chats (chat_id TEXT PRIMARY KEY, hidden_at REAL NOT NULL, remove_row INTEGER NOT NULL DEFAULT 1, uploaded INTEGER NOT NULL DEFAULT 0); CREATE TABLE cleared_chats (chat_id TEXT PRIMARY KEY, cutoff REAL NOT NULL);
    CREATE TABLE history_clears (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL); CREATE TABLE history_clear_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);`)
  inside.delivery.hiddenChatState = async (command: HiddenChatCommand) => executeHiddenChat(db, command); inside.delivery.historyClearState = async (command: HistoryClearCommand) => executeHistoryClear(db, command)
  inside.accountTools.call = call; inside.historyClears.open = () => ({ newest: async () => null, call })
  return { account, session, calls, ids: () => session.dialogs().map(dialog => dialog.id), deleted: () => session.recentlyDeleted().map(item => item.chatId) }
}
function rooms(server: FakeFirestore, count: number): void {
  for (let r = 0; r < count; r++) { for (let i = 0; i < 5; i++) server.put(`r${r}`, `r${r}m${i}`, start + (count - r) * 600_000 + i * 1000, `p${r}`); server.room(`r${r}`, `p${r}`, { fields: { lastSenderId: { stringValue: `p${r}` }, lastMessageQuoted: { booleanValue: false } } }) }
}
const last = (r: number, count: number): number => start + (count - r) * 600_000 + 4000

test('deleted here, had back: out of the list, among the deleted once the server keeps it, then in its place again with all it held', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 3)
  const r = await open(server, (name, data) => {
    if (name === 'clearMorseHistoryForMe') { server.clears.set('r1', clearDoc('r1', { cutoff: last(1, 3), undo: [[null, Date.now() + 7 * day]] })); server.publish(); return { ok: true, cutoff: last(1, 3), applied: true, removeRow: true } }
    if (name === 'restoreMorseChatForMe') { server.clears.set('r1', clearDoc('r1', { cutoff: 0, removeRow: false, restoredAt: Date.now() })); server.publish(); return { ok: true, roomId: data.roomId, cutoff: 0 } }
    throw new Error(name)
  })
  assert.deepEqual(r.ids(), ['r0', 'r1', 'r2'])
  await r.session.deleteChat('r1', false); assert.deepEqual(r.ids(), ['r0', 'r2']); await later(200)
  assert.deepEqual(r.session.recentlyDeleted().map(({ until, ...item }) => [item, daysLeft(until, Date.now())]), [[{ chatId: 'r1', peerUid: 'p1', title: 'p1' }, 7]], 'its name and its days, nothing it said')
  assert.equal(await r.session.restoreChat('r1'), 'done'); assert.deepEqual(r.ids(), ['r0', 'r1', 'r2'], 'in its place'); assert.deepEqual(r.deleted(), [])
  assert.equal(r.session.dialogs()[1]!.preview, 'r1m4'); assert.deepEqual(r.calls.at(-1), ['restoreMorseChatForMe', { roomId: 'r1', expectedUid: me }])
  await later(100); assert.deepEqual(r.ids(), ['r0', 'r1', 'r2']); await r.session.history('r1'); await later(300)
  assert.equal(r.account.shown.get('r1')!.messages.length, 5, 'every message of it')
})
test('had back or let go on another device: this one follows; what is over, deleted for everyone since or gone is not among them', async () => {
  const server = new FakeFirestore(me, quick), now = Date.now(); rooms(server, 5)
  const gone = (r: number, until: number): void => { server.clears.set(`r${r}`, clearDoc(`r${r}`, { cutoff: last(r, 5), undo: [[null, until]] })) }
  gone(0, now + 2 * day); gone(1, now + 5 * day); gone(2, now - 1000); gone(3, now + 6 * day); server.clears.set('left', clearDoc('left', { cutoff: now, undo: [[null, now + day]] }))
  server.room('r3', 'p3', { fields: { historyRevokedAt: wire(last(3, 5) + 1000) } })
  const r = await open(server, () => { throw new Error('no call') }); await later(60)
  assert.deepEqual(r.ids(), ['r4']); assert.deepEqual(r.deleted(), ['r1', 'r0'], 'the longest left first')
  server.clears.set('r1', clearDoc('r1', { cutoff: last(1, 5) })); server.clears.set('r0', clearDoc('r0', { cutoff: 0, removeRow: false, restoredAt: now })); server.publish(); await later(60)
  assert.deepEqual(r.deleted(), []); assert.deepEqual(r.ids(), ['r0', 'r4'])
  r.session.setLocked(true); assert.deepEqual(r.deleted(), [])
})
test('nothing changes before the server\'s answer; nothing left to have back takes the row away; no line says so', async () => {
  const server = new FakeFirestore(me, quick), now = Date.now(); rooms(server, 2)
  for (const r of [0, 1]) server.clears.set(`r${r}`, clearDoc(`r${r}`, { cutoff: last(r, 2), undo: [[null, now + (r + 1) * day]] }))
  let refuse: unknown = new MorseCallableFailure('not-sent', '')
  const r = await open(server, () => { if (refuse) throw refuse; return { ok: true, forgotten: 1 } }); await later(60)
  await assert.rejects(r.session.restoreChat('r0'), { message: '요청을 보내지 못했어요. 연결을 확인해 주세요.' }); await assert.rejects(r.session.forgetDeletedChats(['r0'])); assert.deepEqual(r.deleted(), ['r1', 'r0']); assert.deepEqual(r.ids(), [])
  refuse = new MorseCallableFailure('answered', 'FAILED_PRECONDITION', 'NOT_RESTORABLE'); assert.equal(await r.session.restoreChat('r0'), 'gone'); assert.deepEqual(r.deleted(), ['r1']); assert.deepEqual(r.ids(), [])
  refuse = null; await r.session.forgetDeletedChats(['r1']); assert.deepEqual(r.calls.at(-1), ['forgetMorseDeletedChats', { roomIds: ['r1'], expectedUid: me }]); assert.deepEqual(r.deleted(), []); assert.deepEqual(r.ids(), [], 'still deleted')
  r.session.setConnection('connecting'); const calls = r.calls.length; await assert.rejects(r.session.restoreChat('r1'), { message: '계정 연결을 확인해 주세요.' }); assert.equal(r.calls.length, calls)
})
test('a later deletion still waiting here goes before the restore, or it would take the chat away again', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2); server.clears.set('r0', clearDoc('r0', { cutoff: last(0, 2) - 3000, undo: [[null, Date.now() + day]] }))
  let line = false
  const r = await open(server, () => { if (!line) throw new MorseCallableFailure('not-sent', ''); return { ok: true, cutoff: 0 } }); await later(60)
  assert.deepEqual(r.ids(), ['r0', 'r1'], 'a message came after it was deleted'); await r.session.deleteChat('r0', false); await later(60); assert.deepEqual(r.ids(), ['r1'])
  await assert.rejects(r.session.restoreChat('r0')); assert.ok(!r.calls.some(([name]) => name === 'restoreMorseChatForMe')); assert.deepEqual(r.ids(), ['r1'])
  line = true; const before = r.calls.length; assert.equal(await r.session.restoreChat('r0'), 'done'); assert.deepEqual(r.calls.slice(before).map(([name]) => name), ['clearMorseHistoryForMe', 'restoreMorseChatForMe'])
  assert.deepEqual(r.ids(), ['r0', 'r1'])
})

const people = (now: number) => [{ chatId: 'a', peerUid: 'pa', title: '민지', until: now + 6.5 * day }, { chatId: 'b', peerUid: 'pb', title: '하준', until: now + 1000 }, { chatId: 'z', peerUid: 'pz', title: '지난', until: now - 1000 }]
async function screen(own: Record<string, unknown> = {}, lock = false, yes = true) {
  const calls: unknown[][] = [], said: string[] = [], asked: string[][] = [], menus: { label: string; onSelect(): void }[][] = []
  bridge({ restoreChat: async (_uid: string, id: string) => { calls.push(['restore', id]); return id === 'b' ? 'gone' : 'done' }, forgetDeletedChats: async (_uid: string, ids: string[]) => { calls.push(['forget', ids]) }, ...own })
  const [ui, { controller }, { desktop }, { popupMenu }] = await Promise.all([import('../../src/renderer/src/dialogs/recently-deleted'), import('../../src/renderer/src/app/ui'), import('../../src/renderer/src/app/store'), import('../../src/renderer/src/ui/popup-menu')])
  const value = { activeAccountUid: 'me', accounts: [{ uid: 'me', displayName: '하늘' }], recentlyDeleted: people(Date.now()), serverClockOffset: 0, contacts: { blocked: [], items: [] }, appLock: { enabled: lock, locked: false, systemUnlock: 'none', systemUnlockEnabled: false, systemUnlockAllowed: false } }
  Object.defineProperty(desktop, 'value', { configurable: true, get: () => value })
  controller.toast = ((text: string) => { said.push(text) }) as typeof controller.toast; popupMenu.open = ((_at: unknown, items: unknown[]) => { menus.push(items.filter(item => typeof item === 'object') as never) }) as typeof popupMenu.open
  const parts = (node: unknown): Drawn[] => Array.isArray(node) ? node.flatMap(parts) : node && typeof node === 'object' && 'props' in node ? [node as Drawn, ...Object.values((node as Drawn).props).flatMap(parts)] : []
  controller.showLayer = render => { const all = parts(render(() => {})), buttons = all.filter(node => node.type === 'button'); asked.push([String(all[0]!.props.title), ...all.filter(node => node.type === 'p').map(node => String(node.props.children)), ...buttons.map(node => String(node.props.children))]); (buttons[yes ? 1 : 0]!.props.onClick as () => void)(); return 'x' }
  return { ui, calls, said, asked, menus, value }
}
test('the rows: names and days alone, a press gives the menu; what was done is said, and letting go is asked once', async () => {
  const s = await screen(), list = mounted({ type: s.ui.RecentlyDeletedList, props: { accountUid: 'me' } })
  assert.ok(list.text.includes('지운 대화는 7일 동안 여기에 있다가 사라져요. 상대방은 알 수 없어요.')); assert.ok(list.text.includes('민지7일 남음하준1일 남음'), list.text); assert.ok(!list.text.includes('지난'))
  const rows = list.all.filter(node => /\bdeleted-row\b(?!-)/.test(String(node.props.className))), press = (index: number): { label: string; onSelect(): void }[] => { (rows[index]!.props.onClick as (event: unknown) => void)({ clientX: 1, clientY: 1 }); return s.menus.at(-1)! }
  assert.deepEqual(press(0).map(item => item.label), ['되살리기', '영구 삭제'])
  press(0)[0]!.onSelect(); await settle(); press(1)[0]!.onSelect(); await settle(); assert.deepEqual(s.calls, [['restore', 'a'], ['restore', 'b']]); assert.deepEqual(s.said, ['민지님과의 대화를 되살렸어요', '되살릴 메시지가 없어요'])
  press(0)[1]!.onSelect(); await settle(); list.press('모두 영구 삭제'); await settle(); assert.deepEqual(s.calls.slice(2), [['forget', ['a']], ['forget', ['a', 'b']]])
  assert.deepEqual(s.asked, [['민지님과의 대화를 삭제할까요?', '내 모든 기기에서 영구적으로 삭제돼요.\n상대방에게는 남아요.', '취소', '영구 삭제'], ['지운 대화 2개를 삭제할까요?', '내 모든 기기에서 영구적으로 삭제돼요.\n상대방에게는 남아요.', '취소', '영구 삭제']])
  // A person without a name here; «모두» of one says what one is told.
  s.value.recentlyDeleted = [{ ...(s.value.recentlyDeleted as { title: string }[])[0]!, title: '알 수 없음' }]; const one = mounted({ type: s.ui.RecentlyDeletedList, props: { accountUid: 'me' } })
  ;(one.all.find(node => String(node.props.className).includes('deleted-row'))!.props.onClick as (event: unknown) => void)({ clientX: 1, clientY: 1 }); s.menus.at(-1)![1]!.onSelect(); await settle(); assert.equal(s.asked.at(-1)![0], '대화를 삭제할까요?'); one.end()
  list.end(); s.value.recentlyDeleted = []; const empty = mounted({ type: s.ui.RecentlyDeletedList, props: { accountUid: 'me' } }); assert.equal(empty.text, '최근 삭제한 대화가 없어요'); empty.end()
})
test('with the app lock on the passcode comes first, each time, and again once the app was left; without it nothing is asked', async () => {
  const kind = (drawn: { all: Drawn[] }, s: Awaited<ReturnType<typeof screen>>): string => drawn.all.some(node => node.type === s.ui.RecentlyDeletedList) ? 'list' : drawn.all.some(node => node.type === s.ui.DeletedGate) ? 'gate' : ''
  const free = await screen(), plain = mounted({ type: free.ui.RecentlyDeletedScreen, props: { accountUid: 'me' } }); assert.equal(kind(plain, free), 'list'); plain.end()
  const s = await screen({}, true), drawn = mounted({ type: s.ui.RecentlyDeletedScreen, props: { accountUid: 'me' } }), pass = (): void => { (drawn.all.find(node => node.type === s.ui.DeletedGate)!.props.onOpen as () => void)() }
  assert.equal(kind(drawn, s), 'gate'); pass(); assert.equal(kind(drawn, s), 'list')
  paper.focused = false; page.dispatchEvent(new Event('blur')); assert.equal(kind(drawn, s), 'gate', 'left'); paper.focused = true; pass(); assert.equal(kind(drawn, s), 'list'); drawn.end()
  const again = mounted({ type: s.ui.RecentlyDeletedScreen, props: { accountUid: 'me' } }); assert.equal(kind(again, s), 'gate', 'opened again'); again.end()
})
test('the passcode: the right one opens; a wrong one says so, after the fifth how long to wait', async () => {
  let answer = 'wrong', wait = 0, opened = 0
  const s = await screen({ appLock: { check: async () => answer, wait: async () => wait, systemCheck: async () => true } }, true), gate = mounted({ type: s.ui.DeletedGate, props: { onOpen: () => { opened++ } } })
  assert.ok(gate.text.includes('앱 잠금을 풀어 주세요') && gate.text.includes('다른 사람이 지운 대화를 보지 못하게 해요'))
  const enter = async (): Promise<void> => { (gate.all.find(node => node.type === 'input')!.props.onChange as (event: unknown) => void)({ target: { value: '1' } }); (gate.all.find(node => node.type === 'form')!.props.onSubmit as (event: unknown) => void)({ preventDefault() {} }); await settle(); await settle() }
  await enter(); assert.ok(gate.text.includes('암호가 올바르지 않아요'), gate.text); assert.equal(opened, 0)
  wait = 60_000; await enter(); assert.match(gate.text, /후 다시 시도하세요/); wait = 0; answer = 'correct'; await enter(); assert.equal(opened, 1); gate.end()
})
test('the delete box of a 1:1, while the server keeps what is deleted: the question and its buttons, nothing that is not so (#1182 §1); without that as before', async () => {
  const { DirectDeleteBox } = await import('../../src/renderer/src/dialogs/chat-delete-box')
  for (const on of [false, true]) {
    await screen({ recentlyDeletedOn: async () => on }); const box = mounted({ type: DirectDeleteBox, props: { accountUid: 'me', close() {}, name: '민지', onChoose() {} } }); await settle()
    const drawn = mounted(box.all[0]!), words = drawn.all.filter(node => node.type === 'p').map(node => node.type === 'p' ? mounted({ type: () => node, props: {} }).text : ''); drawn.end(); box.end()
    assert.equal(words[0], '민지님과의 대화를 삭제할까요?'); assert.equal(words.length, on ? 1 : 2); if (!on) assert.match(words[1]!, /어느 쪽이든 되돌릴 수 없어요\.$/)
  }
  assert.equal(read('src/renderer/src/dialogs/dialogs-widget.tsx').match(/<DirectDeleteBox/g)!.length, 1)
})
test('where it is: over the archive\'s list only with something in it, in the settings always while it is on; leaving for a list closes it', async () => {
  assert.match(read('src/renderer/src/dialogs/dialogs-widget.tsx'), /\{archived && !query && !recentShown && <RecentlyDeletedRow off=\{selecting\} \/>\}/); assert.match(read('src/renderer/src/dialogs/dialogs-widget.tsx'), /return rows\.length > 0 && <button/)
  assert.match(read('src/renderer/src/settings/settings-box.tsx'), /\{\(deletedKept \|\| deleted > 0\) && <Entry [^\n]*controller\.openDeleted\(\)/)
  assert.match(read('src/main/index.ts'), /recentlyDeleted: appLocked \|\| !active \? \[\]/)
  await screen(); const { controller, ui } = await import('../../src/renderer/src/app/ui')
  controller.openArchive(); controller.openDeleted(); assert.equal(ui().deleted, true); controller.closeDeleted(); assert.deepEqual([ui().deleted, ui().archived], [false, true], 'back to the archive')
  for (const go of [() => controller.showChats(), () => controller.showNotes(), () => controller.showChannels(), () => controller.focusSearch(), () => controller.setFolder('all'), () => controller.openChat('c1')]) { controller.openDeleted(); go(); assert.equal(ui().deleted, false) }
})

// #1182 (contracts/1182-restore-chat-deleted-for-both.md): the same for one deleted for everyone, and for a cleared history.
const plain = { lastMessageQuoted: { booleanValue: false } }, flat = { lastMessage: { stringValue: '' }, lastMessageId: { nullValue: null } }
const notice = (server: FakeFirestore, room: string, at: number, who: string, name: string): void => { Object.assign(server.put(room, 'back', at, who, '').fields, { isSystem: { booleanValue: true }, senderId: { stringValue: 'system' },
  systemKind: { stringValue: 'chatRestored' }, systemActorUid: { stringValue: who }, systemNames: { mapValue: { fields: { [who]: { stringValue: name } } } } }) }
test('#1182 the document: how the last deletion was made, and from where a chat had back for me alone is read', () => {
  const { chats } = decodeHistoryClears([clearDoc('c1', { cutoff: 1000, undo: [[4000, 5000, ['cleared']], [9000, 7123, ['both']]] }), clearDoc('c2', { cutoff: 1000, undo: [[9000, 7123, ['both']], [500, 8000, ['cleared']]] }), clearDoc('c3', { cutoff: 0, removeRow: false, sees: [9000, null] })], me)
  assert.deepEqual(chats.get('c1'), { cutoff: at(1), removeRow: true, until: 7123, line: at(9) }); assert.deepEqual(chats.get('c2'), { cutoff: at(1), removeRow: true, until: 8000, cleared: true })
  assert.deepEqual(chats.get('c3'), { cutoff: at(0), removeRow: false, sees: { cutoff: at(9), before: null } })
  const hidden = new HiddenChats(async () => [] as never, () => {}); hidden.setServer(chats)
  assert.equal(hidden.roomLine('c3', at(9)), null); assert.deepEqual(hidden.roomLine('c3', at(12)), at(12), 'deleted for everyone again: that word is over'); assert.equal(hidden.roomLine('c3', null), null); assert.deepEqual(hidden.roomLine('c1', at(9)), at(9))
  // A document that says one thing more is another one.
  assert.equal(hidden.setServer(new Map(chats)), false); assert.equal(hidden.setServer(new Map(chats).set('c3', { cutoff: at(0), removeRow: false, sees: { cutoff: at(9), before: at(2) } })), true); assert.deepEqual(hidden.roomLine('c3', at(9)), at(2))
})
test('#1182 deleted for everyone: among the deleted of the one who did it; had back, the chat is in its place with all it held and says who', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 3); const line = last(1, 3)
  server.clears.set('r1', clearDoc('r1', { cutoff: 0, removeRow: false, undo: [[line, Date.now() + 7 * day, ['both']]] })); server.room('r1', 'p1', { fields: { ...plain, ...flat, historyRevokedAt: wire(line) } })
  const r = await open(server, (name, data) => {
    assert.equal(name, 'restoreMorseChatForMe'); notice(server, 'r1', Date.now(), me, '하늘')
    server.clears.set('r1', clearDoc('r1', { cutoff: 0, removeRow: false, restoredAt: Date.now() })); server.room('r1', 'p1', { fields: { ...plain, lastMessage: { stringValue: 'r1m4' }, lastMessageId: { stringValue: 'r1m4' }, historyRestoredAt: wire(Date.now()) } }); server.publish(); return { ok: true, roomId: data.roomId, cutoff: 0 }
  }); await later(60)
  assert.deepEqual(r.ids(), ['r0', 'r2']); assert.deepEqual(r.session.recentlyDeleted().map(({ until: _until, ...item }) => item), [{ chatId: 'r1', peerUid: 'p1', title: 'p1', both: true }])
  assert.equal(await r.session.restoreChat('r1'), 'done'); await later(150); assert.ok(r.ids().includes('r1')); assert.deepEqual(r.deleted(), []); assert.equal(r.session.dialogs().find(dialog => dialog.id === 'r1')!.preview, 'r1m4')
  await r.session.history('r1'); await later(300); const shown = r.account.shown.get('r1')!.messages
  assert.deepEqual(shown.map(message => message.id), ['r1m0', 'r1m1', 'r1m2', 'r1m3', 'r1m4', 'back']); assert.equal(shown.at(-1)!.text, 'me님이 대화를 되살렸어요'); assert.equal(shown.at(-1)!.system, true); assert.equal(shown.at(-1)!.readEligible, false, 'nothing to read')
})
test('#1182 the other side, with the chat open: empty while it is deleted, whole again when it is had back, and never among their deleted', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2); const line = last(0, 2)
  const r = await open(server, () => { throw new Error('no call') }); await r.session.history('r0'); await later(300); assert.equal(r.account.shown.get('r0')!.messages.length, 5)
  server.room('r0', 'p0', { fields: { ...plain, ...flat, historyRevokedAt: wire(line) } }); server.publish(); await later(400); assert.deepEqual(r.deleted(), []); assert.deepEqual(r.ids(), ['r1'])
  if (r.account.shown.get('r0')!.status === 'ready') assert.deepEqual(r.account.shown.get('r0')!.messages.map(message => message.id), [])
  server.room('r0', 'p0', { fields: { ...plain, historyRestoredAt: wire(Date.now()) } }); server.publish(); await later(200); assert.deepEqual(r.ids(), ['r0', 'r1']); await r.session.history('r0'); await later(300)
  assert.equal(r.account.shown.get('r0')!.messages.length, 5)
})
test('#1182 had back while one has blocked the other: here alone — its messages and its line, though the room says nothing of them', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2); const line = last(0, 2)
  server.room('r0', 'p0', { fields: { ...plain, ...flat, historyRevokedAt: wire(line) } }); server.clears.set('r0', clearDoc('r0', { cutoff: 0, removeRow: false, restoredAt: Date.now(), sees: [line, null] }))
  const r = await open(server, () => { throw new Error('no call') }); await later(300)
  assert.deepEqual(r.ids().sort(), ['r0', 'r1']); assert.equal(r.session.dialogs().find(dialog => dialog.id === 'r0')!.preview, 'r0m4'); await r.session.history('r0'); await later(300); assert.equal(r.account.shown.get('r0')!.messages.length, 5)
  // Deleted for everyone once more, by the other one.
  server.room('r0', 'p0', { fields: { ...plain, ...flat, historyRevokedAt: wire(line + 5000) } }); server.publish(); await later(300); assert.deepEqual(r.ids(), ['r1'])
})
test('#1182 §6 a cleared history: the chat stays in the list and is among the deleted, one of one\'s own too; a later clear by the other side ends it', async () => {
  const server = new FakeFirestore(me, quick), now = Date.now(); rooms(server, 3); const memo = `memo_${me}`
  for (let i = 0; i < 2; i++) server.put(memo, `s${i}`, start + i * 1000, me)
  server.room(memo, me, { fields: { ...plain, ...flat, participantUids: { arrayValue: { values: [{ stringValue: me }] } }, historyRevokedAt: wire(start + 1000) } })
  server.clears.set(memo, clearDoc(memo, { cutoff: 0, removeRow: false, undo: [[start + 1000, now + 3 * day, ['both', 'cleared']]] }))
  server.clears.set('r0', clearDoc('r0', { cutoff: last(0, 3), removeRow: false, undo: [[null, now + 5 * day, ['cleared']]] }))
  server.room('r1', 'p1', { fields: { ...plain, ...flat, historyRevokedAt: wire(last(1, 3)) } }); server.clears.set('r1', clearDoc('r1', { cutoff: 0, removeRow: false, undo: [[last(1, 3), now + 4 * day, ['both', 'cleared']]] }))
  const r = await open(server, () => { throw new Error('no call') }); await later(60)
  assert.deepEqual(r.session.recentlyDeleted().map(({ chatId, both, cleared }) => [chatId, both, cleared]), [['r0', undefined, true], ['r1', true, true], [memo, true, true]])
  assert.ok(r.ids().includes('r0') && r.ids().includes('r1'), 'cleared on another device, and still in the list')
  server.room('r1', 'p1', { fields: { ...plain, ...flat, historyRevokedAt: wire(last(1, 3) + 60_000) } }); server.publish(); await later(60); assert.deepEqual(r.deleted(), ['r0', memo])
})
test('#1182 the rows say how; letting go says for whom, and the boxes that clear do not say it cannot be undone while it can', async () => {
  const now = Date.now(), s = await screen({ recentlyDeletedBothOn: async () => true }), kept = (chatId: string, title: string, how: object) => ({ chatId, peerUid: 'p', title, until: now + 2 * day, ...how })
  const a = kept('a', '민지', { both: true }), b = kept('b', '하준', { cleared: true }), c = kept('c', '서윤', { both: true, cleared: true }), own = kept('memo_me', 'x', { both: true, cleared: true }), d = kept('d', '지우', {})
  s.value.recentlyDeleted = [a, b, c, own, d]; const list = mounted({ type: s.ui.RecentlyDeletedList, props: { accountUid: 'me' } })
  assert.ok(list.text.includes('지운 대화는 7일 동안 여기에 있다가 사라져요.')); assert.ok(!list.text.includes('상대방은 알 수 없어요'))
  assert.match(list.text, /민지모두에게 삭제함2일 남음하준대화 기록 삭제함2일 남음서윤대화 기록 삭제함2일 남음.*2일 남음지우2일 남음/); assert.ok(list.all.some(node => (node.props as { name?: string }).name === '하늘'), 'one\'s own name on one\'s own chat')
  const rows = list.all.filter(node => /\bdeleted-row\b(?!-)/.test(String(node.props.className))); assert.equal(rows.length, 5)
  for (let at = 0; at < 5; at++) { (rows[at]!.props.onClick as (event: unknown) => void)({ clientX: 1, clientY: 1 }); s.menus.at(-1)![1]!.onSelect(); await settle() }
  assert.deepEqual(s.asked.map(words => words.slice(0, 2)), [['민지님과의 대화를 삭제할까요?', '모두에게서 영구적으로 삭제돼요.'], ['하준님과의 지운 대화 기록을 삭제할까요?', '내 모든 기기에서 영구적으로 삭제돼요.\n상대방에게는 남아요.'],
    ['서윤님과의 지운 대화 기록을 삭제할까요?', '모두에게서 영구적으로 삭제돼요.'], ['지운 대화 기록을 삭제할까요?', '내 모든 기기에서 영구적으로 삭제돼요.'], ['지우님과의 대화를 삭제할까요?', '내 모든 기기에서 영구적으로 삭제돼요.\n상대방에게는 남아요.']])
  list.press('모두 영구 삭제'); await settle(); assert.deepEqual(s.asked.at(-1)!.slice(0, 2), ['지운 대화 5개를 삭제할까요?', '모두 영구적으로 삭제돼요. 되살릴 수 없어요.'])
  ;(rows[1]!.props.onClick as (event: unknown) => void)({ clientX: 1, clientY: 1 }); s.menus.at(-1)![0]!.onSelect(); await settle(); assert.equal(s.said.at(-1), '되살릴 메시지가 없어요'); (rows[2]!.props.onClick as (event: unknown) => void)({ clientX: 1, clientY: 1 }); s.menus.at(-1)![0]!.onSelect(); await settle(); assert.equal(s.said.at(-1), '대화 기록을 되살렸어요')
  list.end()
  const { ClearWords, SavedWords } = await import('../../src/renderer/src/dialogs/clear-history-box')
  for (const on of [false, true]) { bridge({ recentlyDeletedBothOn: async () => on }); const cannot = async (type: unknown, props: object): Promise<boolean> => { const drawn = mounted({ type: type as never, props: { accountUid: 'me', ...props } }); await settle(); const text = drawn.text; drawn.end(); return text.includes('되돌릴 수 없어요') }
    assert.deepEqual([await cannot(ClearWords, { direct: true, forEveryone: true }), await cannot(SavedWords, {}), await cannot(ClearWords, { direct: false, forEveryone: true }), await cannot(ClearWords, { direct: false, forEveryone: false })], [!on, !on, true, true]) }
})
test('#1182 what this device keeps of a chat goes when its history does — by the other side too — once, and not that of a chat that is whole', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2); const line = last(0, 2)
  const r = await open(server, () => { throw new Error('no call') }), gone: unknown[] = [], inside = r.session as unknown as { mediaFiles: { forgetRooms(rooms: unknown[]): void } }
  inside.mediaFiles.forgetRooms = rooms => { gone.push(...rooms) }; await later(100); assert.deepEqual(gone, [])
  server.room('r0', 'p0', { fields: { ...plain, ...flat, historyRevokedAt: wire(line) } }); server.publish(); await later(200); assert.deepEqual(gone, [{ chatId: 'r0', before: null }])
  // Written in since: only what was used before the boundary went.
  server.put('r1', 'new', Date.now(), 'p1'); server.room('r1', 'p1', { fields: { ...plain, historyRevokedAt: wire(last(1, 2)) } }); server.publish(); await later(200); assert.deepEqual(gone.slice(1), [{ chatId: 'r1', before: last(1, 2) }])
})
test('#1182 a file of a chat had back while this app runs may be refused for a while; one that was so when the list came has no such time', async () => {
  const server = new FakeFirestore(me, quick); rooms(server, 2); const line = last(0, 2), until = (r: Awaited<ReturnType<typeof open>>, id: string): number | undefined => (r.session as unknown as { index: Map<string, { settlesUntil?: number }> }).index.get(id)!.settlesUntil
  server.room('r0', 'p0', { fields: { ...plain, ...flat, historyRevokedAt: wire(line) } }); server.room('r1', 'p1', { fields: { ...plain, historyRestoredAt: wire(line) } })
  const r = await open(server, () => { throw new Error('no call') }); await later(100); assert.equal(until(r, 'r1'), undefined)
  server.room('r0', 'p0', { fields: { ...plain, historyRestoredAt: wire(Date.now()) } }); server.publish(); await later(200); assert.ok(until(r, 'r0')! > Date.now() + 60_000); assert.equal(until(r, 'r1'), undefined)
})
