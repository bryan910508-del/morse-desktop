import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import * as shared from '../../src/shared/presence'
import * as mainPresence from '../../src/main/accounts/presence'

// Review 12-01 11:0x ② (#74 ②4-2, contracts/group-online-count.md §6 · 덧, server 40a0a242): a group with more than 48
// other members draws «M명 온라인» from the server's groupOnlineCount — members only, online only, kept 60 s, null for
// 48 or fewer others and above 1000 members. Asked when the group opens and every 60 s while it is in front; not while the
// window is behind. online ≥ 1 → «참여자 N명, (online + 1)명 온라인» (this viewer with them); 0 or null → «참여자 N명»; a
// refusal or failure keeps the last count, else «참여자 N명» — an older server without the function (NOT_FOUND) too.
// Telegram asks messages.getOnlines for the count alone (TI ChatOnlineMembers.swift:6-25, again every 30 s
// PeerChannelMemberCategoriesContextsManager.swift:80-96; TA MessagesController.java:10745-10765, 5 min) and takes any
// error as 0 (ChatOnlineMembers.swift:22-24).
const api = shared as unknown as {
  groupOnlineAnswer?(raw: unknown): number | null
  servedGroupOnline?(value: { chatId: string; online: number } | null | undefined, chatId: string): number
  groupCountedByServer?(participantUids: readonly string[], me: string, excluded?: string): boolean
}
const others = (count: number) => Array.from({ length: count }, (_, index) => `u${index}`)

test('G-1 the answer: a whole number of others online, anything else no count', () => {
  assert.equal(typeof api.groupOnlineAnswer, 'function', 'groupOnlineAnswer')
  assert.equal(api.groupOnlineAnswer!({ ok: true, online: 3, members: 80, at: 1 }), 3)
  assert.equal(api.groupOnlineAnswer!({ ok: true, online: 0, members: 80, at: 1 }), 0)
  for (const raw of [{ ok: true, online: null, members: 80 }, { ok: true, online: -1 }, { ok: true, online: 2.5 }, { ok: true, online: '3' }, { online: 3 }, null, 'x'])
    assert.equal(api.groupOnlineAnswer!(raw), null, JSON.stringify(raw))
})

test('G-2 only a group above the watch bound is asked, and its count is drawn with this viewer', () => {
  assert.equal(api.groupCountedByServer!(['me', ...others(49)], 'me'), true)
  assert.equal(api.groupCountedByServer!(['me', ...others(48)], 'me'), false)
  assert.equal(api.groupCountedByServer!(['me', 'owner', ...others(48)], 'me', 'owner'), false, 'a discussion\'s owner is not one of them')
  assert.equal(api.servedGroupOnline!({ chatId: 'g', online: 4 }, 'g'), 5)
  assert.equal(api.servedGroupOnline!({ chatId: 'g', online: 0 }, 'g'), 0)
  assert.equal(api.servedGroupOnline!({ chatId: 'g', online: 4 }, 'h'), 0, 'another group')
  assert.equal(api.servedGroupOnline!(null, 'g'), 0)
  assert.equal(shared.groupStatusText(80, api.servedGroupOnline!({ chatId: 'g', online: 4 }, 'g')), '참여자 80명, 5명 온라인')
  assert.equal(shared.groupStatusText(80, api.servedGroupOnline!({ chatId: 'g', online: 0 }, 'g')), '참여자 80명')
})

// Timers mocked and the clock injected: each step is exact, not a margin of milliseconds under load.
const flush = () => new Promise(resolve => setImmediate(resolve))
function counter(reply: (chatId: string) => Promise<unknown>, period = 60000) {
  type Counter = { setChat(chatId: string | null): void; setFront(front: boolean): void; close(): void; readonly snapshot: { chatId: string; online: number } | null }
  const GroupOnlineCount = (mainPresence as unknown as { GroupOnlineCount?: new (ask: (chatId: string) => Promise<unknown>, changed: () => void, period?: number, now?: () => number) => Counter }).GroupOnlineCount
  assert.equal(typeof GroupOnlineCount, 'function', 'GroupOnlineCount')
  const asked: string[] = []
  let clock = 1_000_000
  const count = new GroupOnlineCount!(async chatId => { asked.push(chatId); return await reply(chatId) }, () => {}, period, () => clock)
  const pass = async (ms: number) => { clock += ms; mock.timers.tick(ms); await flush() }
  return { count, asked, pass }
}

