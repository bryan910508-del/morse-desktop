import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeForward, executeShareText } from '../../src/main/storage/forward-table'
import { executeForwardBatch } from '../../src/main/storage/forward-batch-table'
import { executeForwardTexts } from '../../src/main/storage/forward-text-batch-table'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import * as outbox from '../../src/main/messaging/outbox'
import { NotEmitted } from '../../src/main/network/contracts'
import { documents, ReadFailure, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import type { StoredIntent } from '../../src/main/storage/delivery-protocol'
import type { SendWire } from '../../src/shared/model'
import { maxForwardMessages } from '../../src/shared/forward-batch'
import { maxForwardTargets } from '../../src/shared/forward'

// The 1-07 build's independent review (reports/review/2026-12-20-0107-desktop-independent-review.md 1 · 2 · 3 · 5) and #434 (review 12-20 17:2x).
const read = (path: string): string => readFileSync(path, 'utf8'), sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const me = 'RAk6me'
function store(): Database.Database {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL, descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));`)
  return db
}
const source = (n: number) => ({ chatId: 'src', messageId: `s${n}`, version: '1:0' }), many = <T,>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i))
const batch = (id: string, messages: number, chats: number) => ({ id, sources: many(messages, source), targets: many(chats, c => ({ chatId: `c${c}`, messageIds: many(messages, m => `${id}-${c}-${m}`) })) })
const count = (db: Database.Database): number => (db.prepare('SELECT COUNT(*) AS n FROM intents').get() as { n: number }).n
const written = (db: Database.Database, n: number): void => { for (let i = 0; i < n; i++) db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES(?,?,?,?,?,'queued')").run(`w${i}`, 'c0', '{}', '', 1) }
const texts = (n: number) => many(n, i => ({ kind: 'text' as const, text: `t${i}`, isSilent: false }))

test('1: everything that can be chosen fits an empty queue — ten messages into as many chats as can be chosen', () => {
  const db = store(); executeForwardBatch(db, me, { kind: 'enqueue-forward-batch', request: batch('op', maxForwardMessages, maxForwardTargets), content: texts(maxForwardMessages) } as never)
  assert.equal(count(db), maxForwardMessages * maxForwardTargets)
  assert.throws(() => executeForwardBatch(db, me, { kind: 'enqueue-forward-batch', request: batch('op2', 1, 1), content: texts(1) } as never), (error: { deliveryCode?: string }) => error.deliveryCode === 'capacity', 'no more than that at once')
  const plain = store(); executeForwardTexts(plain, me, { kind: 'enqueue-forward-texts', request: batch('op', maxForwardMessages, maxForwardTargets), content: many(10, i => ({ text: `t${i}`, isSilent: false })) } as never)
  assert.equal(count(plain), maxForwardMessages * maxForwardTargets)
})

test('1: messages written by hand do not take a forward\'s places, nor copies theirs', () => {
  const db = store(); written(db, 100); executeForward(db, me, { kind: 'enqueue-forward', request: { id: 'op', source: source(0), targets: many(20, i => ({ chatId: `c${i}`, messageId: `n${i}` })) }, text: 'x', isSilent: false } as never)
  executeShareText(db, me, { kind: 'enqueue-share-text', request: { id: 'op2', targets: many(20, i => ({ chatId: `c${i}`, messageId: `p${i}` })) }, text: 'x' } as never); assert.equal(count(db), 140)
  for (const path of ['delivery-worker.ts', 'upload-table.ts', 'sticker-reference-table.ts', 'story-reply-send-table.ts', 'notice-reply-table.ts']) assert.match(read(`src/main/storage/${path}`), /writtenQueued\(db\)/, path)
  assert.match(read('src/main/messaging/outbox.ts'), /rows\.filter\(row => !row\.forwardOperationId\)\.length >= maxQueuedMessages/)
})

// The real queue, against a server that answers at once.
function queue(t: TestContext) {
  const rows: StoredIntent[] = [], sent: string[] = [], dialogs = new Map<string, unknown>(), state = { leaves: true }; let sequence = 0
  const auth = { signal: new AbortController().signal, storageScope: 'test', sender: { ready: true, send: async (wire: SendWire) => {
    await sleep(1); if (!state.leaves) throw new NotEmitted('not'); sent.push(wire.id); return { id: wire.id, chatId: wire.chatId, senderId: me, createdAt: 1, alreadyExisted: false } } } }
  const pump = new outbox.OutboxPump(me, '/nowhere', auth as never, new Promise<void>(() => {}), () => ({ ready: true, dialogs, reader: { query: async () => [] } }) as never, () => {}, () => {})
  const inner = pump as unknown as Record<string, unknown> & { kick(): void }, at = (id: string) => rows.findIndex(row => row.id === id)
  inner.opening = Promise.resolve(); inner.initialized = true
  inner.repository = { async call(command: { kind: string; id: string; state: StoredIntent['state']; reason: string }) {
    const row = rows[at(command.id)]
    switch (command.kind) {
      case 'list': return rows.map(item => ({ ...item }))
      case 'claim': if (row?.state !== 'queued') return false; row.state = 'uncertain'; row.reason = 'ack-pending'; return true
      case 'release-unemitted': if (row) { row.state = 'queued'; row.reason = '' } return null
      case 'state': if (row) { row.state = command.state; row.reason = command.reason } return null
      case 'finish': if (row) rows.splice(at(command.id), 1); return null
      default: return []
    } }, close: async () => {} }
  t.after(() => pump.close(false))
  return { rows, sent, state, kick: () => inner.kick(), write(id: string, chatId: string, forwardOperationId?: string) {
    dialogs.set(chatId, { id: chatId, kind: 'group', participantUids: [me], composeAccess: true, canSend: true })
    rows.push({ id, chatId, sequence: ++sequence, state: 'queued', reason: '', createdAt: sequence, wire: { id, chatId, senderId: me, type: 'text', text: id }, ...(forwardOperationId ? { forwardOperationId } : {}) } as unknown as StoredIntent) } }
}
const until = async (ready: () => boolean, what: string): Promise<void> => { const end = Date.now() + 6000; while (!ready()) { if (Date.now() > end) throw new Error(`not seen: ${what}`); await sleep(5) } }

test('2 (#434): eighty in a minute at most, the last five of them for what is written by hand', async t => {
  const q = queue(t); for (let i = 0; i < 100; i++) q.write(`c${i}`, `r${i}`, 'op'); q.kick(); await until(() => q.sent.length >= 75, 'seventy-five'); await sleep(150)
  assert.equal(q.sent.length, 75); for (let i = 0; i < 7; i++) q.write(`w${i}`, 'w'); q.kick(); await until(() => q.sent.length >= 80, 'five written'); await sleep(150)
  assert.deepEqual(q.sent.slice(75), ['w0', 'w1', 'w2', 'w3', 'w4']); assert.equal(q.rows.length, 27); assert.ok(q.rows.every(row => row.state === 'queued'), 'the rest wait, none failed')
})

test('2 (#434): a send that never left does not count', async t => {
  const q = queue(t); q.state.leaves = false; q.write('c0', 'r0', 'op')
  for (let i = 0; i < 3; i++) { q.kick(); await sleep(30) }
  q.state.leaves = true; for (let i = 1; i < 90; i++) q.write(`c${i}`, `r${i}`, 'op'); q.kick(); await until(() => q.sent.length >= 75, 'seventy-five'); await sleep(100); assert.equal(q.sent.length, 75)
})

test('3: quitting with the box open gives its caption back to the field before the drafts are written', async () => {
  const text = await import('../../src/renderer/src/history/composer-text'), drafts = await import('../../src/renderer/src/app/drafts')
  let held = '쓰던 글'; const saved: string[] = []
  const leave = text.registerComposerField('me', 'c1', { text: () => held, clear: () => { held = '' }, restore: value => { held = value } })
  const flush = async (): Promise<void> => { saved.push(held) }
  drafts.draftFlushers.add(flush); const taken = text.takeComposerText('me', 'c1', 'media')!; assert.equal(held, '')
  const box = (): void => { drafts.heldWords.delete(box); void taken.giveBack('고친 설명') }
  drafts.heldWords.add(box); await drafts.flushDrafts(); assert.deepEqual(saved, ['고친 설명'])
  // The room left meanwhile: the words go to its draft, and the quit waits for that write.
  leave(); drafts.draftFlushers.delete(flush); let done = false
  const gone = (): void => { drafts.heldWords.delete(gone); void text.giveBackFieldText('me', 'c1', '떠난 방', async () => { await sleep(30); done = true }) }
  drafts.heldWords.add(gone); await drafts.flushDrafts(); assert.equal(done, true)
  const view = read('src/renderer/src/boxes/send-files-box.tsx')
  assert.match(view, /heldWords\.add\(leave\)/); assert.match(view, /sender\.giveBack\?\.\(latest \?\? /); assert.match(view, /onCaption\?\.\(caption\)/)
})

// 4: a room of two hundred, its first thirty shown.
const chatId = 'chat1', base = 1_750_000_000
const doc = (n: number): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/m${String(n).padStart(3, '0')}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } }, senderId: { stringValue: 'peer' }, text: { stringValue: `t${n}` }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)
test('4: a page above that fails keeps what is on screen, and the next reading of it goes on', async () => {
  let fails = true, events: WatchEvents | null = null
  const reader = { watch: (target: { query?: unknown }, _s: AbortSignal, next: WatchEvents) => { if (target.query) events = next; return () => {} },
    query: async (_p: string, q: { limit: { value: number }; startAt: { values: { timestampValue: { seconds: string } }[] } }) => { if (fails) throw new ReadFailure('network')
      const before = Number(q.startAt.values[0]!.timestampValue.seconds) - base; return many(before - 1, i => doc(before - 1 - i)).slice(0, q.limit.value) } } as unknown as FirestoreReader
  const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: ['me', 'peer'], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' }, pinned: false, pinVersion: '', muted: false, archived: false, top: null },
    cutoff: null, participantNames: { me: 'me', peer: 'peer' }, accountUid: 'me' } as unknown as ReadDialog
  let revision = 0; const history = new HistoryReader(dialog, reader, () => {}, () => ++revision); history.start()
  events!.snapshot(new Map(many(31, i => doc(200 - i)).map(row => [row.name, row]))); events!.state?.('ready')
  assert.equal(history.snapshot.messages.length, 30); const before = history.snapshot.before!
  await assert.rejects(history.older(before)); assert.equal(history.snapshot.status, 'ready'); assert.equal(history.snapshot.messages.length, 30); assert.equal(history.snapshot.hasMore, true)
  fails = false; await history.older(history.snapshot.before!); assert.equal(history.snapshot.messages.length, 110)
  const view = read('src/renderer/src/history/history-widget.tsx')
  assert.match(view, /performance\.now\(\) < pageRetryAt\.current/); assert.match(view, /void loadOlder\(bottom\.current, true\)/)
})

test('5: files dropped on «파일» are as many as the picker takes; pictures stay ten', () => {
  for (const path of ['src/preload/index.ts', 'src/main/index.ts']) assert.match(read(path), /\(mode === 'media' && (files|paths)\.length > maxAlbumPhotos\)/, path)
})

test('1: a forward that does not fit names the forwards\' own number', () => {
  const outbox = read('src/main/messaging/outbox.ts'), from = outbox.indexOf('  async enqueueForward('), part = outbox.slice(from, outbox.indexOf('  pickAttachment(', from))
  assert.ok(from > 0); const told = part.split('\n').filter(line => line.includes("=== 'capacity'")); assert.equal(told.length, 5)
  for (const line of told) { assert.match(line, /, \[maxForwardCopies\]\)\)$/); const key = /tr\('([^']+)'/.exec(line)![1]!; assert.match(key, /\{0\}개/)
    for (const language of ['en', 'ru', 'ja']) assert.match((JSON.parse(read(`src/shared/i18n/${language}.json`)) as Record<string, string>)[key] ?? '', /\{0\}/, `${language} ${key}`) }
})
