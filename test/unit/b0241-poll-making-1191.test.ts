import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import './electron-stub'
import { mounted, settle } from './mounted'
import { emptyPollDraft, grownOptions, pollDraftWire, pollOfWire, sentPoll, writtenPoll, type PollDraft, type PollOptionRow } from '../../src/shared/poll-draft'
import { executePollSend } from '../../src/main/storage/poll-send-table'
import { pendingText } from '../../src/main/messaging/outbox'
import { localChatMessage } from '../../src/renderer/src/history/local-media'
import type { PollSendWire } from '../../src/shared/model'

// #1191 (contracts/1191-polls-on.md) and #1192 9 · 11 · 13 · 15.
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
page.morse = new Proxy({ language: 'ko', onEvent: () => () => {} }, { get: (all, name) => name in all ? all[name as keyof typeof all] : () => new Promise(() => {}) })
const poll: PollDraft = { ...emptyPollDraft, question: '언제가 좋아요?', options: ['수', '목'] }

test('a new poll does not name who votes, takes several answers and a changed vote; a quiz takes one, never changed', () => {
  assert.deepEqual(emptyPollDraft, { question: '', options: ['', ''], anonymous: true, multipleAnswers: true, quiz: false, correctOption: null, canRevote: true, shuffleOptions: false })
  const rows: PollOptionRow[] = [{ id: 'a', text: ' 하나 ' }, { id: 'b', text: '' }, { id: 'c', text: '둘' }, { id: 'd', text: '' }]
  assert.deepEqual(writtenPoll(' 질문 ', rows, 'c', { ...emptyPollDraft, quiz: true }), { question: '질문', options: ['하나', '둘'], anonymous: true, multipleAnswers: false, quiz: true, correctOption: 1, canRevote: false, shuffleOptions: false })
  assert.equal(writtenPoll('질문', rows, 'b', { ...emptyPollDraft, quiz: true }).correctOption, null, 'an answer with no words is none')
})

test('the answers grow as the last one is filled, up to ten, and never fall under two', () => {
  const texts = (rows: readonly PollOptionRow[]): string[] => rows.map(row => row.text), of = (...all: string[]): PollOptionRow[] => all.map((text, at) => ({ id: `r${at}`, text }))
  assert.deepEqual(texts(grownOptions([])), ['', '']); assert.deepEqual(texts(grownOptions(of('가', '나'))), ['가', '나', '']); assert.deepEqual(texts(grownOptions(of('가', '', '', ''))), ['가', ''])
  assert.equal(grownOptions(of(...'가나다라마바사아자차')).length, 10)
})

test('main takes only a poll that may be sent: a question of 200 at most, two to ten different answers, a quiz with its answer', () => {
  assert.deepEqual(sentPoll(poll), poll); assert.equal(sentPoll({ ...poll, anonymous: undefined }).anonymous, true, 'not said: nobody is named')
  for (const wrong of [null, {}, { ...poll, question: ' ' }, { ...poll, question: '가'.repeat(201) }, { ...poll, options: ['수'] }, { ...poll, options: ['수', '수 '] }, { ...poll, options: ['수', '가'.repeat(101)] }, { ...poll, quiz: true, multipleAnswers: false }]) assert.throws(() => sentPoll(wrong), JSON.stringify(wrong))
  assert.equal(sentPoll({ ...poll, question: '가'.repeat(200) }).question.length, 200)
})

const store = (): Database.Database => {
  const db = new Database(':memory:')
  db.exec(`CREATE TABLE intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', upload TEXT, source BLOB, source_digest TEXT, upload_request_digest TEXT, forward_operation_id TEXT);
    CREATE TABLE local_drafts (chat_id TEXT PRIMARY KEY, text TEXT NOT NULL); CREATE TABLE reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1);`)
  db.prepare('INSERT INTO local_drafts(chat_id,text) VALUES(?,?)').run('g1', '쓰던 글'); db.prepare('INSERT INTO reply_drafts(chat_id,selection_id,message_id) VALUES(?,?,?)').run('g1', 's1', 'm9')
  return db
}
const wire: PollSendWire = { id: 'p1', chatId: 'g1', senderId: 'me', type: 'poll', text: '', isSilent: false, isEncrypted: false, protocolVersion: 3, ...pollDraftWire(poll), replyToId: 'm9' }

