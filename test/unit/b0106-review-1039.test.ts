// The review 12-25 10:39, read from the start over a18cd18be..b213d96c: four things before the whole run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { LocalReads } from '../../src/main/accounts/local-reads'
import { ReadSync } from '../../src/main/messaging/read-sync'
import { ServerRejection } from '../../src/main/network/contracts'
import { overlaid } from '../../src/renderer/src/history/overlaid'
import { TopicTurn } from '../../src/renderer/src/history/topic-turn'
import { inReplyLine } from '../../src/renderer/src/stories/story-reply-line'

const read = (path: string): string => readFileSync(path, 'utf8')
const settle = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }

// ① The emoji and sticker panel stays in the page once opened (closed: hidden, inert). Swipe back, swipe to reply and drag to choose asked only whether it is there.
test('① a panel that was opened and closed is not over the chat: the swipes and the drag go on', () => {
  const page = (...shown: string[][]): void => { Object.defineProperty(globalThis, 'document', { configurable: true, writable: true, value: { querySelector: (query: string) => shown.find(classes => query.split(', ').some(part => {
    const [, one, not] = /^\.([\w-]+)(?::not\(\.([\w-]+)\))?$/.exec(part)!
    return classes.includes(one!) && !(not && classes.includes(not))
  })) ?? null } }) }
  page(); assert.equal(overlaid(), false); page(['entity-panel', 'closed']); assert.equal(overlaid(), false, 'closed'); page(['entity-panel']); assert.equal(overlaid(), true, 'open')
  page(['entity-panel', 'closed'], ['entity-panel']); assert.equal(overlaid(), true, 'one closed, another open'); page(['layer']); assert.equal(overlaid(), true); page(['popup-menu']); assert.equal(overlaid(), true)
  for (const name of ['use-swipe.tsx', 'use-drag-select.ts']) { const source = read(`src/renderer/src/history/${name}`); assert.match(source, /import \{ overlaid \} from '\.\/overlaid'/); assert.doesNotMatch(source, /const overlaid|\.entity-panel/) }
})

// ② A read the server refused for good left the count this device had taken down at 0 until its hold ran out, two minutes later.
const at = (seconds: number, id: string) => ({ seconds, nanoseconds: 0, id })
const room = { id: 'c1', top: at(10, 'c1'), topMessageId: 'm1', unreadCount: 3, markedUnread: false, readPositions: {} }
test('② a read the server refused gives the server\'s count back; a newer read is not touched', () => {
  const reads = new LocalReads('me', () => 1000)
  reads.record('c1', at(10, 'm1')); assert.equal(reads.apply(room, true).unreadCount, 0)
  reads.refuse('c1', at(10, 'm1')); assert.equal(reads.apply(room, true).unreadCount, 3)
  const later = { ...room, top: at(20, 'c1'), topMessageId: 'm2' }
  reads.record('c1', at(20, 'm2')); reads.refuse('c1', at(10, 'm1')); assert.equal(reads.apply(later, true).unreadCount, 0, 'read further since')
  reads.mark('c1', true); reads.refuse('c1', at(20, 'm2')); assert.equal(reads.apply(later, true).markedUnread, true, 'a mark is not a read')
})
test('② the reads say which one was refused, and the account gives that one back', async () => {
  const dialog = { summary: { id: 'c1', kind: 'direct', participantUids: ['me', 'peer'], unreadCount: 1, readPositions: {} }, cutoff: null, participantNames: {}, accountUid: 'me' }, refused: unknown[] = []
  let row: Record<string, unknown> | null = null
  const sync = new ReadSync('me', { signal: new AbortController().signal, sender: { ready: true, markRead: async () => { throw new ServerRejection('MESSAGE_NOT_FOUND') } } } as never, (async (command: Record<string, unknown>) => {
    if (command.kind === 'read-enqueue') { row = { chatId: 'c1', pending: true, observed: command.target, reason: '' }; return null }
    if (command.kind === 'read-list') return row ? [row] : []
    if (command.kind === 'read-reject') row = { ...row, pending: false, reason: command.reason }
    return null
  }) as never, () => ({ ready: true, foreground: true, dialogs: new Map([['c1', dialog]]) }) as never, () => {}, () => {}, (chatId, through) => { refused.push([chatId, through]) })
  await sync.observe('c1', at(10, 'm1')); await settle(); assert.deepEqual(refused, [['c1', at(10, 'm1')]]); await sync.close()
  assert.match(read('src/main/accounts/session.ts'), /\(chatId, through\) => \{ this\.localReads\.refuse\(chatId, through\); if \(!this\.closed\) events\.changed\(\) \}\)/)
})

// ③ Going to a message of another topic asked for the topic at every drawing of the list until it had changed; one that failed was asked for, and told of, again and again.
test('③ a topic is asked for once while it is on its way; one that failed gives the place up', async () => {
  const turn = new TopicTurn(), asked: string[] = [], failed: string[] = []; let answer = (_error?: Error): void => {}
  const ask = (id: string): void => turn.ask(id, () => { asked.push(id); return new Promise<void>((resolve, reject) => { answer = error => { if (error) reject(error); else resolve() } }) }, () => { failed.push(id) })
  ask('m1'); ask('m1'); ask('m1'); assert.deepEqual(asked, ['m1']); answer(new Error('x')); await settle(); assert.deepEqual(failed, ['m1'])
  ask('m1'); assert.deepEqual(asked, ['m1', 'm1'], 'pressed again, it is asked for again'); answer(); await settle(); assert.deepEqual(failed, ['m1'])
  ask('m1'); const first = answer; ask('m2'); first(new Error('x')); await settle(); assert.deepEqual(failed, ['m1'], 'the person has gone on to another: nothing is given up'); assert.deepEqual(asked.slice(-2), ['m1', 'm2'])
  const widget = read('src/renderer/src/history/history-widget.tsx')
  assert.match(widget, /topicTurn\.current\.ask\(messageId, \(\) => window\.morse\.setChatFlags\(accountUid, chatId, \{ category: [^}]+\}\), reason => \{\n\s+const place = pendingScroll\.current\n\s+if \(place && place !== 'bottom' && place\.key === messageId\) pendingScroll\.current = null\n\s+controller\.toast\(/)
})

// ④ The place a story reply is prepared in holds one: a second, sent while the first was on its way, threw the first one's away.
test('④ story replies sent one after another go one at a time, in their order; one that fails does not stop the next; another account does not wait', async () => {
  const log: string[] = [], ends: Record<string, (error?: Error) => void> = {}
  const send = (id: string) => () => { log.push(`start ${id}`); return new Promise<string>((resolve, reject) => { ends[id] = error => { log.push(`end ${id}`); if (error) reject(error); else resolve(id) } }) }
  const one = inReplyLine('me', send('1')), two = inReplyLine('me', send('2')), three = inReplyLine('me', send('3')), other = inReplyLine('you', send('a'))
  await settle(); assert.deepEqual(log, ['start 1', 'start a']); ends['1']!(new Error('x')); await assert.rejects(one, { message: 'x' }); await settle()
  assert.deepEqual(log.slice(2), ['end 1', 'start 2']); ends['2']!(); assert.equal(await two, '2'); await settle(); ends['3']!(); ends.a!(); assert.equal(await three, '3'); assert.equal(await other, 'a')
  assert.match(read('src/renderer/src/stories/story-viewer.tsx'), /const sendStoryReply = \(accountUid: string, peer: PeerStories, item: PeerStoryRow, text: string\): Promise<string> => trackWrite\(inReplyLine\(accountUid, \(\) => sendOneReply\(accountUid, peer, item, text\)\)\)/)
})
