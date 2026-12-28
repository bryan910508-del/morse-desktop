import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { Metadata } from '@grpc/grpc-js'
import Database from 'better-sqlite3-multiple-ciphers'
import { CloudDrafts, cloudDraftRows, type CloudDraftHost, type CloudDraftSource } from '../../src/main/accounts/cloud-drafts'
import { ReplyDraft } from '../../src/main/accounts/reply-draft'
import { writeComposerDraft } from '../../src/main/network/composer-draft-write'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog, type WireObject } from '../../src/main/network/firestore-values'
import { adoptDraft, draftSync, draftSynced, executeReplyDraft, storedReply } from '../../src/main/storage/reply-draft-table'

// #315 (contract B315-draft-reply-sync): the message a draft answers goes with its words to the account's other devices, and comes
// back with them — both taken, or both left. This first version takes a reply only with words (a blank field deletes the copy).
const uid = 'u1'
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(resolve => setTimeout(resolve, 0)) }
const time = (at: number) => ({ timestampValue: { seconds: String(at), nanos: 0 } })
const doc = (chatId: string, text: string, at = 1, replyTo: string | null = null, replyAt = at): FirestoreDocument => ({
  name: `${documents}/users/${uid}/composerDrafts/${chatId}`, updateTime: { seconds: String(at), nanos: 0 },
  fields: { text: { stringValue: text }, updatedAt: time(at), ...(replyTo ? { replyTo: { mapValue: { fields: { messageId: { stringValue: replyTo }, at: time(replyAt) } } } } : {}) }
} as unknown as FirestoreDocument)

interface Local { text: string; reply: string | null; synced: string | null; syncedReply: string | null; editedAt: number | null }
const local = (text: string, reply: string | null = null, synced: string | null = null, syncedReply: string | null = null, editedAt: number | null = null): Local => ({ text, reply, synced, syncedReply, editedAt })
function device(rooms: Record<string, Local>, options: { open?: string; gone?: string[] } = {}) {
  const held = new Map(Object.entries(rooms)), writes: string[] = [], shown: { chatId: string; text: string; previous: string | null; offer: boolean }[] = []
  const state = { open: options.open ?? null as string | null, clock: 1000 }
  let snapshot: ((rows: Iterable<FirestoreDocument>) => void) | null = null
  const at = (chatId: string): Local => { let room = held.get(chatId); if (!room) held.set(chatId, room = local('')); return room }
  const source: CloudDraftSource = { watch: (_target, next) => { snapshot = next; return () => { snapshot = null } }, close: () => {},
    write: async (chatId, text, replyTo) => { writes.push(`${chatId}:${text}${replyTo ? ` > ${replyTo}` : ''}`); return BigInt(++state.clock) * 1_000_000_000n } }
  const host: CloudDraftHost = {
    state: async chatId => { const room = at(chatId); return { text: room.text, synced: room.synced, editedAt: room.editedAt, replyTo: room.reply, syncedReply: room.syncedReply } },
    adopt: async (chatId, text, replyTo) => { Object.assign(at(chatId), { text, reply: replyTo, synced: text, syncedReply: replyTo }) },
    markSynced: async (chatId, text, replyTo) => { Object.assign(at(chatId), { synced: text, syncedReply: replyTo }) },
    unsynced: async () => [...held].filter(([, room]) => room.text !== '').map(([chatId, room]) => ({ chatId, text: room.text, synced: room.synced })),
    open: chatId => state.open === chatId, show: (chatId, text, previous, offer) => { shown.push({ chatId, text, previous, offer: offer === true }) }, eligible: () => true,
    reachable: (_chatId, messageId) => !(options.gone ?? []).includes(messageId)
  }
  const drafts = new CloudDrafts(uid, () => source, () => {}, host, () => Date.now(), 5)
  drafts.resume()
  return { drafts, writes, shown, state, room: at, both: (chatId: string) => { const room = at(chatId); return [room.text, room.reply] }, rows: async (...docs: FirestoreDocument[]) => { snapshot!(docs); await settle() } }
}

