import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import './b384-dom-stub'
import { runJournal, type Journal } from '../../src/renderer/src/app/channel-publish'
import { desktop } from '../../src/renderer/src/app/store'
import { ui } from '../../src/renderer/src/app/ui'
import { follow, settleNow, type Ending } from '../../src/renderer/src/app/unknown-outcome'

// #840: «결과를 확인하고 있습니다» was said of a story, a channel and a note's deletion whose answer never came, and nothing was checked. Now the server is read
// for it when the account is connected again, and the person hears what became of it.
const uid = 'me'
let revision = 0
const show = (connection: string, accounts = [uid], active = uid): void => desktop.replace({ revision: ++revision, activeAccountUid: active, connection, accountStates: accounts.map(account => ({ uid: account })),
  dialogs: [], openDialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [] } as never)
const turn = () => new Promise(resolve => setTimeout(resolve, 2))
const toast = () => ui().toasts.at(-1)?.text ?? ''

function asked(answers: (Ending | 'closed' | null | Error)[]) {
  const ends: Ending[] = [], waits: number[] = []; let looks = 0
  return { ends, waits, looks: () => looks, wait: async (ms: number) => { waits.push(ms) },
    request: { look: async () => { looks++; const next = answers.shift() ?? null; if (next instanceof Error) throw next; return next }, ended: async (ending: Ending) => { ends.push(ending) } } }
}

test('it waits for the connection, then reads and says that it did go', async () => {
  show('connecting'); const a = asked(['done'])
  const task = follow(uid, 'r1', a.request, a.wait); await turn()
  assert.equal(a.looks(), 0, 'offline: nothing is read')
  show('ready', [uid, 'other'], 'other'); await turn()
  assert.equal(a.looks(), 0, 'another account is shown')
  show('ready'); await task
  assert.deepEqual([a.ends, a.waits], [['done'], [3000]])
})

test('«not there» is believed the second time, since the request may still be on its way', async () => {
  show('ready'); const a = asked(['not', 'not'])
  await follow(uid, 'r2', a.request, a.wait)
  assert.deepEqual([a.looks(), a.ends, a.waits], [2, ['not'], [3000, 15000]])
  const late = asked(['not', 'done']); await follow(uid, 'r3', late.request, late.wait)
  assert.deepEqual(late.ends, ['done'], 'it came in meanwhile')
})

test('what cannot be told is asked a few times and then left; a closed record and an account gone end it', async () => {
  show('ready'); const a = asked([null, new Error('offline'), null, null, null, 'done'])
  await follow(uid, 'r4', a.request, a.wait)
  assert.deepEqual([a.looks(), a.ends], [5, []])
  const closed = asked(['closed', 'done']); await follow(uid, 'r5', closed.request, closed.wait); assert.deepEqual([closed.looks(), closed.ends], [1, []])
  show('ready', ['other'], 'other'); const gone = asked(['done']); await follow(uid, 'r6', gone.request, gone.wait); assert.equal(gone.looks(), 0)
  show('ready'); const twice = asked(['done', 'done'])
  await Promise.all([follow(uid, 'r7', twice.request, twice.wait), follow(uid, 'r7', twice.request, twice.wait)]); assert.equal(twice.looks(), 1, 'one follows it')
  const now = asked(['not', 'not']); assert.equal(await settleNow(now.request, now.wait), 'not'); assert.equal(now.looks(), 2)
})

// A record as main keeps it: the send never gets its answer, the check answers with what the server has.
function journal(server: () => string, late = false) {
  let pending: { id: string; state: 'prepared' | 'submitted' } | null = null, observation: { message: string; outcome: string; observedAt: number } | null = null, clock = 0
  const done: string[] = []
  const touch = (): void => show('ready')
  const pipeline: Journal = { current: () => ({ status: 'ready', busy: false, canSend: true, message: '', pending, canCheck: true, observation }), refresh: async () => {},
    prepare: async id => { pending = { id, state: 'prepared' }; touch() },
    action: async action => {
      done.push(action.action)
      if (action.action === 'send') pending = { id: action.id, state: 'submitted' }
      if (action.action === 'check') { const seen = { message: '…', outcome: server(), observedAt: ++clock }; if (late) { void turn().then(() => { observation = seen; touch() }); return } observation = seen }
      if (action.action === 'dismiss') { pending = null; observation = null }
      touch()
    } }
  return { pipeline, done, submitted: (id: string) => { pending = { id, state: 'submitted' } }, pending: () => pending }
}
const words = { waiting: 'w', denied: 'd', rejected: 'r', unknown: { accountUid: uid, meaning: (outcome: string): Ending | null => outcome === 'absent' ? 'not' : outcome === 'matching' ? 'done' : null, done: '만들었습니다', not: '못 만들었습니다' } }

test('a refusal with words of its own says them (a full discussion), one without says the window\'s', async () => {
  const refused = (message: string): Journal => {
    let pending: { id: string; state: 'prepared' | 'rejected' } | null = null, said = ''
    return { current: () => ({ status: 'ready', busy: false, canSend: true, message: said, pending }), refresh: async () => {}, prepare: async id => { pending = { id, state: 'prepared' }; show('ready') },
      action: async action => { if (action.action === 'send') { pending = { id: action.id, state: 'rejected' }; said = message } else { pending = null; said = '' } show('ready') } }
  }
  show('ready')
  await assert.rejects(runJournal(refused('이 토론방은 인원이 다 찼어요. 채널 글은 계속 받아볼 수 있어요.'), words, 'f1'), { message: '이 토론방은 인원이 다 찼어요. 채널 글은 계속 받아볼 수 있어요.' })
  await assert.rejects(runJournal(refused(''), words, 'f2'), { message: 'r' })
})

