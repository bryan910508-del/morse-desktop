import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HistoryReader } from '../../src/main/accounts/history-reader'
import type { FirestoreReader, WatchEvents } from '../../src/main/network/firestore-rpc'
import { documents, historyLimit, type FirestoreDocument, type HeldRoom, type ReadDialog } from '../../src/main/network/firestore-values'

// #915, measured 12-25 (reports/desktop/2026-12-25-self-read-65.md): a room with hundreds of messages kept for this account alone is drawn whole, in a few
// milliseconds. Two bounds made for the room's own rows, at most 320 of them, were met by the kept ones too, and then the room did not open at all: more than
// 320 answers to messages further up, and more than 32 MiB (the kept ones have that bound on their own listen).
const chatId = 'chat1', me = 'me', peer = 'peer', base = 1_750_000_000
const doc = (n: number, name: string, senderId: string, more = {}): FirestoreDocument => ({ name: `${documents}/chats/${chatId}/messages/${name}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: String(base + n), nanos: 0 } }, senderId: { stringValue: senderId }, text: { stringValue: name }, type: { stringValue: 'text' }, status: { stringValue: 'sent' }, ...more } } as unknown as FirestoreDocument)
async function open(held: FirestoreDocument[]) {
  const byId = new Map(held.map(row => [row.name.slice(row.name.lastIndexOf('/') + 1), row])), asked: string[] = []; let revision = 0
  const room = { list: () => held, get: (name: string) => byId.get(name) ?? null, reactions: () => null, changed: () => () => {} } as unknown as HeldRoom
  const dialog = { summary: { id: chatId, version: '1:0', kind: 'direct', title: 'peer', participantUids: [me, peer], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, readSync: { status: 'ready' },
    pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: null, participantNames: { [me]: 'me', [peer]: 'peer' }, accountUid: me, held: room } as unknown as ReadDialog
  const row = doc(1, 'r1', peer), reader = { watch: (target: { query?: unknown; documents?: { documents: string[] } }, _s: AbortSignal, events: WatchEvents) => {
    if (target.query) queueMicrotask(() => { events.snapshot(new Map([[row.name, row]])); events.state('ready') }); else asked.push(...target.documents!.documents.map(name => name.slice(name.lastIndexOf('/') + 1))); return () => {} }, query: async () => [] } as unknown as FirestoreReader
  const history = new HistoryReader(dialog, reader, () => {}, () => ++revision); history.start(); await new Promise(resolve => setTimeout(resolve, 0))
  return { history, shown: history.snapshot, asked: asked.filter(id => id.startsWith('far')), all: asked }
}

test('a room of 400 kept answers to messages further up opens; the newest 320 of those are asked for', async () => {
  const count = historyLimit + 80, { shown, asked } = await open(Array.from({ length: count }, (_, i) => doc(100 + i, `h${i}`, me, { replyToId: { stringValue: `far${i}` } })))
  assert.deepEqual([shown.status, shown.messages.length], ['ready', count + 1])
  assert.equal(asked.length, historyLimit); assert.ok(asked.includes(`far${count - 1}`) && asked.includes('far80') && !asked.includes('far79'))
  assert.deepEqual([shown.messages[1]!.reply?.state, shown.messages.at(-1)!.reply?.state], ['loading', 'loading'], 'one not asked for says nothing false of its message')
})

test('an answer whose message was past the bound has it asked for once it is on screen, and the others keep theirs', async () => {
  const count = historyLimit + 300, { history, asked, all } = await open(Array.from({ length: count }, (_, i) => doc(100 + i, `h${i}`, me, { replyToId: { stringValue: `far${i}` } })))
  const quote = (i: number) => history.snapshot.messages.find(message => message.id === `h${i}`)!.reply!, far = (): string[] => all.filter(id => id.startsWith('far')).slice(asked.length)
  assert.deepEqual([quote(5), quote(299), quote(300)], [{ state: 'loading', unasked: true }, { state: 'loading', unasked: true }, { state: 'loading' }])
  const said = history.snapshot.revision; for (const i of [5, 6, 7, 6]) history.replyShown(`h${i}`)
  history.replyShown('h400'); history.replyShown('r1'); history.replyShown('nobody'); assert.deepEqual(far(), [], 'a screen of them together')
  await new Promise(resolve => setTimeout(resolve, 60)); assert.deepEqual(far(), ['far5', 'far6', 'far7'], 'those alone: nothing that was asked for is read again')
  assert.deepEqual([quote(5), quote(8), history.snapshot.revision - said], [{ state: 'loading' }, { state: 'loading', unasked: true }, 1])
  // Reading on: the last two screens' stay, and no more than those are followed beside the newest.
  for (let i = 8; i < 280; i += 40) { for (let at = i; at < i + 40; at++) history.replyShown(`h${at}`); await new Promise(resolve => setTimeout(resolve, 60)) }
  assert.deepEqual([quote(5), quote(287), quote(128)], [{ state: 'loading', unasked: true }, { state: 'loading' }, { state: 'loading' }]); assert.equal(history.snapshot.status, 'ready'); history.close()
})

test('the quote on screen asks by its own message, once, and only when its original was not asked for', () => {
  const view = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(view, /const unasked = preview\.state === 'loading' && preview\.unasked === true\n\s*useEffect\(\(\) => \{ if \(unasked\) onUnasked\?\.\(\) \}, \[unasked\]\)/)
  assert.match(view, /onUnasked=\{local \? undefined : \(\) => \{ void window\.morse\.replyShown\(accountUid, chatId, message\.id\)\.catch\(\(\) => \{\}\) \}\}/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /replyShown: \(uid, chatId, messageId\) => ipcRenderer\.invoke\('morse:reply-shown', uid, chatId, messageId\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('reply-shown', \(uid, chatId, messageId\) => accounts\.requireActive\(identifier\(uid\)\)\.replyShown\(identifier\(chatId\), identifier\(messageId\)\)\)/)
})

test('kept messages of more than 32 MiB do not close the room: they are bounded where they are read', async () => {
  const pad = { pad: { stringValue: 'x'.repeat(1 << 20) } }, { shown } = await open(Array.from({ length: 33 }, (_, i) => doc(100 + i, `h${i}`, me, pad)))
  assert.deepEqual([shown.status, shown.messages.length], ['ready', 34])
})
