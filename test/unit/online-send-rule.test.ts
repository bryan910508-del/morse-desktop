import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { forwardSheetRows, onlineSendOffered, onlineSendRefusal, onlineSendRefusalText, type OnlineSendChat } from '../../src/shared/forward-sheet'

// Review 11-23 13:4x (handoff/post-launch-list.md «온라인시 보내기 대상 규칙 세 앱 맞춤»; release review 1231 F2): who
// «온라인시 보내기» goes to is one rule for the composer's text, the field's forward and the share box — tdesktop
// CanScheduleUntilOnline (history_view_schedule_box.cpp:299-307 @42f8a36d4): a person, not oneself, not a bot (Morse has
// none), not the notifications user (Morse's official accounts), whose last seen is shown. Before, the share box checked
// all of it and the composer (text and field) only that the chat was a 1:1, so the same forward went to an official account
// or a person whose last seen is hidden from the field and was refused in the box.
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
const sheet = readFileSync('src/shared/forward-sheet.ts', 'utf8')
const savedId = 'memo_me'
const chat = (over: Partial<OnlineSendChat> = {}): OnlineSendChat => ({ chatId: 'd1', kind: 'direct', peerUid: 'p1', peer: { s: 'online' }, ...over })

test('the rule: a 1:1 with one other person, not an official account, not Saved Messages, whose last seen is shown', () => {
  assert.equal(onlineSendRefusal(chat(), savedId), null)
  assert.equal(onlineSendRefusal(chat({ peer: { s: 'present', t: 1_800_000_000 } }), savedId), null)
  // Not a person to wait for: a group, a secret chat, Saved Messages, an official account, a 1:1 without one other person.
  for (const over of [{ kind: 'group' }, { kind: 'secret' }, { chatId: savedId }, { official: true }, { peerUid: null }] as Partial<OnlineSendChat>[]) {
    assert.equal(onlineSendRefusal(chat(over), savedId), 'not-person', JSON.stringify(over))
  }
  // A person whose last seen is hidden («recently», a week, a month, long ago) or not read yet.
  for (const peer of [{ s: 'hidden' }, { s: 'lastWeek' }, { s: 'lastMonth' }, { s: 'longTimeAgo' }, { s: 'none' }, { s: 'present' }, null, undefined] as OnlineSendChat['peer'][]) {
    assert.equal(onlineSendRefusal(chat({ peer }), savedId), 'hidden', JSON.stringify(peer))
  }
  assert.equal(onlineSendRefusalText('not-person'), '온라인 시 보내기는 1:1 채팅에서만 할 수 있어요')
  assert.equal(onlineSendRefusalText('hidden'), '보내는 방식을 다시 선택해 주세요.')
})

test('the share box offers the row when every chat chosen takes it (ranges::all_of), by the same rule', () => {
  const rows = (chats: OnlineSendChat[]) => forwardSheetRows({ chats, rooms: 0, savedId, fromInquiry: false, scheduleOn: true }).online
  // #142: the window offers it as Telegram-iOS does — an exact last seen, not online now (onlineSendOffered); main still takes
  // an online one (onlineSendRefusal above).
  const away = { s: 'present', t: 1 } as const
  assert.equal(rows([chat({ peer: away }), chat({ chatId: 'd2', peer: away })]), true)
  assert.equal(rows([chat({ peer: away }), chat({ chatId: 'd2' })]), false, 'online now')
  assert.equal(onlineSendOffered(chat(), savedId), false)
  assert.equal(onlineSendOffered(chat({ peer: away }), savedId), true)
  assert.equal(rows([chat(), chat({ chatId: 'd2', official: true })]), false)
  assert.equal(rows([chat(), chat({ chatId: 'd2', peer: { s: 'hidden' } })]), false)
  const body = sheet.slice(sheet.indexOf('export function forwardSheetRows('), sheet.indexOf('// Contract Y1'))
  assert.match(body, /online: later && chats\.every\(chat => onlineSendOffered\(chat, savedId\)\)/)
})

