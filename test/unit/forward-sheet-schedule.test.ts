import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { blockedChoice, forwardSheetRows, forwardSheetScheduleRequest, lastSeenShown, type ForwardSheetChoice } from '../../src/shared/forward-sheet'
import { forwardBatchRequest } from '../../src/shared/forward-batch'
import { forwardCopyId } from '../../src/main/accounts/scheduled-forward'

// Contract F-forward «다름 6» (contracts/F-forward-scheduled-draft.md, review 11-20 09:1x) — the share box's send menu, as
// tdesktop's ShareBox has it (share_box.cpp:529-547 sendMenuDetails · :586-600 · :1865-1880 @42f8a36d4): silent, scheduled,
// «when online» for one 1:1 whose last seen is shown, and a reminder when Saved Messages alone is chosen.
// Plan: reports/desktop/2026-11-20-plan-forward-sheet-schedule.md.
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
const savedId = 'memo_me'
const choice = (over: Partial<ForwardSheetChoice> = {}): ForwardSheetChoice =>
  ({ chats: [{ chatId: 'g1', kind: 'group' }, { chatId: 'd1', kind: 'direct', peer: { s: 'online' } }], rooms: 0, savedId, fromInquiry: false, scheduleOn: true, ...over })

// tdesktop LastseenStatus::isHidden() is !_available (data_lastseen_status.h:39-53): «recently», within a week or a month and
// long ago are hidden; online and an exact moment are shown (CanScheduleUntilOnline, history_view_schedule_box.cpp:299-306).
test('a last seen is shown when online or an exact moment', () => {
  assert.equal(lastSeenShown({ s: 'online' }), true)
  assert.equal(lastSeenShown({ s: 'present', t: 1_800_000_000 }), true)
  for (const s of ['hidden', 'lastWeek', 'lastMonth', 'longTimeAgo', 'none'] as const) assert.equal(lastSeenShown({ s }), false, s)
  assert.equal(lastSeenShown(null), false)
  assert.equal(lastSeenShown(undefined), false)
})

test('rows: chats — silent and scheduled; Saved Messages alone — the reminder only (Type::Reminder)', () => {
  assert.deepEqual(forwardSheetRows(choice()), { silent: true, schedule: 'scheduled', online: false })
  assert.deepEqual(forwardSheetRows(choice({ chats: [{ chatId: savedId, kind: 'direct' }] })), { silent: false, schedule: 'reminder', online: false })
  assert.deepEqual(forwardSheetRows(choice({ chats: [{ chatId: savedId, kind: 'direct' }, { chatId: 'g1', kind: 'group' }] })), { silent: true, schedule: 'scheduled', online: false })
  assert.deepEqual(forwardSheetRows(choice({ chats: [] })), { silent: false, schedule: null, online: false })
})

test('rows: «when online» for 1:1s whose last seen is shown — not a group, Saved Messages or a hidden one', () => {
  // #142 (review 12-01 11:4x): offered as Telegram-iOS offers it — not for someone online now (onlineSendOffered).
  assert.equal(forwardSheetRows(choice({ chats: [{ chatId: 'd1', kind: 'direct', peer: { s: 'online' } }] })).online, false)
  assert.equal(forwardSheetRows(choice({ chats: [{ chatId: 'd1', kind: 'direct', peer: { s: 'present', t: 1_800_000_000 } }] })).online, true)
  assert.equal(forwardSheetRows(choice({ chats: [{ chatId: 'd1', kind: 'direct', peer: { s: 'hidden' } }] })).online, false)
  assert.equal(forwardSheetRows(choice({ chats: [{ chatId: 'd1', kind: 'direct', peer: null }] })).online, false)
  assert.equal(forwardSheetRows(choice({ chats: [{ chatId: 'g1', kind: 'group', peer: { s: 'online' } }] })).online, false)
  assert.equal(forwardSheetRows(choice({ chats: [{ chatId: savedId, kind: 'direct', peer: { s: 'online' } }] })).online, false)
})

test('rows: switch off, a room mixed in, or a box opened from a room — no scheduled or online row', () => {
  const one = [{ chatId: 'd1', kind: 'direct' as const, peer: { s: 'online' as const } }]
  assert.deepEqual(forwardSheetRows(choice({ chats: one, scheduleOn: false })), { silent: true, schedule: null, online: false })
  assert.deepEqual(forwardSheetRows(choice({ chats: one, rooms: 1 })), { silent: false, schedule: null, online: false })
  assert.deepEqual(forwardSheetRows(choice({ chats: one, fromInquiry: true })), { silent: false, schedule: null, online: false })
})

