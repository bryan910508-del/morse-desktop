import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { mock, test } from 'node:test'
import { status } from '@grpc/grpc-js'
import Database from 'better-sqlite3-multiple-ciphers'
import { AccountSession } from '../../src/main/accounts/session'
import { FolderChanges } from '../../src/main/accounts/folder-changes'
import { NoteCreation } from '../../src/main/accounts/space-note-creation'
import { DocumentWriteFailure } from '../../src/main/network/firestore-rpc'
import { executeFolderChange, folderChangeTable, type FolderChangeCommand } from '../../src/main/storage/folder-change-table'
import { withFolderChange, type ChatFolder, type FolderChange } from '../../src/shared/chat-folders'

// #1079 (review 12-27 11:46; iOS found it): what is pressed without a line. A folder made, changed, moved or deleted was refused and went back on
// screen, and a new note was refused; the phones keep both and send them when the line is back.
const read = (path: string): string => readFileSync(`src/${path}`, 'utf8')
const turn = (): Promise<void> => new Promise(resolve => setImmediate(resolve))
const until = async (check: () => boolean): Promise<void> => { const end = Date.now() + 5000; while (!check() && Date.now() < end) await turn(); assert.ok(check()) }
const names: Record<string, string> = { work: '일', home: '가족', made: '새' }
const folder = (id: string, order: number, chatIds: string[] = [], name = names[id] ?? id): ChatFolder => ({ id, name, emoji: '', chatIds, excludeChatIds: [], pinnedChatIds: [], excludeMuted: false, excludeRead: false,
  excludeArchived: true, includeContacts: false, includeNonContacts: false, includeGroups: false, includeChannels: false, order })
const seen = (folders: ChatFolder[]): string => folders.map(item => `${item.name}:${item.chatIds.join('')}`).join(' ')

function account(db: Database.Database, server: { folders: ChatFolder[] }) {
  const line = { up: false, open: true, failure: new DocumentWriteFailure(true, status.UNAVAILABLE) as Error, clock: 0 }, sent: string[] = [], refused: string[] = []
  const changes = new FolderChanges({
    store: async <T>(command: FolderChangeCommand) => executeFolderChange(db, command) as T,
    ready: () => line.open,
    write: async (change: FolderChange) => { await turn(); if (!line.up) throw line.failure; sent.push(change.kind); server.folders = withFolderChange(server.folders, change) },
    changed: () => {}, refused: change => { refused.push(change.kind) }
  }, () => line.clock)
  return { changes, line, sent, refused, shown: () => seen(changes.over(server.folders)) }
}
const store = (): Database.Database => { const db = new Database(':memory:'); db.exec(folderChangeTable); return db }
const left = (db: Database.Database): number => (executeFolderChange(db, { kind: 'folder-changes-read' }) as unknown[]).length

test('folders changed without a line show at once, last through a restart, and go in their order when the line is back', async () => {
  const db = store(), server = { folders: [folder('work', 0), folder('home', 1)] }, first = account(db, server)
  await first.changes.add({ kind: 'delete', folderId: 'work' })
  await first.changes.add({ kind: 'save', folder: folder('made', 2), create: true })
  await first.changes.add({ kind: 'save', folder: folder('made', 2, ['a']), create: false })
  await first.changes.add({ kind: 'order', folderIds: ['made', 'home'] })
  assert.equal(first.shown(), '새:a 가족:'); assert.equal(seen(server.folders), '일: 가족:', 'nothing went'); assert.deepEqual(first.refused, [])
  first.changes.close(); assert.equal(left(db), 4)
  const again = account(db, server); await again.changes.load(); assert.equal(again.shown(), '새:a 가족:', 'the app started again')
  again.line.up = true; again.changes.retryNow(); await until(() => left(db) === 0)
  assert.deepEqual(again.sent, ['delete', 'save', 'save', 'order']); assert.equal(seen(server.folders), '새:a 가족:'); again.changes.close()
})

test('a change waits for the lock to open, and one whose answer was lost goes again', async () => {
  const db = store(), server = { folders: [folder('work', 0)] }, me = account(db, server); me.line.up = true; me.line.open = false
  await me.changes.add({ kind: 'delete', folderId: 'work' }); await turn(); await turn(); assert.deepEqual(me.sent, []); assert.equal(me.shown(), '')
  me.line.open = true; me.line.up = false; me.changes.retryNow(); await turn(); await turn(); await turn(); assert.equal(left(db), 1)
  me.line.up = true; me.changes.retryNow(); await until(() => left(db) === 0); assert.deepEqual(me.sent, ['delete']); me.changes.close()
})

test('what the server refuses is taken back and told of, and the next one still goes', async () => {
  const db = store(), server = { folders: [folder('work', 0), folder('home', 1)] }, me = account(db, server)
  me.line.failure = new DocumentWriteFailure(false, status.PERMISSION_DENIED)
  await me.changes.add({ kind: 'delete', folderId: 'work' }); await until(() => me.refused.length === 1)
  assert.equal(me.shown(), '일: 가족:'); assert.equal(left(db), 0)
  // The account's own token could not be had: that is the line, not a refusal.
  me.line.failure = new DocumentWriteFailure(false); await me.changes.add({ kind: 'delete', folderId: 'home' }); await turn(); await turn(); await turn()
  assert.deepEqual(me.refused, ['delete']); assert.equal(me.shown(), '일:'); me.changes.close()
})

