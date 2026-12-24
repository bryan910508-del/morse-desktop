import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountSession } from '../../src/main/accounts/session'
import { documents } from '../../src/main/network/firestore-values'

// Release security pass 12-01 P3 (checklist 2, review 21:2x ③): a forward to a person this account blocked was refused by
// the window only (forward-sheet.ts blockedChoice, contract Y1); main's checks (forwardDestination) took any 1:1 — a call that
// did not come through the box, or a job's later look, let it go to the server. Now every way that sends asks
// forwardDestination(chatId, true), which refuses a blocked peer in the window's words; the lists still show the chat, as
// the box does (it refuses at the send).
type Probe = { forwardDestination(this: unknown, chatId: string, sending?: boolean): unknown }
const proto = AccountSession.prototype as unknown as Probe
const fake = (blocked: string[]) => ({
  contextDialog: () => ({ kind: 'direct', participantUids: ['me', 'you'], title: '너', preview: '', composeAccess: true }),
  chatRows: new Map([[`${documents}/chats/d1`, { fields: {} }]]), profile: { uid: 'me' }, contacts: { snapshot: { blocked } } })

test('F-1 a send to a blocked person is refused in main; the list keeps the chat', () => {
  assert.throws(() => proto.forwardDestination.call(fake(['you']), 'd1', true), /차단한 사용자입니다/)
  assert.ok(proto.forwardDestination.call(fake(['you']), 'd1'), 'listed')
  assert.ok(proto.forwardDestination.call(fake([]), 'd1', true), 'not blocked')
})

test('F-2 every way that sends asks with sending', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.ok((session.match(/!this\.forwardDestination\(target\.chatId, true\)/g)?.length ?? 0) >= 9)
  assert.match(session, /targets\.some\(target => !this\.forwardDestination\(target, true\)\)/)
  assert.match(session.slice(session.indexOf('private sheetTarget('), session.indexOf('async scheduleForwardSheet(')), /this\.forwardDestination\(chatId, true\)/)
  assert.doesNotMatch(session, /!this\.forwardDestination\(target\.chatId\)\)/)
})