test('the copy is written with its reply and the server\'s one time for both; read back, a reply left by an older write of the words is not one', async () => {
  const sent: WireObject[] = [], signal = new AbortController().signal
  const client = { commit: (request: WireObject, _m: Metadata, _o: unknown, done: (error: never, response: WireObject) => void) => { sent.push(request); setImmediate(() => done(null as never, { commitTime: { seconds: '7', nanos: 0 } })); return { cancel() {} } as never } }
  await writeComposerDraft(client as never, new Metadata(), uid, 'c1', 'hi', signal, () => {}, 'm1')
  assert.deepEqual((sent[0] as { writes: unknown[] }).writes, [{ update: { name: `${documents}/users/${uid}/composerDrafts/c1`, fields: { text: { stringValue: 'hi' }, replyTo: { mapValue: { fields: { messageId: { stringValue: 'm1' } } } } } },
    updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }, { fieldPath: 'replyTo.at', setToServerValue: 'REQUEST_TIME' }] }])
  await writeComposerDraft(client as never, new Metadata(), uid, 'c1', '', signal, () => {}, 'm1')
  assert.deepEqual((sent[1] as { writes: unknown[] }).writes, [{ delete: `${documents}/users/${uid}/composerDrafts/c1` }])
  const rows = cloudDraftRows(uid, [doc('a', 'x', 5, 'm1'), doc('b', 'x', 5, 'm1', 4), doc('c', 'x', 5), doc('d', 'x', 5, 'bad/id'), doc('e', '  ', 5, 'm1')])
  assert.deepEqual([...rows].map(([chatId, row]) => [chatId, row.text, row.replyTo]), [['a', 'x', 'm1'], ['b', 'x', null], ['c', 'x', null], ['d', 'x', null], ['e', '', null]])
})

test('a reply chosen, changed or dropped alone goes up once; one without words does not', async () => {
  const d = device({}); await d.rows()
  d.drafts.changed('c1', 'hi', true, 'm1'); await settle(); d.drafts.changed('c1', 'hi', true, 'm1'); await settle()
  d.drafts.changed('c1', 'hi', true, 'm2'); await settle(); d.drafts.changed('c1', 'hi', true, null); await settle()
  d.drafts.changed('c2', ' ', true, 'm1'); await settle()
  assert.deepEqual(d.writes, ['c1:hi > m1', 'c1:hi > m2', 'c1:hi', 'c2:'], 'no words: the copy goes, reply and all'); d.drafts.close()
})

test('a chat not on screen takes the words and the reply together, and loses them together', async () => {
  const d = device({ c2: local('old', 'm8', 'old', 'm8'), c3: local('', 'm9') }); await d.rows(doc('c1', 'hi', 1, 'm1'), doc('c2', 'old', 1, 'm8'), doc('c3', 'theirs', 1))
  assert.deepEqual([d.both('c1'), d.both('c3')], [['hi', 'm1'], ['theirs', null]], 'a reply alone here gives way to the whole draft')
  await d.rows(doc('c1', 'hi', 2, 'm2'), doc('c2', 'new', 2), doc('c3', 'theirs', 1)); assert.deepEqual([d.both('c1'), d.both('c2')], [['hi', 'm2'], ['new', null]])
  await d.rows(doc('c3', 'theirs', 1)); assert.deepEqual([d.both('c1'), d.both('c2')], [['', null], ['', null]], 'sent there')
  assert.deepEqual(d.writes, []); d.drafts.close()
  // Sent there while another reply was chosen here for the same words: they were sent, and do not come back (#268). Other words do.
  const s = device({ c1: local('hi', 'm2', 'hi', 'm1', 9_000_000), c2: local('hi', 'm2', 'hi', 'm1', 9_000_000), c3: local('more', 'm1', 'hi', 'm1', 9_000_000) }, { open: 'c2' }); await s.rows()
  assert.equal(await s.drafts.taken('c2', ''), true); assert.deepEqual([s.both('c1'), s.both('c2'), s.both('c3')], [['', null], ['', null], ['more', 'm1']]); assert.deepEqual(s.writes, ['c3:more > m1']); s.drafts.close()
})

test('changed here and there while apart: only here goes up whatever the clocks say; both, the later one is kept', async () => {
  const d = device({ c1: local('hi', 'm2', 'hi', 'm1', 10), c2: local('hi', 'm2', 'hi', 'm1', 10), c3: local('hi', null, 'hi', 'm1', 9_000_000) })
  await d.rows(doc('c1', 'hi', 5000, 'm1'), doc('c2', 'hi', 5000, 'm3'), doc('c3', 'hi', 5000, 'm3')); await settle()
  assert.deepEqual([d.both('c1'), d.both('c2'), d.both('c3')], [['hi', 'm2'], ['hi', 'm3'], ['hi', null]])
  assert.deepEqual(d.writes.sort(), ['c1:hi > m2', 'c3:hi']); d.drafts.close()
})

