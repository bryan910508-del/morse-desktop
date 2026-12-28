// #477, contracts/group-invite-link.md §10-3 · §10-4 2: a group that shows a new member nothing from before gives the line with the join's answer, and the
// app has it before the room opens. The server's own document (users/{uid}/historyClears) takes over when it arrives: the owner may open the past later,
// which deletes that document, so nothing of the line is kept on this device.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { HiddenChats, type MyHistoryClear } from '../../src/main/accounts/hidden-chats'
import type { HiddenChatCommand } from '../../src/main/storage/hidden-chat-table'
import { timestamp } from '../../src/main/network/firestore-values'
import { readGroupInviteJoin } from '../../src/shared/group-invite'
import { positionAt, withinCutoff } from '../../src/shared/model'

const at = 1_790_000_000_123, room = 'g1'
// The end of that millisecond as Firestore gives it back: whole microseconds.
const line = (ms: number): MyHistoryClear => ({ cutoff: timestamp({ seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1_000_000 + 999_000 }, ''), removeRow: false })
function chats() {
  const commands: HiddenChatCommand[] = []
  const hidden = new HiddenChats(async command => { commands.push(command); return [] as never }, () => {})
  return { hidden, commands }
}

test('the answer\'s line is read; one that is not a time is as if it were not there, since the person has joined', () => {
  assert.deepEqual(readGroupInviteJoin({ ok: true, chatId: room, joined: true, historyFrom: at }), { chatId: room, joined: true, historyFrom: at })
  for (const historyFrom of [undefined, null, 0, -1, 1.5, '1790000000123', Number.NaN]) assert.deepEqual(readGroupInviteJoin({ ok: true, chatId: room, joined: true, historyFrom }), { chatId: room, joined: true })
})
test('the room has its line at once, up to the end of that millisecond, and the server\'s same line changes nothing', () => {
  const { hidden, commands } = chats()
  assert.equal(hidden.joinedFrom(room, at), true)
  assert.equal(withinCutoff(positionAt(at, 'old'), hidden.cutoff(room)), true)
  assert.equal(withinCutoff(positionAt(at + 1, 'joined'), hidden.cutoff(room)), false, 'the «들어왔어요» line is shown')
  const before = JSON.stringify(hidden.cutoff(room)); hidden.setServer(new Map([[room, line(at)]]))
  assert.equal(JSON.stringify(hidden.cutoff(room)), before, 'an open room is read again when its line changes, so it must not')
  assert.deepEqual(commands, [], 'nothing of it is written on this device')
})
test('a list that comes before the server\'s line does not take it away; once the line came, only the server\'s holds', () => {
  const { hidden } = chats(); hidden.joinedFrom(room, at)
  hidden.setServer(new Map([['other', line(at - 9)]])); assert.ok(hidden.cutoff(room))
  hidden.setServer(new Map([[room, line(at - 5000)]])); assert.equal(withinCutoff(positionAt(at, 'old'), hidden.cutoff(room)), true, 'the line of an earlier stay is not this one')
  hidden.setServer(new Map([[room, line(at)]])); hidden.setServer(new Map())
  assert.equal(hidden.cutoff(room), null, 'the owner opened the past')
})
test('a line the server\'s document already has is not taken a second time', () => {
  const { hidden } = chats(); hidden.setServer(new Map([[room, line(at)]]))
  assert.equal(hidden.joinedFrom(room, at), false); hidden.setServer(new Map()); assert.equal(hidden.cutoff(room), null)
})
test('the join goes through the account, which has the line before it answers the window', () => {
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /requireActive\(identifier\(uid\)\)\.joinGroupInvite\(groupInviteToken\(/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /const joined = await this\.accountTools\.joinGroupInvite\(token\)\n\s+if \(!this\.closed && joined\.historyFrom !== undefined && this\.hiddenChats\.joinedFrom\(joined\.chatId, joined\.historyFrom\) && this\.chatsCurrent && this\.pinsCurrent\) this\.rebuild\(\)\n\s+return joined/)
})
