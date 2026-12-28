import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { typingFollowed } from '../../src/main/accounts/chat-typing'
import { AccountSession } from '../../src/main/accounts/session'
import { roomMarkShown } from '../../src/shared/account-tools'

// #906 (contracts/blocked-peer-answer-draft.md §9-5): in a 1:1 with someone this account blocked, it neither says it is there nor follows what they write.
const everyone = { mode: 'everybody' as const, alwaysShareWith: [], neverShareWith: [] }
const room = (kind: string, ...participantUids: string[]) => ({ id: kind === 'memo' ? 'memo_me' : 'c1', kind: kind === 'memo' ? 'direct' : kind, participantUids }) as Parameters<typeof typingFollowed>[0]

test('the writing of a blocked person is not followed in their 1:1; everyone else’s is, and a group’s is', () => {
  assert.equal(typingFollowed(room('direct', 'me', 'you'), 'me', ['you']), false)
  assert.equal(typingFollowed(room('direct', 'me', 'you'), 'me', ['other']), true); assert.equal(typingFollowed(room('direct', 'me', 'you'), 'me', []), true)
  assert.equal(typingFollowed(room('group', 'me', 'you', 'x'), 'me', ['you']), true)
  for (const other of [room('secret', 'me', 'you'), room('memo', 'me')]) assert.equal(typingFollowed(other, 'me', []), false)
  assert.equal(typingFollowed(room('direct', 'me', 'you'), 'me', null), true, 'the list not read yet')
})

test('nor is this account marked in that room', () => {
  assert.equal(roomMarkShown(everyone, ['you'], ['you'], () => true), false); assert.equal(roomMarkShown(everyone, [], ['you'], () => true), true)
})

test('blocking or unblocking someone is taken at once by the open room and by the list', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), changed = session.slice(session.indexOf('  private roomMarkChanged(): void {'), session.indexOf('  private syncPresence(): void {'))
  assert.match(changed, /this\.syncPresence\(\)[\s\S]*this\.followTyping\(open\)[\s\S]*this\.followListTyping\(\)/)
})

test('blocking someone while writing to them takes back «writing» and the mark, in that order, and follows them no more; unblocking follows them again', () => {
  const calls: string[] = [], room = { id: 'c1', kind: 'direct', participantUids: ['me', 'you'] }, account = { closed: false, locked: false, status: 'ready', roomPresence: {}, selected: { dialog: { summary: room } }, profile: { uid: 'me' }, contacts: { blocked: [] as string[] },
    typing: { room: 'c1' as string | null, clear() { calls.push('unfollow'); this.room = null }, bind(id: string) { calls.push(`follow ${id}`); this.room = id } }, reader: {}, directPeers: () => ['you'], list: [room], listTyping: { bind: (rooms: unknown[]) => { calls.push(`list ${rooms.length}`) } },
    stopTyping: () => { calls.push('stop writing') }, syncPresence: () => { calls.push('mark') } }
  const session = AccountSession.prototype as unknown as Record<'roomMarkChanged' | 'followTyping' | 'followListTyping', (this: unknown, ...args: unknown[]) => void>
  Object.assign(account, { followTyping: session.followTyping, followListTyping: session.followListTyping })
  const said = (): string[] => { calls.length = 0; session.roomMarkChanged.call(account); return [...calls] }
  assert.deepEqual(said(), ['mark', 'list 1'], 'nobody blocked: nothing starts again')
  account.contacts.blocked = ['you']; assert.deepEqual(said(), ['stop writing', 'mark', 'unfollow', 'list 0'])
  account.contacts.blocked = []; assert.deepEqual(said(), ['mark', 'follow c1', 'list 1'])
})

test('one place each follows', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), changed = session.slice(session.indexOf('  private roomMarkChanged(): void {'), session.indexOf('  private syncPresence(): void {'))
  assert.match(changed, /if \(this\.typing\.room === summary\.id\) this\.typing\.clear\(\)/)
  assert.equal(session.match(/this\.typing\.bind\(/g)?.length, 1); assert.equal(session.match(/this\.listTyping\.bind\(/g)?.length, 1)
})