test('a reply whose message is not there any more counts as none on both sides: the words come alone and nothing is sent back', async () => {
  const d = device({ c2: local('hi', 'gone', 'hi', 'gone') }, { gone: ['gone'] }); await d.rows(doc('c1', 'hi', 1, 'gone'), doc('c2', 'hi', 1, 'gone'))
  assert.deepEqual(d.both('c1'), ['hi', null]); d.drafts.push('c1'); d.drafts.push('c2'); await settle()
  await d.rows(doc('c1', 'hi', 2), doc('c2', 'hi', 2)); assert.deepEqual(d.writes, []); d.drafts.close()
})

test('the open chat\'s field answers for both: taken, they are this device\'s; refused, they wait until the chat is left', async () => {
  const d = device({}, { open: 'c1' }); await d.rows(doc('c1', 'hi', 1, 'm1'))
  assert.deepEqual(d.shown, [{ chatId: 'c1', text: 'hi', previous: null, offer: true }]); assert.deepEqual(d.both('c1'), ['', null], 'not before the field took the words')
  assert.equal(await d.drafts.taken('c1', 'other words'), false); assert.equal(await d.drafts.taken('c1', 'hi'), true); assert.deepEqual(d.both('c1'), ['hi', 'm1'])
  await d.rows(doc('c1', 'hi there', 2, 'm1')); assert.deepEqual([d.shown.at(-1)!.offer, d.both('c1')], [false, ['hi there', 'm1']], 'the same reply: the words follow as before')
  // Refused (a message being edited there): kept as it was, and taken once the chat is left.
  await d.rows(doc('c1', 'later', 3, 'm2')); assert.deepEqual(d.both('c1'), ['hi there', 'm1'])
  d.drafts.push('c1'); await settle(); assert.deepEqual([d.shown.at(-1), d.both('c1')], [{ chatId: 'c1', text: 'later', previous: 'hi there', offer: true }, ['hi there', 'm1']], 'still open: shown again')
  d.state.open = null; d.drafts.push('c1'); await settle(); assert.deepEqual(d.both('c1'), ['later', 'm2']); assert.deepEqual(d.writes, [])
  // Typed over instead: this device's words go up with this device's reply.
  d.state.open = 'c1'; await d.rows(doc('c1', 'phone', 4, 'm3')); Object.assign(d.room('c1'), { text: 'mine', editedAt: 9_000_000 }); d.drafts.changed('c1', 'mine', false, 'm2')
  await new Promise(resolve => setTimeout(resolve, 20)); await settle(); assert.deepEqual(d.writes, ['c1:mine > m2']); assert.equal(await d.drafts.taken('c1', 'phone'), false)
  // Sent there: the field and the reply go together.
  const s = device({ c1: local('hi', 'm1', 'hi', 'm1') }, { open: 'c1' }); await s.rows(doc('c1', 'hi', 1, 'm1')); await s.rows()
  assert.deepEqual(s.shown, [{ chatId: 'c1', text: '', previous: 'hi', offer: true }]); assert.equal(await s.drafts.taken('c1', ''), true); assert.deepEqual(s.both('c1'), ['', null])
  d.drafts.close(); s.drafts.close()
})

test('the store keeps what the words last matched with its reply, and a reply changed here makes the draft newer', () => {
  const db = new Database(':memory:')
  db.exec('CREATE TABLE local_drafts (chat_id TEXT PRIMARY KEY, text TEXT NOT NULL, synced TEXT, edited_at REAL, synced_reply TEXT); CREATE TABLE reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL)')
  assert.deepEqual(draftSync(db, 'c1'), { text: '', synced: null, editedAt: null, replyTo: null, syncedReply: null })
  adoptDraft(db, 'c1', 'hi', 'm1', 's1'); assert.deepEqual(draftSync(db, 'c1'), { text: 'hi', synced: 'hi', editedAt: null, replyTo: 'm1', syncedReply: 'm1' })
  adoptDraft(db, 'c1', 'hi there', 'm1', 's2'); assert.deepEqual(storedReply(db, 'c1'), { selectionId: 's1', messageId: 'm1' }, 'the same reply is not chosen again under a send')
  executeReplyDraft(db, { kind: 'reply-select', chatId: 'c1', selection: { selectionId: 's3', messageId: 'm2' } })
  const chosen = draftSync(db, 'c1'); assert.equal(chosen.replyTo, 'm2'); assert.equal(chosen.syncedReply, 'm1'); assert.ok(chosen.editedAt! > 1e12)
  draftSynced(db, 'c1', 'hi there', 'm2'); assert.equal(draftSync(db, 'c1').syncedReply, 'm2')
  db.prepare('UPDATE local_drafts SET edited_at=1').run(); assert.equal(executeReplyDraft(db, { kind: 'reply-clear', chatId: 'c1', selectionId: 's3' }), true); assert.ok(draftSync(db, 'c1').editedAt! > 1e12)
  adoptDraft(db, 'c1', '', null, 's4'); assert.deepEqual([draftSync(db, 'c1').replyTo, storedReply(db, 'c1')], [null, null])
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /if \(!localDraftColumns\.has\('synced_reply'\)\) db\.exec\('ALTER TABLE local_drafts ADD COLUMN synced_reply TEXT'\)/)
})