test('the queue keeps a poll once, with the reply it was made with, and leaves what is being written alone', () => {
  const db = store(), reply = { selectionId: 's1', messageId: 'm9' } as never
  executePollSend(db, 'me', { kind: 'enqueue-poll', wire, reply }); executePollSend(db, 'me', { kind: 'enqueue-poll', wire, reply })
  const rows = db.prepare('SELECT id,chat_id,state,wire FROM intents').all() as { wire: string }[]
  assert.equal(rows.length, 1); assert.deepEqual(JSON.parse(rows[0]!.wire), wire)
  assert.equal((db.prepare('SELECT text FROM local_drafts').get() as { text: string }).text, '쓰던 글'); assert.equal(db.prepare('SELECT 1 FROM reply_drafts').get(), undefined, 'the reply is used up')
  assert.throws(() => executePollSend(db, 'me', { kind: 'enqueue-poll', wire: { ...wire, pollQuestion: '다른 질문' }, reply }), 'another poll under the same id')
  const { replyToId: _reply, ...plain } = wire
  for (const wrong of [{ senderId: 'other' }, { text: '글' }, { isEncrypted: true }, { pollOptions: ['하나'] }, { pollCorrectOption: 0 }, { pollVoteCounts: [5, 0] }, { pollQuestion: ' 질문 ' }])
    assert.throws(() => executePollSend(db, 'me', { kind: 'enqueue-poll', wire: { ...plain, id: 'p2', ...wrong } as never, reply: null }), /Invalid poll|not ready/, JSON.stringify(wrong))
})

test('a poll on its way is its card already, with nothing to press, and its question in the list', () => {
  assert.equal(pendingText({ wire, text: '' } as never), poll.question)
  const message = localChatMessage({ id: 'p1', chatId: 'g1', sequence: 1, text: poll.question, createdAt: 1000, state: 'queued', reason: '', busy: false, retryable: false, poll: pollOfWire(wire) }, 'me')
  assert.equal(message.kind, 'poll'); assert.equal(message.text, ''); assert.deepEqual(message.poll, { question: poll.question, options: ['수', '목'], anonymous: true, multipleAnswers: true, quiz: false, correctOption: null, canRevote: true, shuffleOptions: false, voteCounts: [0, 0], totalVoters: 0, closed: false, mine: null })
})

test('the outbox takes a poll in a group, a discussion room and the saved messages alone', async () => {
  const { OutboxPump } = await import('../../src/main/messaging/outbox')
  const asked: { wire: PollSendWire }[] = [], rooms = new Map<string, unknown>([['g1', { id: 'g1', kind: 'group' }], ['d1', { id: 'd1', kind: 'direct' }], ['s1', { id: 's1', kind: 'secret' }], ['memo_me', { id: 'memo_me', kind: 'direct' }], ['r1', { id: 'r1', kind: 'group', discussion: true }]])
  const pump = Object.assign(Object.create(OutboxPump.prototype), { opening: Promise.resolve(), uid: 'me', context: () => ({ dialogs: rooms }), eligible: () => true, store: async (command: { wire: PollSendWire }) => { asked.push(command) }, publish: async () => {}, kick: () => {} })
  for (const room of ['g1', 'memo_me', 'r1']) await pump.enqueuePoll(room, poll, 'p1', null, () => {})
  assert.deepEqual(asked.map(each => each.wire.chatId), ['g1', 'memo_me', 'r1']); assert.equal(asked[0]!.wire.pollIsAnonymous, true); assert.equal('replyToId' in asked[0]!.wire, false)
  for (const room of ['d1', 's1', 'none']) await assert.rejects(pump.enqueuePoll(room, poll, 'p2', null, () => {}), /지금 메시지를 보낼 수 없어요/)
  await assert.rejects(pump.enqueuePoll('g1', poll, 'p3', null, () => { throw new Error('gone') }), /gone/); assert.equal(asked.length, 3)
})

type Field = { label?: string; placeholder?: string; value: string; onChange(value: unknown): void }
const opened = async (always: boolean, send: (poll: PollDraft) => Promise<unknown>, unsent?: unknown) => {
  const [{ showPollBox }, { controller }] = await Promise.all([import('../../src/renderer/src/history/poll-box'), import('../../src/renderer/src/app/ui')])
  let box: unknown, closed = 0; const show = controller.showLayer; controller.showLayer = render => { box = render(() => { closed++ }); return 'x' }
  try { showPollBox(always, send, unsent as never) } finally { controller.showLayer = show }
  const view = mounted(box)
  const fields = (): Field[] => view.all.filter(each => 'onChange' in each.props && typeof each.props.value === 'string').map(each => each.props as unknown as Field)
  const write = (at: number, words: string): void => { const field = fields()[at]!; try { field.onChange(words) } catch { field.onChange({ target: { value: words } }) } }
  const toggle = (label: string) => view.all.find(each => each.props.label === label && 'checked' in each.props)?.props as { checked: boolean; disabled?: boolean; onChange(on: boolean): void } | undefined
  return { view, write, toggle, get closed() { return closed } }
}