test('G-3 asked when the group opens and again each 60 s while in front; not while the window is behind', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const { count, asked, pass } = counter(async () => ({ ok: true, online: 2, members: 80, at: 1 }))
    count.setChat('g')
    await pass(1000)
    assert.deepEqual(asked, [], 'not while behind')
    count.setFront(true)
    await pass(0)
    assert.deepEqual(asked, ['g'])
    assert.deepEqual(count.snapshot, { chatId: 'g', online: 2 })
    await pass(59000)
    assert.deepEqual(asked, ['g'], 'not before 60 s')
    await pass(1000)
    assert.deepEqual(asked, ['g', 'g'], 'again at 60 s')
    count.setFront(false)
    await pass(180000)
    assert.equal(asked.length, 2, 'stopped behind')
    count.setFront(true)
    await pass(0)
    assert.equal(asked.length, 3, 'at once in front again after 60 s')
    count.setFront(false); count.setFront(true)
    await pass(0)
    assert.equal(asked.length, 3, 'in front again within 60 s: waits for its turn')
    count.close()
  } finally { mock.timers.reset() }
})

test('G-4 another group drops the count and asks at once; a failure keeps the last; null and an old server give none', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    let answer: () => Promise<unknown> = async () => ({ ok: true, online: 5, members: 80, at: 1 })
    const { count, asked, pass } = counter(() => answer())
    count.setFront(true); count.setChat('g')
    await pass(0)
    assert.deepEqual(count.snapshot, { chatId: 'g', online: 5 })
    answer = async () => { throw Object.assign(new Error('rate'), { code: 'resource-exhausted' }) }
    await pass(60000)
    assert.equal(asked.length, 2)
    assert.deepEqual(count.snapshot, { chatId: 'g', online: 5 }, 'kept after a refusal, not asked again before its turn')
    await pass(1000)
    assert.equal(asked.length, 2)
    answer = async () => ({ ok: true, online: null, members: 80, at: 1 })
    await pass(59000)
    assert.equal(count.snapshot, null, 'null: no count')
    answer = async () => ({ ok: true, online: 7, members: 900, at: 1 })
    count.setChat('h')
    assert.equal(count.snapshot, null)
    await pass(0)
    assert.deepEqual(asked.slice(-1), ['h'])
    assert.deepEqual(count.snapshot, { chatId: 'h', online: 7 })
    answer = async () => { throw Object.assign(new Error('NOT_FOUND'), { code: 'not-found' }) }
    count.setChat('k')
    await pass(0)
    assert.equal(count.snapshot, null, 'an old server: no count')
    count.setChat(null)
    const before = asked.length
    await pass(120000)
    assert.equal(asked.length, before, 'no group, no ask')
    count.close()
  } finally { mock.timers.reset() }
})

test('G-5 wired: the open chat sets it, main asks the callable, the snapshot and both headers read it', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.presence\.setGroupCount\(group && groupCountedByServer\(summary\.participantUids, this\.profile\.uid, discussionOwner\(summary\)\) \? chatId : null\)/)
  assert.match(session, /this\.presence\?\.setPeers\('chat', \[\]\); this\.presence\?\.setPeers\('group', \[\]\); this\.presence\?\.setGroupCount\(null\)/)
  const presence = readFileSync('src/main/accounts/presence.ts', 'utf8')
  assert.match(presence, /callMorseFunction\(this\.credentials, 'groupOnlineCount', \{ chatId \}, this\.credentials\.signal\)/)
  assert.match(presence, /this\.groupCount\.setFront\(this\.online && this\.watching\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /groupServerOnline: appLocked \|\| !active \? null : active\.presence\.groupServerOnline\(\)/)
  const hook = readFileSync('src/renderer/src/app/presence.ts', 'utf8')
  assert.match(hook, /useDesktop\(snapshot => peers\.length \? 0 : servedGroupOnline\(snapshot\?\.groupServerOnline, chatId\)\)/)
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /useGroupOnline\(accountUid, group && dialog \? dialog\.participantUids : noPeople, group && dialog \? discussionOwner\(dialog\) : '', group && dialog \? dialog\.id : ''\)/)
  assert.match(readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8'), /useGroupOnline\(accountUid, dialog\.participantUids, discussionOwner\(dialog\), dialog\.id\)/)
})