test('a reply whose message is gone when the chat opens goes without a word, and each change of the reply is told', async () => {
  const dialog = { summary: { id: 'c1', kind: 'direct', participantUids: ['me', 'p'], forum: null }, cutoff: null, participantNames: {}, accountUid: 'me' } as unknown as ReadDialog
  const message = { name: `${documents}/chats/c1/messages/m1`, updateTime: { seconds: '1', nanos: 0 }, fields: { createdAt: time(1_750_000_000), senderId: { stringValue: 'p' }, text: { stringValue: 'x' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument
  const open = async (there: boolean, hidden = false) => {
    let selection: { selectionId: string; messageId: string } | null = { selectionId: 's1', messageId: 'm1' }
    const told: string[] = [], tick = () => new Promise(resolve => setTimeout(resolve, 2))
    const fake = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map(there ? [[message.name, message]] : [])); events.state('ready') }); return () => {} } } as unknown as FirestoreReader
    const draft = new ReplyDraft(new AbortController().signal, (async (command: { kind: string; selection?: typeof selection }) => { if (command.kind === 'reply-clear') selection = null; if (command.kind === 'reply-select') selection = command.selection!; return command.kind === 'reply-draft' ? selection : true }) as never,
      () => {}, () => hidden, chatId => { told.push(chatId) })
    draft.bind(dialog, fake); await tick(); await tick()
    return { draft, told, tick, selection: () => selection }
  }
  const kept = await open(true); assert.deepEqual([kept.draft.snapshot('c1').status, kept.told], ['ready', []], 'opening a chat changes nothing')
  await kept.draft.select('c1', 'm1'); assert.deepEqual(kept.told, [], 'the same message again'); await kept.draft.cancel('c1', kept.selection()!.selectionId); assert.deepEqual(kept.told, ['c1'])
  for (const gone of [await open(false), await open(true, true)]) { await gone.tick(); assert.deepEqual([gone.selection(), gone.draft.snapshot('c1').status, gone.told], [null, 'none', ['c1']]) }
})