test('the window says what is missing, sends what is written and goes only once it is in the queue', async () => {
  const sent: PollDraft[] = []; let fail = true
  const box = await opened(false, async value => { sent.push(value); if (fail) throw new Error('보내는 중인 것이 너무 많아요. 끝난 뒤 다시 시도해 주세요.') })
  assert.equal(box.toggle('투표한 사람 공개')!.checked, false, 'starts without names'); assert.equal(box.toggle('여러 개 선택 허용')!.checked, true); assert.equal(box.toggle('다시 투표 허용')!.checked, true)
  box.view.press('보내기'); await settle(); assert.match(box.view.text, /질문을 입력하세요/)
  box.write(0, '언제가 좋아요?'); box.view.press('보내기'); await settle(); assert.match(box.view.text, /선택지를 두 개 이상 입력하세요/)
  box.write(1, '수'); box.write(2, '수'); box.view.press('보내기'); await settle(); assert.match(box.view.text, /같은 선택지가 두 번 있어요/)
  box.write(2, '목'); box.toggle('정답 정하기')!.onChange(true); box.view.press('보내기'); await settle(); assert.match(box.view.text, /정답을 고르세요/); assert.equal(sent.length, 0)
  for (const label of ['여러 개 선택 허용', '다시 투표 허용']) { assert.equal(box.toggle(label)!.checked, false, label); assert.equal(box.toggle(label)!.disabled, true, label) }
  box.toggle('정답 정하기')!.onChange(false); box.view.press('보내기'); await settle()
  assert.deepEqual(sent, [poll]); assert.equal(box.closed, 0, 'it could not go: the poll stays written'); assert.match(box.view.text, /너무 많아요/)
  fail = false; box.view.press('보내기'); await settle(); assert.equal(sent.length, 2); assert.equal(box.closed, 1); box.view.end()
})

test('where only the channel writes there is no choice of names, and the answers start shuffled', async () => {
  const sent: PollDraft[] = [], box = await opened(true, async value => { sent.push(value) })
  assert.equal(box.toggle('투표한 사람 공개'), undefined); assert.equal(box.toggle('선택지 섞기')!.checked, true)
  box.write(0, poll.question); box.write(1, '수'); box.write(2, '목'); box.view.press('보내기'); await settle(); assert.deepEqual(sent, [{ ...poll, shuffleOptions: true }]); box.view.end()
})

test('the same poll pressed again is the same message; one changed since, or with another reply, is another', async () => {
  const { pollSender } = await import('../../src/renderer/src/history/poll-box')
  const ids: string[] = [], replies: unknown[] = [], before = page.morse; page.morse = { sendPoll: async (_uid: string, _chat: string, _poll: PollDraft, id: string, reply: unknown) => { ids.push(id); replies.push(reply) } }
  let reply: unknown = null; const send = pollSender('me', 'g1', () => reply as never)
  try { await send(poll); await send({ ...poll }); await send({ ...poll, question: '다른 질문' }); reply = { selectionId: 's1', messageId: 'm9' }; await send({ ...poll, question: '다른 질문' }) } finally { page.morse = before }
  assert.equal(ids[0], ids[1]); assert.equal(new Set(ids).size, 3); assert.deepEqual(replies[3], reply)
})

