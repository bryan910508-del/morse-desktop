import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { AccountSession } from '../../src/main/accounts/session'
import { prepareForwardCopies, type ScheduledForwardInput } from '../../src/main/accounts/scheduled-forward'
import * as outbox from '../../src/main/messaging/outbox'
import { withForwardComment, type ForwardComment } from '../../src/main/storage/forward-comment'
import { executeForwardTexts, type ForwardTextBatchCommand } from '../../src/main/storage/forward-text-batch-table'
import { executeShareText, type ShareTextCommand } from '../../src/main/storage/forward-table'
import { forwardJobsTable } from '../../src/main/storage/forward-job-protocol'
import { inquiryForwardRequest, type InquiryForwardOutcome, type InquiryForwardRequest } from '../../src/shared/channel-inquiries'
import { channelPostForwardRequest } from '../../src/shared/channel-share'
import { forwardRequest } from '../../src/shared/forward'
import { forwardBatchRequest } from '../../src/shared/forward-batch'
import { forwardSheetScheduleRequest } from '../../src/shared/forward-sheet'

// #355 (tdesktop share_box.cpp:2184-2191 · window_peer_menu.cpp:3576-3583 @be80088b6): the words written in the share box go to every chat chosen as
// the person's own message, before what is forwarded there — once, and never without the forward.
const me = 'RAk6me', source = { chatId: 'src1', messageId: 'm1', version: '1700000000:0' }
function store() {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);`)
  db.exec(forwardJobsTable)
  const waiting = () => (db.prepare('SELECT wire FROM intents ORDER BY sequence').all() as { wire: string }[]).map(row => JSON.parse(row.wire) as Record<string, unknown>)
  const send = (command: ForwardTextBatchCommand & { comment?: ForwardComment }) => withForwardComment(db, me, command as never, () => executeForwardTexts(db, me, command))
  return { db, waiting, send }
}
const command = (chats: string[], comment?: Partial<ForwardComment>): ForwardTextBatchCommand & { comment?: ForwardComment } => ({ kind: 'enqueue-forward-texts',
  request: { id: 'op1', sources: [source], targets: chats.map(chatId => ({ chatId, messageIds: [`f-${chatId}`] })) }, content: [{ text: '원본', isSilent: false }], topics: { c2: 'topic1' },
  ...(comment ? { comment: { id: 'comment1', text: '이거 봐', isSilent: false, messageIds: Object.fromEntries(chats.map(chatId => [chatId, `w-${chatId}`])), ...comment } } : {}) })

test('each chat takes the words first, as the person\'s own message in its topic, and the forward after them', () => {
  const { waiting, send } = store()
  send(command(['c1', 'c2'], { isSilent: true }))
  const rows = waiting(), of = (chatId: string) => rows.filter(row => row.chatId === chatId).map(row => row.id)
  assert.deepEqual([of('c1'), of('c2')], [['w-c1', 'f-c1'], ['w-c2', 'f-c2']])
  assert.deepEqual(rows.find(row => row.id === 'w-c1'), { id: 'w-c1', chatId: 'c1', senderId: me, type: 'text', text: '이거 봐', isSilent: true, isEncrypted: false, protocolVersion: 3 }, 'no forward header')
  assert.equal(rows.find(row => row.id === 'w-c2')!.categoryId, 'topic1')
})

test('pressed again, the words do not go twice; a forward that is refused leaves none behind', () => {
  const again = store()
  again.send(command(['c1'], {})); again.send(command(['c1'], { id: 'comment2', messageIds: { c1: 'w2-c1' } }))
  assert.deepEqual(again.waiting().map(row => row.id), ['w-c1', 'f-c1'])
  const refused = store()
  refused.db.prepare("INSERT INTO intents(id,chat_id,digest,created_at,state) VALUES('f-c1','c1','x',0,'queued')").run()
  assert.throws(() => refused.send(command(['c1'], {})))
  assert.equal((refused.db.prepare("SELECT COUNT(*) AS n FROM intents WHERE id LIKE 'w-%'").get() as { n: number }).n, 0)
  assert.equal((refused.db.prepare('SELECT COUNT(*) AS n FROM forward_jobs').get() as { n: number }).n, 0)
})

test('more chats than the queue has room for: each has its words before its forward, however the two jobs are fed', () => {
  const { waiting, send } = store(), chats = Array.from({ length: 120 }, (_, index) => `c${index}`)
  send(command(chats, {}))
  const ids = waiting().map(row => String(row.id))
  assert.ok(ids.length > 0 && ids.length <= 100)
  for (const id of ids.filter(id => id.startsWith('f-'))) assert.ok(ids.indexOf(id.replace('f-', 'w-')) >= 0 && ids.indexOf(id.replace('f-', 'w-')) < ids.indexOf(id), id)
})

test('a channel post: the words are each chat\'s first message, and make the 1:1 that is not made yet; a press again, or one refused, as above', () => {
  const { db, waiting } = store()
  const post = (over: Partial<ForwardComment> = {}): ShareTextCommand => ({ kind: 'enqueue-share-text', text: '카드', newChatAutoDelete: 86400, request: { id: 'op1', targets: [{ chatId: 'c1', messageId: 'f1' }, { chatId: 'new1', messageId: 'f2', peerUid: 'peer1' }] },
    comment: { id: 'comment1', text: '이거 봐', isSilent: false, messageIds: { c1: 'w1', new1: 'w2' }, ...over } })
  for (const bad of [{ messageIds: { c1: 'w1' } }, { messageIds: { c1: 'f2', new1: 'w2' } }, { messageIds: { c1: 'w1', new1: 'w1' } }, { text: '' }]) assert.throws(() => executeShareText(db, me, post(bad)))
  assert.equal(waiting().length, 0); assert.equal((db.prepare('SELECT COUNT(*) AS n FROM forward_receipts').get() as { n: number }).n, 0)
  executeShareText(db, me, post()); executeShareText(db, me, post({ messageIds: { c1: 'w3', new1: 'w4' } }))
  const rows = waiting()
  assert.deepEqual(rows.map(row => [row.id, row.text]), [['w1', '이거 봐'], ['f1', '카드'], ['w2', '이거 봐'], ['f2', '카드']])
  assert.deepEqual(rows[2], { id: 'w2', chatId: 'new1', senderId: me, type: 'text', text: '이거 봐', isSilent: false, isEncrypted: false, protocolVersion: 3, peerUid: 'peer1', chatType: 'direct', autoDeleteSeconds: 86400, autoDeleteMyOnly: false })
  assert.equal('peerUid' in rows[0]!, false)
})

test('the requests: words with nothing in them are none, and the ones that carry nothing are what they were', () => {
  const single = { id: 'op1', source, targets: [{ chatId: 'c1', messageId: 'n1' }] }, batch = { id: 'op1', sources: [source], targets: [{ chatId: 'c1', messageIds: ['n1'] }] }
  const sheet = { id: 'op1', kind: 'scheduled', scheduledAt: Date.now() + 3_600_000, silent: false, targets: ['c1'], items: { sources: [source] } }, room = { id: 'op1', source, inquiryIds: ['ch1_user1'] },
    post = { id: 'op1', share: { requestId: 'req1', channelId: 'ch1', channelVersion: '1700000000:5', post: { id: 'p1', revision: 'a'.repeat(64) } }, targets: [{ chatId: 'c1', messageId: 'n1' }] }
  for (const read of [(comment: unknown) => forwardRequest({ ...single, comment }), (comment: unknown) => forwardBatchRequest({ ...batch, comment }),
    (comment: unknown) => forwardSheetScheduleRequest({ ...sheet, comment }), (comment: unknown) => inquiryForwardRequest({ ...room, comment }),
    (comment: unknown) => channelPostForwardRequest({ ...post, comment })] as ((comment: unknown) => { comment?: string })[]) {
    assert.equal(read(' 이거 봐\n').comment, '이거 봐')
    for (const none of [undefined, '', ' \n ']) assert.equal('comment' in read(none), false)
    for (const bad of [5, null, '__TALKY_AUTODEL__:5', 'x'.repeat(30001)]) assert.throws(() => read(bad))
  }
})

test('the queue: the words go beside the request, which stays the one a press again is known by', async () => {
  const stored: Record<string, unknown>[] = []
  const Delivery = Object.values(outbox).find(value => typeof value === 'function' && 'enqueueForwardTexts' in (value.prototype ?? {})) as unknown as { prototype: { enqueueForwardTexts(...args: unknown[]): Promise<void> } }
  const fake = { opening: null, active: () => true, generation: { signal: null }, context: () => ({ dialogs: new Map([['c1', {}]]) }), eligible: () => true, topicsOf: () => ({}), publish: async () => {}, kick: () => {},
    store: async (item: Record<string, unknown>) => { stored.push(item); return false } }
  const send = (extra: object) => Delivery.prototype.enqueueForwardTexts.call(fake, { id: 'op1', sources: [source], targets: [{ chatId: 'c1', messageIds: ['n1'] }], ...extra }, () => [{ text: '원본', isSilent: false }])
  await send({ comment: '이거 봐', silent: true })
  const [known, put] = stored as [Record<string, unknown>, { request: object; comment: ForwardComment }]
  assert.equal('comment' in (known.request as object), false); assert.equal('comment' in put.request, false)
  assert.deepEqual([put.comment.text, put.comment.isSilent, Object.keys(put.comment.messageIds)], ['이거 봐', true, ['c1']])
  await send({}); assert.equal('comment' in stored[3]!, false)
})

test('an inquiry room takes them the same way: first, as its own message, under one id however often it is tried', async () => {
  const sent: [string, string, boolean, string][] = []
  const fake = { closed: false, locked: false, inquiryForward: null, credentials: { signal: new AbortController().signal }, events: { forwardProgress: () => {} },
    forwardContentSource: () => ({ message: { kind: 'text', text: '원본', serverConfirmed: true, readEligible: true, encrypted: false, system: false, version: '1' } }),
    channelInquiries: { deliverForward: async (inquiryId: string, content: { text: string }, _validate: () => void, original: unknown, copyId: (part: number) => string) => { sent.push([inquiryId, content.text, original !== null, copyId(0)]) } } }
  const forward = (request: InquiryForwardRequest): Promise<InquiryForwardOutcome> => AccountSession.prototype.forwardToInquiries.call(fake as never, request)
  const request = { id: 'op-0', source: source as never, inquiryIds: ['a_1', 'b_1'], comment: '이거 봐' }
  await forward(request)
  assert.deepEqual(sent.map(row => row.slice(0, 3)), [['a_1', '이거 봐', false], ['a_1', '원본', true], ['b_1', '이거 봐', false], ['b_1', '원본', true]])
  assert.equal(new Set(sent.map(row => row[3])).size, 4)
  await forward(request); assert.deepEqual(sent.slice(4), sent.slice(0, 4))
})

test('scheduled: the words at the time chosen, the copies a millisecond after; online, both wait for the person', async () => {
  const input = (over: Partial<ScheduledForwardInput>): ScheduledForwardInput => ({ uid: me, chatId: 'chat1', sourceChatId: 'src1', draftKey: 'sheet:op1', kind: 'scheduled', scheduledAt: 1_900_000_000_000, recipientId: '', silent: true, drop: null,
    sources: [{ message: { id: 'm1', kind: 'text', text: '원본', version: '1:0' }, resources: [] }] as never, share: async () => new Map(), prepare: async () => [{ kind: 'text', text: '원본', isSilent: true }], still: () => true, comment: '이거 봐', ...over })
  const [words, copy] = await prepareForwardCopies(input({}))
  assert.deepEqual([words!.text, words!.scheduledAt, words!.forwarded, words!.fields.isSilent?.booleanValue, 'forwardSource' in words!.fields], ['이거 봐', 1_900_000_000_000, undefined, true, false])
  assert.equal(copy!.scheduledAt, 1_900_000_000_001)
  assert.equal((await prepareForwardCopies(input({})))[0]!.id, words!.id, 'scheduled again after a part of it: the same message')
  const online = await prepareForwardCopies(input({ kind: 'online', scheduledAt: null, recipientId: 'peer1' }))
  assert.deepEqual(online.map(entry => [entry.text, entry.scheduledAt, entry.fields.recipientId?.stringValue]), [['이거 봐', null, 'peer1'], ['원본', null, 'peer1']])
  assert.equal((await prepareForwardCopies(input({ comment: undefined }))).length, 1)
})

test('the box: the field comes with the first chat chosen, words send at once to one chat too, and a click beside keeps them', () => {
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8'), worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  const post = readFileSync('src/renderer/src/boxes/channel-forward-box.tsx', 'utf8')
  assert.match(box, /\{picking && chosen > 0 && <ShareComment /); assert.match(post, /\{chosen > 0 && <ShareComment /)
  assert.match(post, /\.\.\.\(words \? \{ comment: words \} : \{\}\)/)
  assert.match(box, /if \(!silent && !words && forwardOpensDraft\(/)
  assert.match(box, /sendForwardDraft\(accountUid, draft\.chatId, chatsOperation\.current, selected, silent, words \|\| undefined\)/)
  assert.equal(box.match(/\.\.\.commented/g)?.length, 3, 'the batch, the single one, the schedule'); assert.match(box, /index === 0 \? commented : \{\}/)
  for (const own of [box, post]) assert.match(own, /keepOnOutsideClick: \(\) => written\.current/)
  for (const kind of ["'enqueue-forward-batch'", "'enqueue-forward-texts'", "'enqueue-forward': case 'enqueue-forward-media'"]) assert.ok(worker.includes(`case ${kind}: return withForwardComment(db, uid, command, `), kind)
})