test('one still unknown when the same is tried again: it did go — that is said, and nothing new is sent', async () => {
  show('ready'); const record = journal(() => 'matching'); record.submitted('old')
  await assert.rejects(runJournal(record.pipeline, words, 'new'), { name: 'SilentError' })
  assert.deepEqual(record.done, ['check', 'dismiss']); assert.equal(toast(), '만들었습니다'); assert.equal(record.pending(), null)
})

test('…it did not go: its record is closed and the new one goes', async t => {
  show('ready'); const record = journal(() => 'absent'); record.submitted('old')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const task = runJournal(record.pipeline, { ...words }, 'new')
  let over = false; void task.then(() => { over = true }, () => { over = true })
  for (let i = 0; i < 60 && !over; i++) { for (let j = 0; j < 20; j++) await Promise.resolve(); t.mock.timers.tick(1000) }
  assert.equal(await task, 'unconfirmed', 'this one\'s answer never comes either')
  assert.deepEqual(record.done.slice(0, 4), ['check', 'check', 'dismiss', 'send'])
  const said = new Set<string>()
  for (let i = 0; i < 30; i++) { t.mock.timers.tick(1000); for (let j = 0; j < 20; j++) await Promise.resolve(); said.add(toast()) }
  assert.deepEqual(record.done.slice(4), ['check', 'check', 'dismiss'], 'looked for by itself, and closed')
  assert.ok(said.has('못 만들었습니다'))
  t.mock.timers.reset()
})

test('…it did go, but what is pressed now is about another one: that one goes', async () => {
  show('ready'); const record = journal(() => 'matching'); record.submitted('old'); let compared: unknown
  const before = ui().toasts.length, task = runJournal(record.pipeline, { ...words, unknown: { ...words.unknown, accountUid: 'not here', same: old => { compared = old.id; return false } } }, 'new')
  await turn(); assert.deepEqual(record.done.slice(0, 3), ['check', 'dismiss', 'send']); assert.equal(compared, 'old'); assert.equal(ui().toasts.length, before, 'the older one says nothing in its place')
  assert.equal(await task, 'unconfirmed')
  const again = journal(() => 'matching'); again.submitted('old')
  await assert.rejects(runJournal(again.pipeline, { ...words, unknown: { ...words.unknown, same: () => true } }, 'new'), { name: 'SilentError' }); assert.deepEqual(again.done, ['check', 'dismiss'])
})

test('the second look is not the first one read again: the answer may come ahead of what it saw', async () => {
  show('ready'); let looks = 0; const record = journal(() => ++looks === 1 ? 'absent' : 'matching', true); record.submitted('old')
  await assert.rejects(runJournal(record.pipeline, words, 'new'), { name: 'SilentError' })
  assert.deepEqual(record.done, ['check', 'check', 'dismiss'], 'it came in between: nothing new is sent'); assert.equal(toast(), '만들었습니다')
})

test('…it cannot be told: the person is asked about it, as before', async () => {
  show('ready'); const record = journal(() => 'unavailable'); record.submitted('older')
  await assert.rejects(runJournal(record.pipeline, words, 'new'), { name: 'SilentError' })
  assert.match(toast(), /됐는지 아직 확인하지 못했어요/); assert.deepEqual(record.done, ['check'])
})

test('the places that say so are followed, and none promises a check that nobody makes', () => {
  const read = (path: string) => readFileSync(`src/renderer/src/${path}`, 'utf8')
  for (const file of ['boxes/channel-create-box.tsx', 'notes/note-actions.tsx', 'notes/note-editor.tsx', 'stories/own-story-viewer.tsx', 'channels/channel-info-panel.tsx', 'channels/channel-members-box.tsx']) {
    assert.equal(read(file).match(/unknown: \{ accountUid, /g)?.length, read(file).match(/await runJournal\(/g)?.length, file)
    // A new channel's box stays open with its name; everywhere else the next one pressed may be about another note, story or person.
    if (file !== 'boxes/channel-create-box.tsx') assert.equal(read(file).match(/unknown: \{ accountUid, same: old => old\./g)?.length, read(file).match(/await runJournal\(/g)?.length, file)
  }
  const story = read('stories/story-composer.tsx')
  assert.equal(story.match(/return 'unconfirmed'/g)?.length, 4)
  assert.equal(story.match(/void follow\(accountUid, id, unknown(Photo|Video)Story\(accountUid, id\)\); return 'unconfirmed'/g)?.length, 4)
  assert.match(story, /스토리가 올라갔는지 확인하지 못했어요\. 내 스토리에서 확인해 주세요\./)
})

test('a story\'s hiding, privacy and caption are followed as its deletion is, each by what its own check can see', () => {
  const viewer = readFileSync('src/renderer/src/stories/own-story-viewer.tsx', 'utf8')
  assert.equal(viewer.match(/await runJournal\(/g)?.length, 4)
  const meanings = [...viewer.matchAll(/unknown: \{ accountUid, same: .*?, meaning: outcome => ([^\n]+),\n/g)].map(match => new Function('outcome', `return ${match[1]}`) as (outcome: string) => Ending | null)
  assert.equal(meanings.length, 4, 'every record of a story')
  const [hidden, removal, privacy, caption] = meanings as [typeof meanings[0], typeof meanings[0], typeof meanings[0], typeof meanings[0]]
  for (const change of [hidden!, caption!]) assert.deepEqual(['matching', 'original', 'absent', 'expired', 'different', 'unavailable'].map(change), ['done', 'not', 'not', 'not', null, null])
  assert.deepEqual(['destination-only', 'source-only', 'neither', 'both', 'unavailable'].map(privacy!), ['done', 'not', 'not', null, null])
  assert.deepEqual(['absent', 'expired', 'original', 'different', 'unavailable'].map(removal!), ['done', 'done', 'not', 'not', null])
})