test('#1149 the line gone for a moment: the message being answered stays over the field; deleted meanwhile, it goes with the next answer; refused, it says so', async () => {
  const dialog = { summary: { id: 'c1', kind: 'direct', participantUids: ['me', 'p'], forum: null }, cutoff: null, participantNames: {}, accountUid: 'me' } as unknown as ReadDialog
  const message = { name: `${documents}/chats/c1/messages/m1`, updateTime: { seconds: '1', nanos: 0 }, fields: { createdAt: time(1_750_000_000), senderId: { stringValue: 'p' }, text: { stringValue: 'x' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument
  for (const end of ['deleted', 'refused']) {
    let selection: { selectionId: string; messageId: string } | null = { selectionId: 's1', messageId: 'm1' }, events!: WatchEvents, shown = 0
    const fake = { watch: (_t: unknown, _s: AbortSignal, next: WatchEvents) => { events = next; return () => {} } } as unknown as FirestoreReader
    const draft = new ReplyDraft(new AbortController().signal, (async (command: { kind: string }) => { if (command.kind === 'reply-clear') selection = null; return command.kind === 'reply-draft' ? selection : true }) as never, () => { shown++ }, () => false, () => {})
    draft.bind(dialog, fake); await settle(); events.snapshot(new Map([[message.name, message]])); events.state('ready')
    const before = shown, bar = draft.snapshot('c1'); assert.equal(bar.status, 'ready')
    // What the network layer says of a target that was current and listens again (firestore-rpc.ts relisten), with a reason and without.
    for (const reason of [undefined, { code: 'unavailable' } as never]) { if (events.reconnecting) events.reconnecting(reason); else events.state('loading', reason) }
    assert.deepEqual([shown, draft.snapshot('c1')], [before, bar])
    if (end === 'deleted') { events.snapshot(new Map()); await settle(); assert.deepEqual([selection, draft.snapshot('c1').status], [null, 'none']) }
    else { events.state('error', { code: 'denied' } as never); assert.equal(draft.snapshot('c1').status, 'error') }
  }
})

test('wired: the words typed carry the stored reply, a reply changed carries the words, and the open chat\'s bar follows what was taken', async () => {
  const { AccountSession } = await import('../../src/main/accounts/session')
  const told: unknown[] = [], room = { text: 'hi', replyTo: 'm1' as string | null }
  const session = Object.assign(Object.create(AccountSession.prototype), { closed: false,
    delivery: { saveDraft: async () => 'm1', draftSync: async () => ({ ...room }) }, cloudDrafts: { changed: (...args: unknown[]) => { told.push(args) }, taken: async (...args: unknown[]) => { told.push(['taken', ...args]); return true } } }) as InstanceType<typeof AccountSession>
  await session.saveDraft('c1', 'hi'); await (session as unknown as { replyKept(chatId: string): Promise<void> }).replyKept('c1'); assert.equal(await session.takeCloudDraft('c1', 'hi'), true)
  room.text = '  '; await (session as unknown as { replyKept(chatId: string): Promise<void> }).replyKept('c1')
  assert.deepEqual(told, [['c1', 'hi', false, 'm1'], ['c1', 'hi', false, 'm1'], ['taken', 'c1', 'hi']], 'a reply alone deletes no copy')
  const source = readFileSync('src/main/accounts/session.ts', 'utf8'), compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(source, /await this\.delivery\.adoptDraft\(chatId, text, replyTo\)\n[^\n]*\n\s*if \(\(this\.draftReply\.snapshot\(chatId\)\.selection\?\.messageId \?\? null\) !== replyTo\) await this\.draftReply\.refresh\(chatId\)/)
  assert.match(source, /chatId => \{ void this\.replyKept\(chatId\) \}\)/)
  const take = compose.slice(compose.indexOf("if (event.type !== 'cloud-draft-changed'"), compose.indexOf('// #714: the edit'))
  assert.ok(take.indexOf('if (event.offer) { void window.morse.takeCloudDraft(accountUid, chatId, event.text)') > take.indexOf("event.previous === null || current !== event.previous || current === '') return"), 'only what the field takes')
  assert.ok(take.indexOf('if (event.offer)') < take.indexOf('dirty.current = true'), 'not saved as words typed here')
})

test('a reply to a message kept for me alone waits, at a start, until the server has said what is kept', async () => {
  const message = { name: `${documents}/chats/c1/messages/m1`, updateTime: { seconds: '1', nanos: 0 }, fields: { createdAt: time(1_750_000_000), senderId: { stringValue: 'me' }, text: { stringValue: 'x' }, type: { stringValue: 'text' }, status: { stringValue: 'sent' } } } as unknown as FirestoreDocument
  for (const [answer, end] of [['has it', 'ready'], ['has not', 'none'], ['fails', 'unavailable']] as const) {
    let selection: { selectionId: string; messageId: string } | null = { selectionId: 's1', messageId: 'm1' }, listener = (): void => {}, known = false, there = false
    const tick = () => new Promise(resolve => setTimeout(resolve, 2)), told: string[] = []
    const held = { get: (id: string) => there && id === 'm1' ? message : null, edit: () => null, known: () => known, changed: (listen: () => void) => { listener = listen; return () => {} } }
    const dialog = { summary: { id: 'c1', kind: 'direct', participantUids: ['me', 'p'], forum: null }, cutoff: null, participantNames: {}, accountUid: 'me', held } as unknown as ReadDialog
    const fake = { watch: (_t: unknown, _s: AbortSignal, events: WatchEvents) => { queueMicrotask(() => { events.snapshot(new Map()); events.state('ready') }); return () => {} } } as unknown as FirestoreReader
    const draft = new ReplyDraft(new AbortController().signal, (async (command: { kind: string }) => { if (command.kind === 'reply-clear') selection = null; return command.kind === 'reply-draft' ? selection : true }) as never, () => {}, () => false, chatId => { told.push(chatId) })
    draft.bind(dialog, fake); await tick(); await tick()
    assert.deepEqual([selection?.messageId, draft.snapshot('c1').status, told], ['m1', 'loading', []], 'the chat opened before the listen of what is kept answered')
    known = answer !== 'fails'; if (answer === 'has it') { there = true; listener() }
    draft.heldSettled(); await tick(); await tick()
    assert.deepEqual([draft.snapshot('c1').status, told], [end, answer === 'has not' ? ['c1'] : []], answer)
  }
})