test('a change the server took stands until its list shows it, and does not hide a later one from elsewhere', async () => {
  const db = store(), before = [folder('work', 0), folder('home', 1)], server = { folders: before }, me = account(db, server); me.line.up = true
  await me.changes.add({ kind: 'delete', folderId: 'work' }); await until(() => left(db) === 0)
  me.changes.seen(before); assert.equal(seen(me.changes.over(before)), '가족:', 'an older list came late')
  me.changes.seen(server.folders); assert.equal(seen(me.changes.over(before)), '일: 가족:', 'made again on another device')
  await me.changes.add({ kind: 'delete', folderId: 'home' }); await until(() => left(db) === 0); me.line.clock = 10_000
  assert.equal(seen(me.changes.over(before)), '일: 가족:', 'never longer than ten seconds'); me.changes.close()
})

test('one its list never shows ends by itself after ten seconds, also when the server says nothing more', async () => {
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const drawn: string[] = [], folders = [folder('work', 0)]
    const changes: FolderChanges = new FolderChanges({ store: async <T>(command: FolderChangeCommand) => (command.kind === 'folder-changes-read' ? [] : 1) as T, ready: () => true, write: async () => {}, changed: () => { drawn.push(seen(changes.over(folders))) }, refused: () => {} })
    await changes.add({ kind: 'save', folder: folder('work', 0, ['a']), create: false }); for (let i = 0; i < 5; i++) await turn()
    assert.deepEqual(drawn, ['일:a']); mock.timers.tick(9999); assert.equal(drawn.length, 1); mock.timers.tick(1); assert.deepEqual(drawn, ['일:a', '일:'])
    await changes.add({ kind: 'delete', folderId: 'work' }); for (let i = 0; i < 5; i++) await turn()
    changes.close(); const before = drawn.length; mock.timers.tick(10_000); assert.equal(drawn.length, before, 'not after the account is closed')
  } finally { mock.timers.reset() }
})
test('a new note saved without a line is kept on its way and goes when the line is back', async () => {
  const uid = 'me', id = randomUUID(); let online = false, puts = 0
  let pending: Record<string, unknown> | null = null
  const notes = new NoteCreation(uid, { signal: new AbortController().signal, authorize: async () => { throw new Error('unused') } } as never, network => { if (network && !online) throw new Error('offline') },
    (async (command: { kind: string; request?: object; state?: string }) => { if (command.kind === 'note-creation-prepare') pending = { ...command.request, state: 'prepared' }; else if (command.state) pending = { ...pending, state: command.state }; return pending }) as never,
    () => {}, () => ({ getDocument: async () => null, createSpaceNote: async () => { puts++ }, close: () => {} }) as never)
  await notes.refresh()
  await notes.prepare({ id, draftId: randomUUID(), draftRevision: randomUUID(), title: '장보기', body: '우유', pinned: false })
  await notes.action({ id, state: 'prepared', action: 'send' })
  assert.deepEqual([notes.snapshot.status, notes.snapshot.pending?.state, puts], ['ready', 'prepared', 0]); assert.match(notes.snapshot.message, /연결되면 자동으로/)
  online = true; notes.resume(); await until(() => notes.snapshot.pending?.state === 'confirmed'); assert.equal(puts, 1); await notes.close()
  const publish = read('renderer/src/app/channel-publish.ts')
  assert.doesNotMatch(publish.slice(publish.indexOf('async function runQueued')), /canSend/, 'neither a note nor a post (#1085) is refused for the line')
})

test('the folders are read as they are heard, and from the server only until then', async () => {
  const me = account(store(), { folders: [] }); await me.changes.add({ kind: 'delete', folderId: 'work' })
  let heard: ChatFolder[] | null = [folder('work', 0), folder('home', 1)], asked = 0
  const fake = Object.assign(Object.create(AccountSession.prototype) as object, { closed: false, folderChanges: me.changes, folders: { snapshot: () => heard },
    accountTools: { chatFolders: async () => { asked++; return [folder('work', 0)] } } }) as unknown as AccountSession
  assert.equal(seen(await fake.readChatFolders()), '가족:'); assert.equal(asked, 0)
  heard = null; assert.equal(seen(await fake.readChatFolders()), ''); assert.equal(asked, 1); me.changes.close()
})

test('the queue is woken by the line and the lock, and forgotten with the account', () => {
  const session = read('main/accounts/session.ts'), worker = read('main/storage/delivery-worker.ts')
  assert.equal(session.match(/this\.folderChanges\.retryNow\(\)/g)?.length, 3); assert.equal(worker.match(/DELETE FROM folder_changes;/g)?.length, 2)
  assert.match(worker, /\$\{folderChangeTable\};/); assert.doesNotMatch(read('main/index.ts'), /accountTools\.(?:save|delete|reorder)ChatFolder/)
})