test('the request: chats only, «when online» to one, the messages of one chat or a field\'s draft', () => {
  const sources = [{ chatId: 'src1', messageId: 'm1', version: '1:0' }, { chatId: 'src1', messageId: 'm2', version: '1:0' }]
  assert.deepEqual(forwardSheetScheduleRequest({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: true, targets: ['b', 'a'], items: { sources } }),
    { id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: true, targets: ['b', 'a'], items: { sources } })
  assert.deepEqual(forwardSheetScheduleRequest({ id: 'op1', kind: 'online', scheduledAt: null, silent: false, targets: ['a'], items: { draftChatId: 'c1' } }).items, { draftChatId: 'c1' })
  assert.deepEqual(forwardSheetScheduleRequest({ id: 'op1', kind: 'online', scheduledAt: null, silent: false, targets: ['a', 'b'], items: { sources } }).targets, ['a', 'b'], 'review 09:5x ①: several')
  assert.throws(() => forwardSheetScheduleRequest({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: ['sub_inq_x'], items: { sources } }))
  assert.throws(() => forwardSheetScheduleRequest({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: ['a', 'a'], items: { sources } }))
  assert.throws(() => forwardSheetScheduleRequest({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: [], items: { sources } }))
  assert.throws(() => forwardSheetScheduleRequest({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: ['a'], items: { sources: [sources[0], { ...sources[1], chatId: 'src2' }] } }))
  assert.throws(() => forwardSheetScheduleRequest({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: ['a'], items: { sources: [{ chatId: 'sub_inq_x', messageId: 'm1', version: '1:0' }] } }))
  assert.throws(() => forwardSheetScheduleRequest({ id: 'op1', kind: 'scheduled', scheduledAt: 5, silent: false, targets: ['a'], items: {} }))
})

// F6 for the box: the copies' ids come from the box (its operation) and each chat — pressed again, the same ids; another chat,
// other ids.
test('the box\'s copies take fixed ids from its operation and the chat', () => {
  assert.equal(forwardCopyId('me', 'a', 'sheet:op1', 'src1', 'm1'), forwardCopyId('me', 'a', 'sheet:op1', 'src1', 'm1'))
  assert.notEqual(forwardCopyId('me', 'a', 'sheet:op1', 'src1', 'm1'), forwardCopyId('me', 'b', 'sheet:op1', 'src1', 'm1'))
  const body = session.slice(session.indexOf('async scheduleForwardSheet('), session.indexOf('async cancelDeferred('))
  assert.match(body, /key: `sheet:\$\{request\.id\}`/)
  assert.match(body, /key: held\.key/, 'a field\'s draft keeps its own ids, as the composer\'s schedule names them')
})