test('main checks the text, the field\'s forward and the share box with the one rule, the peer\'s last seen included', () => {
  const target = session.slice(session.indexOf('  private deferredTarget('), session.indexOf('  async sendDeferred('))
  assert.match(target, /const refusal = onlineSendRefusal\(\{ chatId: dialog\.id, kind: dialog\.kind, official: Boolean\(dialog\.official\), peerDeleted: Boolean\(dialog\.peerDeleted\), peerUid: recipientId \|\| null, peer: recipientId \? this\.presence\.snapshot\(\)\[recipientId\] : null \}, `memo_\$\{this\.profile\.uid\}`\)/)
  assert.match(target, /if \(refusal\) \{\s*recordDeferredStep\('online-refused', refusal\)\s*throw new Error\(onlineSendRefusalText\(refusal\)\)/)
  // The field's forward goes through the same check (scheduleForwardDraft → deferredTarget).
  const field = session.slice(session.indexOf('async scheduleForwardDraft('), session.indexOf('  private copyWriter('))
  assert.match(field, /const target = this\.deferredTarget\(request\)/)
  const box = session.slice(session.indexOf('  private sheetTarget('), session.indexOf('  async scheduleForwardSheet('))
  assert.match(box, /const refusal = onlineSendRefusal\(\{ chatId, kind: target\.kind, official: Boolean\(target\.official\), peerUid: peer \|\| null, peer: peer \? this\.presence\.snapshot\(\)\[peer\] : null \}, `memo_\$\{this\.profile\.uid\}`\)/)
  assert.match(box, /if \(refusal\) throw new Error\(onlineSendRefusalText\(refusal\)\)/)
  assert.doesNotMatch(box, /lastSeenShown/)
})

test('the composer offers «온라인시 보내기» only where the rule takes it, for the text and the field\'s forward alike', () => {
  assert.match(compose, /const onlinePeer = dialog\?\.kind === 'direct' && dialog\.participantUids\.length === 2 \? dialog\.participantUids\.find\(uid => uid !== accountUid\) \?\? null : null/)
  assert.match(compose, /const onlinePresence = useDesktop\(snapshot => onlinePeer \? snapshot\?\.presence\[onlinePeer\] \?\? null : null\)/)
  assert.match(compose, /const onlineOk = Boolean\(dialog\) && onlineSendOffered\(\{ chatId, kind: dialog!\.kind, official: Boolean\(dialog!\.official\), peerDeleted: Boolean\(dialog!\.peerDeleted\), peerUid: onlinePeer, peer: onlinePresence \}, `memo_\$\{accountUid\}`\)/)
  assert.match(compose, /later && onlineOk \? \{ label: tr\('온라인시 보내기'\)/)
  assert.doesNotMatch(compose, /later && !isSavedMessages\(accountUid, chatId\) \? \{ label: tr\('온라인시 보내기'\)/)
  // The chat on screen's peer is watched (presence surface 'chat'), so its last seen is there while the chat is open.
  // #74 ② · 1-21 release review ⑦: a group's members are their own surface ('group'); a 1:1 is its peer (directPeers).
  assert.match(session, /this\.showChatPresence\(dialog\.summary\.id\)/)
  assert.match(session, /this\.presence\.setPeers\('chat', group \? \[\] : this\.directPeers\(\[chatId\]\)\)/)
})

// Review 11-24 08:5x ① (reports/desktop/2026-11-23-cross-sticker-online.md §4; the same in the three apps): a 1:1 whose
// peer withdrew (DialogSummary.peerDeleted, firestore-values.ts participantInfo.<peer>.accountDeleted) is no person to wait
// for — refused as «사람 아님» in the one rule, whatever last seen the withdrawn account still carries. Before, only the bar
// above the chat read the flag, so an «online» left on the account offered the row and main queued it.
test('a 1:1 whose peer withdrew is no person to wait for: no row, and main refuses it again, last seen online or not', () => {
  for (const peer of [{ s: 'online' }, { s: 'present', t: 1_800_000_000 }, { s: 'hidden' }, null] as OnlineSendChat['peer'][]) {
    assert.equal(onlineSendRefusal(chat({ peerDeleted: true, peer }), savedId), 'not-person', JSON.stringify(peer))
  }
  assert.equal(onlineSendRefusal(chat({ peerDeleted: false }), savedId), null)
  // The share box takes the same rule (it lists no such room — forwardDestination — but the rule alone would refuse it).
  assert.equal(forwardSheetRows({ chats: [chat(), chat({ chatId: 'd2', peerDeleted: true })], rooms: 0, savedId, fromInquiry: false, scheduleOn: true }).online, false)
  // The composer's row and main's check again both hand the chat's flag to it (pinned with the forms above).
  assert.match(compose, /peerDeleted: Boolean\(dialog!\.peerDeleted\)/)
  assert.match(session.slice(session.indexOf('  private deferredTarget('), session.indexOf('  async sendDeferred(')), /peerDeleted: Boolean\(dialog\.peerDeleted\)/)
})
