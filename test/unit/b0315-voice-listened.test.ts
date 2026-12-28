import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { decodeDialog, decodeMessage, documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { featureSwitches } from '../../src/main/api/feature-switch'
import { FloodWaited } from '../../src/main/network/contracts'
import { contentReadListOf, listenedRoom, mediaUnread, type VoiceListenedSnapshot } from '../../src/shared/voice-listened'
import { contentReadRowsMax, executeContentRead } from '../../src/main/storage/content-read-table'
import { contentReadAnswer, ContentReads, contentReadTriesMax, sinceOf } from '../../src/main/messaging/content-read'
import { markContentReadWithFallback } from '../../src/main/messaging/send-fallback'
import type { ChatMessage, DialogSummary } from '../../src/shared/model'

// #179 (review 12-04 18:2x ②; contracts/voice-listened.md 검토 정함 ①–⑤; server plan
// reports/server/2026-12-04-plan-179-voice-listened-server.md): a voice or round video message keeps a dot until it is played
// (tdesktop HistoryItem::isUnreadMedia history_item.cpp:1863-1876, one's own too); playing a received one tells the server
// once — the device first (markContentsRead :1959-1975), by the socket's markContentRead or the callable markMorseContentRead
// (media_player_instance.cpp:924-926 → data_session.cpp:2049-2060). Only while voice_listened is on; before its `since`
// everything counts as played (⑤) — and with no `since` known nothing is drawn (Android 86234ea0). Server 7a4b52ce · talky
// eeb4cfd2 (review 19:25): a group's list is users/{me}/contentRead/{chatId} {items:[{id, at}], before} — played when its id
// is among the items or it was sent at or before `before`; the socket event markContentRead, the callable
// markMorseContentRead; PERSIST_FAILED is tried again.
const s = (stringValue: string) => ({ stringValue })
// As a document read over gRPC holds a time (longs as strings), not as letters.
const time = (seconds: number) => ({ timestampValue: { seconds: String(seconds), nanos: 0 } })
const room = (type: string, id: string): FirestoreDocument => ({ name: `${documents}/chats/${id}`, updateTime: { seconds: '5', nanos: 0 }, createTime: { seconds: '1', nanos: 0 },
  fields: { type: s(type), title: s('방'), participantUids: { arrayValue: { values: [s('me'), s('ann')] } },
    lastMessageAt: { timestampValue: { seconds: '1790000000', nanos: 0 } } } } as unknown as FirestoreDocument)
const doc = (chat: string, id: string, extra: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/chats/${chat}/messages/${id}`, updateTime: { seconds: '6', nanos: 0 },
  fields: { senderId: s('ann'), type: s('voice'), text: s(''), status: s('sent'), chatId: s(chat), createdAt: { timestampValue: { seconds: '1790000000', nanos: 0 } }, ...extra } } as unknown as FirestoreDocument)
const msg = (id: string, over: Partial<ChatMessage> = {}): ChatMessage => ({ id, chatId: 'c1', senderId: 'ann', kind: 'voice', text: '', position: { seconds: 1_790_000_000, nanoseconds: 0, id },
  encrypted: false, state: 'sent', system: false, edited: false, attachments: [], reactions: [], ...over } as unknown as ChatMessage)
const direct = { id: 'c1', kind: 'direct' } as DialogSummary, group = { id: 'g1', kind: 'group' } as DialogSummary
const on = (over: Partial<VoiceListenedSnapshot> = {}): VoiceListenedSnapshot => ({ on: true, since: 1_700_000_000_000, chatId: null, ids: [], before: null, heard: [], ...over })

test('VL-1 a voice or round video message carries contentReadAt; nothing else does', () => {
  const dm = decodeDialog(room('direct', 'c1'), 'me')
  assert.equal(decodeMessage(doc('c1', 'v1', { contentReadAt: time(1_790_000_100) }), dm)!.contentReadAt, 1_790_000_100_000)
  assert.equal(decodeMessage(doc('c1', 'r1', { type: s('video'), isCircleVideo: { booleanValue: true }, contentReadAt: time(1_790_000_200) }), dm)!.contentReadAt, 1_790_000_200_000)
  assert.equal(decodeMessage(doc('c1', 'v2', {}), dm)!.contentReadAt, undefined)
  assert.equal(decodeMessage(doc('c1', 'i1', { type: s('image'), contentReadAt: time(1_790_000_100) }), dm)!.contentReadAt, undefined)
  assert.equal(decodeMessage(doc('c1', 'v3', { contentReadAt: s('soon') }), dm)!.contentReadAt, undefined)
})

test('VL-2 the dot: who has played it, by room', () => {
  assert.equal(mediaUnread(msg('a'), 'me', direct, on()), true, 'received, not played')
  assert.equal(mediaUnread(msg('a', { contentReadAt: 1 }), 'me', direct, on()), false, '1:1: played (here or on my other device)')
  assert.equal(mediaUnread(msg('a'), 'me', direct, on({ heard: ['a'] })), false, 'played on this device, not seen back yet')
  assert.equal(mediaUnread(msg('a', { senderId: 'me' }), 'me', direct, on()), true, 'my own, the other side has not played it')
  assert.equal(mediaUnread(msg('a', { senderId: 'me', contentReadAt: 1 }), 'me', direct, on()), false)
  assert.equal(mediaUnread(msg('a', { kind: 'video', circular: true }), 'me', direct, on()), true, 'a round video')
  for (const other of [{ kind: 'video' as const }, { kind: 'image' as const }, { encrypted: true }, { system: true }, { state: 'pending' as const }])
    assert.equal(mediaUnread(msg('a', other), 'me', direct, on()), false, JSON.stringify(other))
  assert.equal(mediaUnread(msg('a'), 'me', direct, on({ on: false })), false, 'switch off')
  assert.equal(mediaUnread(msg('a'), 'me', direct, on({ since: null })), false, 'no since known: nothing drawn (Android)')
  assert.equal(mediaUnread(msg('a'), 'me', direct, on({ since: 1_790_000_001_000 })), false, 'before since (⑤)')
  assert.equal(mediaUnread(msg('a'), 'me', direct, on({ since: 1_789_999_999_000 })), true)
  for (const other of [{ id: 'memo_me', kind: 'direct' }, { id: 's1', kind: 'secret' }, { id: 'n1', kind: 'direct', service: true }])
    assert.equal(listenedRoom(other as DialogSummary), false, JSON.stringify(other))
  const g = (id: string, over: Partial<ChatMessage> = {}) => msg(id, { chatId: 'g1', ...over })
  assert.equal(mediaUnread(g('a', { contentReadAt: 1 }), 'me', group, on({ chatId: 'g1' })), true, 'group: another member played it, not me')
  assert.equal(mediaUnread(g('a'), 'me', group, on({ chatId: 'g1', ids: ['a'] })), false, 'on my list')
  assert.equal(mediaUnread(g('a'), 'me', group, on()), false, 'my list not read yet: no dot rather than one that goes')
  assert.equal(mediaUnread(g('a', { senderId: 'me' }), 'me', group, on()), true, 'my own: until the first other member')
  assert.equal(mediaUnread(g('a', { senderId: 'me', contentReadAt: 1 }), 'me', group, on()), false)
  assert.equal(mediaUnread(g('a'), 'me', group, on({ chatId: 'g1', before: 1_790_000_000_000 })), false, 'sent at or before `before`')
  assert.equal(mediaUnread(g('a'), 'me', group, on({ chatId: 'g1', before: 1_789_999_999_000 })), true, 'after it')
  const item = (id: unknown) => ({ mapValue: { fields: { id: typeof id === 'string' ? s(id) : { integerValue: '7' }, at: time(1_790_000_000) } } })
  assert.deepEqual(contentReadListOf({ items: { arrayValue: { values: [item('a'), item(7), item('b/c'), item('d')] } }, before: time(1_790_000_000) } as never),
    { ids: ['a', 'd'], before: 1_790_000_000_000 })
  assert.deepEqual(contentReadListOf(undefined), { ids: [], before: null })
})

test('VL-3 kept on the device until told: one row each, a thousand at most', () => {
  const db = new Database(':memory:')
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  db.exec(/CREATE TABLE IF NOT EXISTS content_reads \([^;]+\);/.exec(worker)![0])
  executeContentRead(db, { kind: 'content-read-add', chatId: 'c1', messageId: 'm1', at: 1 })
  executeContentRead(db, { kind: 'content-read-add', chatId: 'c1', messageId: 'm1', at: 2 })
  assert.deepEqual(executeContentRead(db, { kind: 'content-read-list' }), [{ chatId: 'c1', messageId: 'm1', at: 1 }])
  executeContentRead(db, { kind: 'content-read-done', chatId: 'c1', messageId: 'm1' })
  assert.deepEqual(executeContentRead(db, { kind: 'content-read-list' }), [])
  for (let i = 0; i < contentReadRowsMax + 5; i++) executeContentRead(db, { kind: 'content-read-add', chatId: 'c1', messageId: `m${i}`, at: i + 10 })
  const rows = executeContentRead(db, { kind: 'content-read-list' }) as { messageId: string }[]
  assert.equal(rows.length, contentReadRowsMax)
  assert.equal(rows[0]!.messageId, 'm5', 'the oldest went')
  assert.match(worker, /DELETE FROM content_reads; DELETE FROM draft_clear;[\s\S]*DELETE FROM content_reads; DELETE FROM draft_clear;/, 'another account and a purge empty it')
})

test('VL-4 the device first, told once; refused ends it; no answer waits and goes again; bounded', async () => {
  const rows: { chatId: string; messageId: string; at: number }[] = []
  const store = async <T,>(command: { kind: string; chatId?: string; messageId?: string; at?: number }): Promise<T> => {
    if (command.kind === 'content-read-list') return [...rows] as T
    if (command.kind === 'content-read-add') rows.push({ chatId: command.chatId!, messageId: command.messageId!, at: command.at! })
    if (command.kind === 'content-read-done') rows.splice(rows.findIndex(row => row.messageId === command.messageId), 1)
    return null as T
  }
  const timers: { run: () => void; ms: number }[] = []
  let answers: (() => Promise<'done' | 'refused'>)[] = [], sent = 0, changed = 0
  const reads = new ContentReads({ store: store as never, changed: () => { changed++ }, timer: (run, ms) => { timers.push({ run, ms }); return () => {} },
    send: async () => { sent++; return answers.shift()!() } })
  answers = [async () => 'done']
  const marked = reads.mark('c1', 'm1')
  assert.deepEqual(reads.heardIn('c1'), ['m1'], 'counted at once'); assert.ok(changed >= 1)
  await marked; await new Promise(resolve => setImmediate(resolve))
  assert.equal(sent, 1); assert.deepEqual(rows, [], 'done: the row goes')
  await reads.mark('c1', 'm1'); assert.equal(sent, 1, 'once')
  answers = [async () => { throw new Error('line') }, async () => 'refused']
  await reads.mark('c1', 'm2'); await new Promise(resolve => setImmediate(resolve))
  assert.equal(timers.at(-1)!.ms, 2000, 'no answer: again after 2 s'); assert.equal(rows.length, 1)
  timers.at(-1)!.run(); await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(rows, [], 'refused: ends'); assert.deepEqual(reads.heardIn('c1').sort(), ['m1', 'm2'], 'its dot stays off')
  answers = [async () => { throw new FloodWaited('wait', 7000) }, async () => 'done']
  await reads.mark('c1', 'm3'); await new Promise(resolve => setImmediate(resolve))
  assert.equal(timers.at(-1)!.ms, 7000, 'FLOOD_WAIT: its own time')
  timers.at(-1)!.run(); await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve))
  answers = Array.from({ length: contentReadTriesMax }, () => async () => { throw new Error('line') })
  await reads.mark('c1', 'm4'); await new Promise(resolve => setImmediate(resolve))
  for (let i = 1; i < contentReadTriesMax; i++) { timers.at(-1)!.run(); await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve)) }
  assert.deepEqual(rows, [], `${contentReadTriesMax} tries without an answer let it go`)
  const later = new ContentReads({ store: (async (command: { kind: string }) => command.kind === 'content-read-list' ? [{ chatId: 'c9', messageId: 'k', at: 1 }] : null) as never,
    changed: () => {}, send: async () => { sent++; return 'done' } })
  const before = sent; await later.load(); await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(later.heardIn('c9'), ['k']); assert.equal(sent, before + 1, 'kept across a restart and told')
})

test('VL-5 the answer and the two ways', async () => {
  assert.equal(contentReadAnswer({ ok: true, chatId: 'c1', messageId: 'm1' }), 'done')
  assert.equal(contentReadAnswer({ ok: false, error: 'invalidTarget' }), 'refused')
  assert.equal(contentReadAnswer({ ok: false, error: 'NOT_PARTICIPANT' }), 'refused')
  assert.equal(contentReadAnswer('?'), 'refused', 'an answer of no known form ends it')
  assert.throws(() => contentReadAnswer({ ok: false, error: 'PERSIST_FAILED' }), 'not kept this time: tried again')
  assert.throws(() => contentReadAnswer({ ok: false, error: 'FLOOD_WAIT', retryAfterMs: 3000 }), (error: unknown) => error instanceof FloodWaited && error.waitMs === 3000)
  const network = { online: true, onlineSince: 0, whenOnline: async () => {} }
  const socket = { whenSendable: async () => true, notSendableSince: () => null, send: async () => { throw new Error() }, markRead: async () => { throw new Error() },
    markContentRead: async (chatId: string, messageId: string) => ({ ok: true, chatId, messageId }) }
  let called = ''
  const callable = async (name: string, data: Record<string, unknown>) => { called = `${name} ${data.chatId} ${data.messageId}`; return { ok: true } }
  assert.equal(await markContentReadWithFallback('c1', 'm1', new AbortController().signal, socket as never, callable as never, undefined, network), 'done')
  assert.equal(called, '', 'the socket first')
  const noSocket = { ...socket, whenSendable: async () => false, notSendableSince: () => 0 }
  assert.equal(await markContentReadWithFallback('c1', 'm1', new AbortController().signal, noSocket as never, callable as never, undefined, network), 'done')
  assert.equal(called, 'markMorseContentRead c1 m1', 'the callable when it cannot')
  assert.equal(sinceOf({ name: 'x', fields: { since: time(1_790_000_000) } } as unknown as FirestoreDocument), 1_790_000_000_000)
  assert.equal(sinceOf(null), null)
  assert.equal((featureSwitches as Record<string, string>).voice_listened, 'voiceListened')
})

test('VL-6 wired: played → told; the dot drawn; nothing while locked', () => {
  const bar = readFileSync('src/renderer/src/history/playback-bar.tsx', 'utf8')
  assert.match(bar, /listenedNow\(next\.accountUid, next\.chatId, next\.messageId, playlistOf\(next\.accountUid, next\.chatId\)\)/)
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  // #631: a round video plays by itself, silent; only the player's own sound tells (startPlayback), and its dot stays till then.
  const round = readFileSync('src/renderer/src/history/round-video.tsx', 'utf8')
  for (const [name, text] of [['voice', message], ['round video', round]] as const) assert.equal(text.match(/\{unread && <MediaUnreadDot \/>\}/g)?.length, 1, name)
  assert.equal(round.match(/startPlayback\(\{/g)?.length, 1); assert.doesNotMatch(round, /listenedNow|markContentRead/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('mark-content-read', \(uid, chatId, messageId\) => screenLocked \? false/)
  assert.match(main, /voiceListened: appLocked \|\| !active \? null : active\.voiceListenedSnapshot\(\)/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /markContentRead: \(uid, chatId, messageId\) => ipcRenderer\.invoke\('morse:mark-content-read'/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(this\.closed \|\| this\.locked \|\| !this\.voiceListened\.on \|\| !listenedRoom\(this\.index\.get\(chatId\)\?\.summary\)\) return false/)
  assert.match(session, /if \(locked\) this\.followContentReads\(null\)/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json'])
    assert.ok((JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)['아직 재생하지 않음'], file)
})