test('a poll being written is its room\'s until it is sent or thrown away: closed by a lock, another room or another account it is there again', async () => {
  const { forgetUnsentBoxes, unsentBox } = await import('../../src/renderer/src/app/unsent-boxes')
  const room = (uid = 'me', chat = 'g1') => unsentBox(uid, 'poll', chat), sent: PollDraft[] = [], values = (box: Awaited<ReturnType<typeof opened>>): unknown[] => box.view.all.filter(each => 'onChange' in each.props && typeof each.props.value === 'string').map(each => each.props.value)
  let box = await opened(false, async value => { sent.push(value) }, room()); assert.equal(room().value, null)
  box.write(0, poll.question); box.write(1, '수'); box.write(2, '목'); box.toggle('선택지 섞기')!.onChange(true); await settle(); box.view.end()
  for (const other of [room('me', 'g2'), room('you'), unsentBox('me', 'event', 'g1')]) assert.equal(other.value, null)
  box = await opened(false, async value => { sent.push(value) }, room()); assert.deepEqual(values(box), [poll.question, '수', '목', '']); assert.equal(box.toggle('선택지 섞기')!.checked, true)
  box.view.press('보내기'); await settle(); assert.deepEqual(sent, [{ ...poll, shuffleOptions: true }]); assert.equal(room().value, null); box.view.end()
  box = await opened(false, async () => {}, room()); assert.deepEqual(values(box), ['', '', '']); box.write(0, '다른 질문'); await settle(); assert.ok(room().value); box.view.press('취소'); assert.equal(room().value, null); box.view.end()
  room().keep({}); room('you').keep({}); forgetUnsentBoxes('me'); assert.equal(room().value, null); assert.ok(room('you').value); forgetUnsentBoxes('you')
  assert.match(readFileSync('src/renderer/src/app/account-window-values.ts', 'utf8'), /forgetUnsentBoxes\(accountUid\)/)
})
test('a poll goes to its own room whichever is on screen; only the open room\'s answer is checked whole', async () => {
  const { AccountSession } = await import('../../src/main/accounts/session')
  const checked: string[] = [], queued: string[] = []
  const session = Object.assign(Object.create(AccountSession.prototype), { closed: false, locked: false, selected: { dialog: { summary: { id: 'g2' } } }, draftReply: { validate: (chat: string) => { checked.push(chat) }, refresh: async () => {} },
    delivery: { enqueuePoll: async (chat: string, _poll: PollDraft, _id: string, _reply: unknown, validate: () => void) => { validate(); queued.push(chat) } } })
  const reply = { selectionId: 's1', messageId: 'm1' }
  await session.sendPoll('g1', poll, 'p1'); await session.sendPoll('g1', poll, 'p2', reply); assert.deepEqual([queued, checked], [['g1', 'g1'], []]); await session.sendPoll('g2', poll, 'p3', reply); assert.deepEqual(checked, ['g2'])
  session.locked = true; await assert.rejects(session.sendPoll('g1', poll, 'p4'))
})

test('who chose what: a part for each answer with votes, the newest first, ten and the rest on asking; oneself and a deleted account do not open', async () => {
  const [{ showPollResults }, { controller }, { desktop }] = await Promise.all([import('../../src/renderer/src/history/poll-results-box'), import('../../src/renderer/src/app/ui'), import('../../src/renderer/src/app/store')])
  const voters = Array.from({ length: 12 }, (_, at) => ({ uid: at === 0 ? 'me' : `u${at}`, name: `사람${at}.`, options: at === 1 ? [0, 1] : [1], at: Date.now() - at * 1000 })), opened: string[] = []
  page.morse = { language: 'ko', pollVoters: async () => ({ voteCounts: [1, 12, 0], totalVoters: 12, voters }) }
  Object.assign(desktop, { current: { revision: 1, accounts: [], accountStates: [], platform: 'macOS', dialogs: [{ id: 'g1', kind: 'group', participantUids: ['me', 'u1'], withdrawnUids: ['u2'] }] } })
  let box: unknown; const show = controller.showLayer, person = controller.openPersonInfo; controller.showLayer = render => { box = render(() => {}); return 'x' }; controller.openPersonInfo = ((uid: string) => { opened.push(uid) }) as never
  try {
    showPollResults('me', { id: 'p1', chatId: 'g1', senderId: 'u1' } as never, { ...pollOfWire(wire), options: ['수', '목', '금'], anonymous: false, voteCounts: [1, 11, 0], totalVoters: 11 })
    const view = mounted(box); await settle()
    const parts = (): string[] => view.all.filter(each => each.type === 'section').map(each => String(each.props['aria-label']))
    assert.deepEqual(parts(), ['수', '목'], 'an answer nobody chose has no part'); assert.match(view.text, /8%1명 투표/, 'by the numbers just read'); assert.match(view.text, /100%12명 투표/)
    const people = () => view.all.filter(each => String(each.props.className) === 'peer-row')
    assert.equal(people().length, 11); view.press('더 보기 (2)'); assert.equal(people().length, 13); assert.doesNotMatch(view.text, /더 보기/)
    assert.deepEqual([...new Set(people().filter(each => each.type !== 'button').map(each => (each.props.children as unknown as { props: { children: { props: { uid: string } }[] } }).props.children[0]!.props.uid))], ['me', 'u2'])
    view.press('사람5.'); assert.deepEqual(opened, ['u5']); view.end()
  } finally { controller.showLayer = show; controller.openPersonInfo = person }
})

test('where it stands: «투표» in the + menu while poll_making is on, and «결과 보기» on a card that names its voters', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8'), card = readFileSync('src/renderer/src/history/attachment-cards.tsx', 'utf8')
  assert.match(compose, /!pending && canAttach && pollRoom && pollMaking && \{ label: tr\('투표'\)/); assert.match(compose, /pollMakingOn\(accountUid\)\.then\(on => \{ if \(alive\) setPollMaking\(on === true\) \}/)
  assert.match(card, /const named = showResults && !poll\.anonymous && poll\.totalVoters > 0\n/); assert.match(card, /\{named && <button/); assert.match(card, /\{!named && <small className="poll-card-total">/)
})
