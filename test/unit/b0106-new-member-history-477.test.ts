// #477, contracts/group-invite-link.md §10-1 · §10-8 (the picture the user chose, reports/review/2026-12-21-group-history-setting.png): a group's owner chooses
// what its new members see of the messages from before they came — hidden or shown — and who comes in is told where the messages begin for them.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { MorseCallableFailure } from '../../src/main/network/morse-callable'
import { AccountToolsApi } from '../../src/main/api/account-tools'
import { featureSwitches } from '../../src/main/api/feature-switch'
import { HiddenChats, type MyHistoryClear } from '../../src/main/accounts/hidden-chats'
import type { AccountAuthorization } from '../../src/main/messaging/outbox'
import { decodeDialog, decodeMessage, documents, timestamp, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'
import { newMemberHistoryEdit, newMemberHistoryOf, newMemberHistoryRefused } from '../../src/shared/group-history'
import { setLanguage } from '../../src/shared/i18n'

const read = (path: string): string => readFileSync(path, 'utf8')
const s = (stringValue: string) => ({ stringValue }), uids = (...values: string[]) => ({ arrayValue: { values: values.map(s) } })
const room = (fields: Record<string, unknown> = {}): FirestoreDocument => ({ name: `${documents}/chats/g1`, updateTime: { seconds: '1', nanos: 0 },
  fields: { type: s('group'), name: s('그룹'), participantUids: uids('me', 'ann'), createdBy: s('me'), ...fields } } as unknown as FirestoreDocument)

test('the room says «joined» or it shows all of it; a discussion room or a value not known says nothing', () => {
  assert.equal(newMemberHistoryOf('joined'), 'joined')
  for (const raw of ['all', '', undefined, null, 1, 'JOINED']) assert.equal(newMemberHistoryOf(raw), 'all')
  assert.equal(decodeDialog(room({ newMemberHistory: s('joined') }), 'me')?.summary.newMemberHistory, 'joined')
  for (const fields of [{}, { newMemberHistory: s('all') }, { newMemberHistory: s('later') }, { newMemberHistory: s('joined'), isChannelDiscussion: { booleanValue: true } }])
    assert.equal(decodeDialog(room(fields), 'me')?.summary.newMemberHistory, undefined)
})
test('a choice goes to the server\'s own function with the account it is for; what goes over the bridge is checked', async () => {
  assert.deepEqual(newMemberHistoryEdit({ chatId: 'g1', value: 'joined' }), { chatId: 'g1', value: 'joined' })
  for (const raw of [null, {}, { chatId: 'g1' }, { chatId: 'g1', value: 'none' }, { chatId: '', value: 'all' }, { chatId: 'g1', value: 'all', uid: 'x' }]) assert.throws(() => newMemberHistoryEdit(raw))
  const api = new AccountToolsApi('me', {} as AccountAuthorization, () => true) as unknown as Record<string, unknown>, calls: unknown[] = []
  let answer: () => unknown = () => ({ ok: true, chatId: 'g1', newMemberHistory: 'joined' })
  api.call = async (...args: unknown[]) => { calls.push(args); return answer() }
  const set = (value: 'joined' | 'all') => (api as unknown as AccountToolsApi).setNewMemberHistory({ chatId: 'g1', value })
  assert.deepEqual(await set('joined'), { outcome: 'saved', message: '' })
  assert.deepEqual(calls, [['setMorseGroupNewMemberHistory', { chatId: 'g1', value: 'joined', expectedUid: 'me' }]])
  answer = () => { throw new MorseCallableFailure('answered', 'PERMISSION_DENIED', 'NOT_OWNER') }
  assert.deepEqual(await set('all'), { outcome: 'closed', message: '방장만 바꿀 수 있어요.' })
  answer = () => { throw new MorseCallableFailure('not-sent', '') }
  assert.deepEqual(await set('all'), { outcome: 'kept', message: '바꾸지 못했어요. 연결을 확인해 주세요.' })
})
test('each refusal: the owner is another now, the setting is off or the room is no group — the box closes; too many members or no connection — it stays', () => {
  assert.deepEqual(newMemberHistoryRefused('NOT_OWNER'), { outcome: 'closed', message: '방장만 바꿀 수 있어요.' })
  for (const reason of ['SETTING_OFF', 'NOT_GROUP']) assert.deepEqual(newMemberHistoryRefused(reason), { outcome: 'closed', message: '지금은 바꿀 수 없어요.' })
  assert.deepEqual(newMemberHistoryRefused('ACCOUNT_CHANGED'), { outcome: 'closed', message: '' })
  assert.deepEqual(newMemberHistoryRefused('ROOM_TOO_LARGE'), { outcome: 'kept', message: '지금은 바꿀 수 없어요.' })
  assert.deepEqual(newMemberHistoryRefused(''), { outcome: 'kept', message: '바꾸지 못했어요. 연결을 확인해 주세요.' })
})
test('the row: the owner of an ordinary group, under its links, only while the switch is on; the mark moves when the server has answered', () => {
  assert.equal((featureSwitches as Record<string, string>).group_new_member_history, 'groupNewMemberHistory')
  const panel = read('src/renderer/src/info/info-panel.tsx')
  assert.match(panel, /label=\{tr\('초대 링크'\)\}[^\n]*\n(?:\s*\{\/\*[^\n]*\n)?\s*\{owner && plain && historyOn && <ActionRow icon=\{<History size=\{20\} \/>\} label=\{tr\('새 멤버의 지난 대화'\)\} detail=\{newMemberHistoryName\(dialog\.newMemberHistory\)\} onClick=\{\(\) => showNewMemberHistoryBox\(accountUid, dialog\.id, historyGone\)\} \/>\}/)
  const box = read('src/renderer/src/boxes/group-history-box.tsx')
  assert.match(box, /className="settings-list-box"/); assert.match(box, /<p className="box-note">\{shown/)
  assert.match(box, /const shown = answered \?\? live/)
  assert.match(box, /if \(result\.outcome === 'saved'\) setAnswered\(value\)/)
  assert.match(box, /useEffect\(\(\) => \{ setAnswered\(null\) \}, \[live\]\)/)
  assert.match(box, /if \(result\.outcome === 'closed'\) \{ gone\(\); close\(\) \}/)
  assert.match(box, /disabled=\{busy\} checked=\{shown === value\}/)
  assert.match(box, /shown === 'joined' \? tr\('링크로 들어온 사람과 직접 추가한 사람 모두에게 적용돼요\. 바꾼 뒤에 들어오는 사람부터 적용돼요\.'\) : tr\('지금 멤버에게도 처음 메시지부터 보여요\.'\)/)
  assert.match(read('src/main/index.ts'), /handle\('set-new-member-history', \(uid, raw\) => \{\n\s+if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)\n\s+return accounts\.requireActive\(identifier\(uid\)\)\.accountTools\.setNewMemberHistory\(newMemberHistoryEdit\(raw\)\)/)
})
test('who came in is told where the messages begin: under this account\'s own line, only while its line is the one of its coming in', () => {
  setLanguage('ko')
  const at = 1_790_000_000_123, edge = (ms: number) => timestamp({ seconds: String(Math.floor(ms / 1000)), nanos: (ms % 1000) * 1_000_000 + 999_000 }, '')
  const dialog = (cutoff: ReadDialog['cutoff']): ReadDialog => ({ ...decodeDialog(room({ newMemberHistory: s('joined') }), 'me')!, cutoff })
  const line = (fields: Record<string, unknown>): FirestoreDocument => ({ name: `${documents}/chats/g1/messages/sys1`, updateTime: { seconds: '1', nanos: 0 },
    fields: { createdAt: { timestampValue: { seconds: String(Math.floor((at + 1) / 1000)), nanos: ((at + 1) % 1000) * 1_000_000 } }, senderId: s('ann'), type: s('text'), isSystem: { booleanValue: true }, text: s('Ann added me'),
      systemKind: s('memberAdded'), systemActorUid: s('ann'), systemTargetUids: uids('me', 'bob'), ...fields } } as unknown as FirestoreDocument)
  const added = decodeMessage(line({}), dialog(edge(at)))!
  assert.equal(added.startsHere, true, 'added by a member, with others'); assert.ok(!added.text.includes('들어온 뒤'), 'the list, a notice and a quote keep the line itself')
  assert.equal(decodeMessage(line({ systemActorUid: s('me'), systemTargetUids: uids('me') }), dialog(edge(at)))!.startsHere, true, 'by the link')
  assert.equal(decodeMessage(line({ systemTargetUids: uids('bob') }), dialog(edge(at)))!.startsHere, undefined, 'somebody else came')
  assert.equal(decodeMessage(line({ systemKind: s('memberRemoved') }), dialog(edge(at)))!.startsHere, undefined)
  assert.equal(decodeMessage(line({}), dialog(null))!.startsHere, undefined, 'the group shows its past')
  assert.equal(decodeMessage(line({}), dialog(edge(at - 5000)))!.startsHere, undefined, 'a line of one\'s own from before')
  assert.match(read('src/renderer/src/history/message.tsx'), /\{message\.startsHere && `\\n\$\{tr\('들어온 뒤의 대화부터 볼 수 있어요'\)\}`\}/)
})
test('the answer\'s line goes when the group shows its past before the server\'s own document of it came (review 12-25 07:45)', () => {
  const at = 1_790_000_000_123, chats = new HiddenChats(async () => [] as never, () => {})
  chats.joinedFrom('g1', at); chats.showsPast('g1'); assert.equal(chats.cutoff('g1'), null)
  const mine: MyHistoryClear = { cutoff: timestamp({ seconds: '1790000001', nanos: 0 }, ''), removeRow: false }
  chats.setServer(new Map([['g1', mine]])); chats.showsPast('g1'); assert.deepEqual(chats.cutoff('g1'), mine.cutoff, 'what the server keeps stays: a clear of one\'s own')
  assert.match(read('src/main/accounts/session.ts'), /if \(value\.summary\.newMemberHistory !== 'joined'\) this\.hiddenChats\.showsPast\(value\.summary\.id\)\n\s+withLocalDeletion\(value, this\.hiddenChats\.cutoff\(value\.summary\.id\)\)/)
})
test('the words are in the three tables (reports/marketing/2026-12-25-477-953-words.md §1)', () => {
  const words: Record<string, Record<string, string>> = {
    '새 멤버의 지난 대화': { en: 'Chat history for new members', ru: 'История чата для новых', ja: '新しいメンバーへのチャット履歴' },
    '숨김\u0004history': { en: 'Hidden', ru: 'Скрыта', ja: '非表示' }, '보임': { en: 'Visible', ru: 'Видна', ja: '表示' },
    '들어온 순간부터의 대화만 볼 수 있어요.': { en: 'They see only messages sent after they join.', ru: 'Видны только сообщения, отправленные после вступления.', ja: '参加した後のメッセージだけが表示されます。' },
    '처음 대화부터 모두 볼 수 있어요.': { en: 'They see every message from the beginning.', ru: 'Видны все сообщения с самого начала.', ja: '最初からすべてのメッセージが表示されます。' },
    '링크로 들어온 사람과 직접 추가한 사람 모두에게 적용돼요. 바꾼 뒤에 들어오는 사람부터 적용돼요.': { en: 'Applies to everyone who joins after this change, whether by link or added by a member.', ru: 'Действует для всех, кто вступит после изменения: и по ссылке, и если их добавит участник.', ja: '変更した後に参加する人に適用されます。リンクから参加した場合も、メンバーに追加された場合も同じです。' },
    '지금 멤버에게도 처음 메시지부터 보여요.': { en: 'Current members also see messages from the beginning.', ru: 'Нынешние участники тоже видят сообщения с самого начала.', ja: '現在のメンバーにも、最初のメッセージから表示されます。' },
    '들어온 뒤의 대화부터 볼 수 있어요': { en: 'You can see messages sent since you joined', ru: 'Вы видите сообщения, отправленные после вступления', ja: '参加した後に送信されたメッセージを見ることができます' },
    '방장만 바꿀 수 있어요.': { en: 'Only the group owner can change this.', ru: 'Изменить это может только владелец группы.', ja: '変更できるのはグループのオーナーだけです。' },
    '지금은 바꿀 수 없어요.': { en: "This can't be changed right now.", ru: 'Сейчас это нельзя изменить.', ja: '現在、変更できません。' },
    '바꾸지 못했어요. 연결을 확인해 주세요.': { en: "Couldn't change it. Check your connection.", ru: 'Не удалось изменить. Проверьте подключение.', ja: '変更できませんでした。接続を確認してください。' } }
  for (const lang of ['en', 'ru', 'ja']) {
    const table = JSON.parse(read(`src/shared/i18n/${lang}.json`)) as Record<string, string>
    for (const [key, value] of Object.entries(words)) assert.equal(table[key], value[lang], `${lang}: ${key}`)
  }
})