// F4 over every chat: each chat's copies made (shared into it once) before the first write; one gone original refuses all.
test('the session: every chat\'s copies are made and checked before anything is written; one original gone refuses all', () => {
  const body = session.slice(session.indexOf('async scheduleForwardSheet('), session.indexOf('async cancelDeferred('))
  assert.ok(body.length > 0)
  const made = body.indexOf('await prepareForwardCopies('), checked = body.indexOf('if (!copiesWritable(states))'), wrote = body.indexOf('await writeForwardCopies(')
  assert.ok(made > 0 && checked > made && wrote > checked, 'made → checked → written')
  assert.match(body, /for \(const target of targets\) \{[\s\S]*?await prepareForwardCopies\(/)
  assert.match(body, /share: async ids => this\.forwardShare\(run\.sourceChatId, \[target\.chatId\]\)\.objects\(ids, signal\)/)
  assert.match(body, /if \(draftSourcesLeft\(run\.sources\.length, sources\.length\) !== 'all'\) throw /)
  assert.match(body, /if \(!await this\.shareSwitch\(\)\) throw /)
  assert.match(body, /if \(this\.forwardPreparation \|\| this\.forwardBusy\) throw [\s\S]*?this\.forwardBusy = true[\s\S]*?\} finally \{ this\.forwardBusy = false \}/)
  assert.doesNotMatch(body, /writeDeferredText/, 'no text')
})

test('the session: «when online» checks each 1:1 and its shown last seen again', () => {
  const target = session.slice(session.indexOf('private sheetTarget('), session.indexOf('async scheduleForwardSheet('))
  // Release security pass 12-01 P3: the sheet's target is asked as a send (a blocked peer refused in main).
  assert.match(target, /this\.forwardDestination\(chatId, true\)/)
  // Review 11-23 13:4x: the one rule (online-send-rule.test.ts), the peer's shown last seen included.
  assert.match(target, /onlineSendRefusal\(\{ chatId, kind: target\.kind, official: Boolean\(target\.official\), peerUid: peer \|\| null, peer: peer \? this\.presence\.snapshot\(\)\[peer\] : null \}/)
})

test('the box: right click on «전달» opens the send menu; a schedule goes to the queue, never into a chat\'s field', () => {
  assert.match(box, /onContextMenu=\{event => \{ event\.preventDefault\(\); openSendMenu\(pointFor\(event, event\.currentTarget\)\) \}\}/)
  assert.match(box, /const rows = forwardSheetRows\(/)
  const later = box.slice(box.indexOf('async function scheduleSheet('), box.indexOf('const openSendMenu'))
  assert.match(later, /window\.morse\.scheduleForwardSheet\(accountUid, \{ id: operationId, kind, scheduledAt, silent, targets: selected,/)
  assert.doesNotMatch(later, /setForwardDraft\(|moveForwardDraft|openChat/)
  assert.match(box, /showScheduleBox\(\(at, silent\) => \{ void scheduleSheet\('scheduled', at, silent\) \}, label\)/)
  assert.match(box, /rows\.schedule === 'reminder' \? tr\('리마인더 설정'\) : tr\('예약 전송'\)/)
})

// tdesktop's «Send without sound» in the box: the copies go now, silently; a single chat too goes at once (submit(options)).
test('silent now: the batch carries it, and the box sends it at once', () => {
  const sources = [{ chatId: 'src1', messageId: 'm1', version: '1:0' }]
  assert.equal(forwardBatchRequest({ id: 'op1', sources, targets: [{ chatId: 'a', messageIds: ['x1'] }], silent: true }).silent, true)
  assert.equal('silent' in forwardBatchRequest({ id: 'op1', sources, targets: [{ chatId: 'a', messageIds: ['x1'] }] }), false, 'an old request keeps its identity')
  const batch = session.slice(session.indexOf('  forwardBatch(request: ForwardBatchRequest)'), session.indexOf('  setForwardDraft('))
  assert.match(batch, /this\.forwardShare\(request\.sources\[0\]!\.chatId, request\.targets\.map\(target => target\.chatId\)\), request\.silent === true\)/)
  assert.match(box, /if \(!silent && !words && forwardOpensDraft\(/)
})

test('the presence of the one 1:1 chosen is watched while the box is open', () => {
  assert.match(readFileSync('src/main/accounts/presence.ts', 'utf8'), /export type PresenceSurface = 'chat' \| 'profile' \| (?:'members' \| )?'dialogs' \| 'contacts' \| 'share'/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('share-presence-peers', /)
  assert.match(box, /window\.morse\.sharePresencePeers\(accountUid, /)
})

// Self-review (reports/desktop/2026-11-20-forward-sheet-schedule.md) ①, CONFIRMED: the box's clear of the watched 1:1 is
// taken whatever the state — under the lock, and for an account no longer the active one (the layers close after a switch).
test('self-review ①: the share watch is let go under the lock and after an account switch', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  const handler = index.slice(index.indexOf("handle('share-presence-peers', "), index.indexOf('// The composer says whether its person is typing'))
  const clear = handler.indexOf("if (!list.length) { accounts.all.find(session => session.profile.uid === id)?.presence.setPeers('share', []); return }"), locked = handler.indexOf('if (screenLocked) return')
  assert.ok(clear > 0 && locked > clear, 'the clear comes before the lock\'s refusal')
})

// Self-review ②, CONFIRMED: a schedule whose writes stopped partway has put copies in some queues; «전달» or «무음 전송» from
// the same box would send those again (the composer's rule 19:4x leaves them out; the box cannot). Main answers {partial}
// once the writes began, and the box then offers only the schedule again (the same ids: only what is missing) or «취소».
test('self-review ②: after a partial schedule the box sends nothing now', () => {
  const body = session.slice(session.indexOf('async scheduleForwardSheet('), session.indexOf('async cancelDeferred('))
  assert.match(body, /async scheduleForwardSheet\(request: ForwardSheetScheduleRequest\): Promise<ForwardScheduleResult> \{/)
  assert.match(body, /\} catch \(error\) \{\n\s*forwardScheduleFailure\(error, request\.kind\)\n\s*return \{ partial: tr\('일부만 예약됐어요\. 각 대화의 예약된 메시지를 확인해 주세요\.'\) \}/)
  assert.match(box, /if \(result !== 'done'\) \{ setQueuedSome\(true\); setError\(result\.partial\); return \}/)
  assert.match(box, /async function submit\(silent = false\): Promise<void> \{\n\s*if \(busy \|\| !chosen \|\| queuedSome\) return/)
  assert.match(box, /disabled=\{busy \|\| !chosen \|\| queuedSome\} onClick=\{\(\) => \{ void submit\(\) \}\}/)
  assert.match(box, /rows\.silent && !queuedSome && \{ label: tr\('무음 전송'\)/)
  for (const file of ['en', 'ru']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8'))['일부만 예약됐어요. 각 대화의 예약된 메시지를 확인해 주세요.'], file)
})

// Review 11-20 09:5x ① (contract «검토 정함 (11-20 09:5x)» 바로잡음): tdesktop shows «when online» when every chosen peer can
// take it — ranges::all_of(selected, CanScheduleUntilOnline) (share_box.cpp:529-547): a person, not oneself, not a bot or
// the notifications user, last seen shown (history_view_schedule_box.cpp:299-308). Several too; the reminder stays one.
test('09:5x ①: «when online» for every chosen 1:1 whose last seen is shown, several too; an official account is not', () => {
  // #142: the 1:1 that takes it is away with an exact last seen (an online one is not offered it).
  const away = { s: 'present', t: 1_800_000_000 } as const
  const direct = (chatId: string, peer: ForwardSheetChoice['chats'][number]['peer'], official = false) => ({ chatId, kind: 'direct' as const, peer, ...(official ? { official } : {}) })
  assert.equal(forwardSheetRows(choice({ chats: [direct('d1', away), direct('d2', { s: 'present', t: 1_800_000_000 })] })).online, true)
  assert.equal(forwardSheetRows(choice({ chats: [direct('d1', away), direct('d2', { s: 'hidden' })] })).online, false)
  assert.equal(forwardSheetRows(choice({ chats: [direct('d1', away), { chatId: 'g1', kind: 'group' }] })).online, false)
  assert.equal(forwardSheetRows(choice({ chats: [direct('d1', away), direct(savedId, { s: 'online' })] })).online, false)
  assert.equal(forwardSheetRows(choice({ chats: [direct('d1', away, true)] })).online, false)
  assert.match(box, /window\.morse\.sharePresencePeers\(accountUid, directChosen\)/)
  const target = session.slice(session.indexOf('private sheetTarget('), session.indexOf('async scheduleForwardSheet('))
  assert.match(target, /official: Boolean\(target\.official\)[^\n]*`memo_\$\{this\.profile\.uid\}`\)/)
})

// Review 11-20 09:5x ② (D1): tdesktop's schedule box opens at DefaultScheduleTime() = now + 600 s
// (history_view_schedule_box.cpp:295-296) and refuses below now + kMinimalSchedule (10 s, choose_date_time.cpp:34 ·
// :147-149 · :278); the composer's, the field's and the box's schedule use the one box.
test('09:5x ② (D1): the schedule box opens at now + 10 minutes and takes from now + 10 seconds', () => {
  const deferred = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(deferred, /const next = new Date\(Date\.now\(\) \+ defaultScheduleAheadMs\)/)
  assert.match(deferred, /at < Date\.now\(\) \+ minScheduleAheadMs \|\| at > Date\.now\(\) \+ maxScheduleAheadMs/)
  const shared = readFileSync('src/shared/deferred-send.ts', 'utf8')
  assert.match(shared, /export const defaultScheduleAheadMs = 600 \* 1000/)
  assert.match(shared, /export const minScheduleAheadMs = 10 \* 1000/)
})

// Review 11-20 09:5x ③ (D2): a time already past is refused before anything is shared — the box's schedule and the field's.
test('09:5x ③ (D2): a past time is refused before the share, in the box and in the field', () => {
  const sheet = session.slice(session.indexOf('async scheduleForwardSheet('), session.indexOf('async cancelDeferred('))
  // Review 11-21 11:3x: the rule is one helper now (shared scheduleWindow), the box's and the field's alike.
  assert.ok(sheet.indexOf('scheduleWindow(request.scheduledAt)') > 0 && sheet.indexOf('this.shareSwitch()') > sheet.indexOf('scheduleWindow(request.scheduledAt)'))
  const field = session.slice(session.indexOf('async scheduleForwardDraft('), session.indexOf('  private copyWriter('))
  assert.ok(field.indexOf('const target = this.deferredTarget(request)') > 0 && field.indexOf('this.shareSwitch()') > field.indexOf('const target = this.deferredTarget(request)'))
  const check = session.slice(session.indexOf('  private deferredTarget('), session.indexOf('  async sendDeferred('))
  assert.match(check, /if \(request\.kind === 'scheduled'\) scheduleWindow\(request\.scheduledAt\)/)
  const shared = readFileSync('src/shared/deferred-send.ts', 'utf8')
  assert.match(shared, /if \(at === null \|\| at <= Date\.now\(\) \|\| at > Date\.now\(\) \+ maxScheduleAheadMs\) throw new Error\(tr\('예약 시간은 지금 이후 1년 안으로 골라 주세요\.'\)\)/)
})

// Review 11-20 09:5x ④ (D3): the other way of self-review ② — once a send now from this box has begun putting copies in
// (chats or rooms), its scheduled and online rows are gone, so those copies are not queued a second time.
test('09:5x ④ (D3): after a send now began, the box offers no schedule', () => {
  assert.match(box, /async function forwardToChats\(silent: boolean\): Promise<void> \{\n\s*await savedReady\(\)\n\s*setSentNow\(true\)/)
  assert.match(box, /if \(selectedRooms\.length\) setSentNow\(true\)\n\s*const \{ missed, why \} = await forwardToRooms\(/)
  assert.match(box, /rows\.online && !sentNow && \{ label: tr\('온라인시 보내기'\)/)
  assert.match(box, /rows\.schedule && !sentNow && \{ label,/)
  assert.match(box, /async function scheduleSheet\([^)]*\): Promise<void> \{\n\s*if \(busy \|\| !selected\.length \|\| sentNow\) return/)
})

// Contract Y1 (review 11-20 15:5x, «Y1 정함»): a 1:1 with a person this account blocked is refused before anything is
// written — send now, silent, scheduled and «when online» alike — with the reason. tdesktop leaves it to Telegram's server,
// which takes it; Morse's server refuses it (morse-release-authority.js :244-248, the socket's BLOCKED) only after the write,
// so a send now would fail on its row and a schedule at its time. iOS refuses the same way from its blocked list
// (AppState.isBlocked → chat.t043, MorseForwardSheetSchedule.swift:88-93). A person who blocked this account is the server's.
test('Y1: a 1:1 with a person this account blocked is in the choice; a group, Saved Messages or an unread list is not', () => {
  const blocked = ['p-blocked']
  assert.equal(blockedChoice([{ chatId: 'd1', kind: 'direct', peerUid: 'p-blocked' }], savedId, blocked), true)
  assert.equal(blockedChoice([{ chatId: 'g1', kind: 'group' }, { chatId: 'd2', kind: 'direct', peerUid: 'p-other' }, { chatId: 'd1', kind: 'direct', peerUid: 'p-blocked' }], savedId, blocked), true)
  assert.equal(blockedChoice([{ chatId: 'd2', kind: 'direct', peerUid: 'p-other' }], savedId, blocked), false)
  assert.equal(blockedChoice([{ chatId: 'g1', kind: 'group', peerUid: 'p-blocked' }], savedId, blocked), false)
  assert.equal(blockedChoice([{ chatId: savedId, kind: 'direct', peerUid: 'p-blocked' }], savedId, blocked), false)
  assert.equal(blockedChoice([{ chatId: 'd1', kind: 'direct', peerUid: null }], savedId, blocked), false)
  assert.equal(blockedChoice([{ chatId: 'd1', kind: 'direct', peerUid: 'p-blocked' }], savedId, null), false)
  assert.equal(blockedChoice([], savedId, blocked), false)
})

test('Y1: the box refuses a blocked 1:1 before any write — send now, silent, the schedule box and the queue', () => {
  // Self-review 11-20 18:4x: main's listened list, read when pressed (self-review-y1-unblock.test.ts).
  assert.match(box, /blockedChoice\(chats, savedId, blockedUidsNow\(accountUid\)\)/)
  assert.match(box, /tr\('차단한 사용자입니다\. 차단을 해제한 뒤 메시지를 보낼 수 있어요\.'\)/)
  const submit = box.slice(box.indexOf('async function submit('), box.indexOf('async function savedReady('))
  assert.ok(submit.includes('if (await refuseBlocked()) return'), 'submit refuses')
  assert.ok(submit.indexOf('if (await refuseBlocked()) return') < submit.indexOf('setForwardDraftDrop'), 'before the draft takes its option')
  const schedule = box.slice(box.indexOf('async function scheduleSheet('), box.indexOf('const openSendMenu'))
  assert.ok(schedule.includes('if (await refuseBlocked()) return'), 'the schedule refuses')
  assert.ok(schedule.indexOf('if (await refuseBlocked()) return') < schedule.indexOf('scheduleForwardSheet'), 'before the queue')
  assert.match(box, /onSelect: \(\) => \{ void refuseBlocked\(\)\.then\(blocked => \{ if \(!blocked\) showScheduleBox\(/)
})
