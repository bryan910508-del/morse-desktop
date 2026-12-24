import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import type { FieldDraft } from '../../src/shared/field-drafts'

// #713: what was typed in a channel's 1:1 inquiry room was held by the field alone. #714: so were the changed words of a
// message being edited. Another chat, the lock and a quit took both.
import { askLeftEdit, leftEditStep, type LeftEdit } from '../../src/renderer/src/history/left-edit'
const read = (path: string): string => readFileSync(`src/${path}`, 'utf8')
const table = () => import('../../src/main/storage/field-draft-table')
const keeperOf = async () => (await import('../../src/renderer/src/app/field-draft')).FieldDraftKeeper
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

test('one draft per field and room, and a chat that is no longer the account\'s takes its edit with it', async () => {
  const { executeFieldDraft, fieldDraftTable, pruneEditDrafts } = await table()
  const db = new Database(':memory:'); db.exec(fieldDraftTable)
  const save = (field: 'edit' | 'inquiry', room: string, draft: FieldDraft | null) => executeFieldDraft(db, { kind: 'field-draft-save', field, room, draft })
  const get = (field: 'edit' | 'inquiry', room: string) => executeFieldDraft(db, { kind: 'field-draft-read', field, room })
  assert.equal(get('edit', 'c1'), null)
  save('edit', 'c1', { messageId: 'm1', text: '고친 글' }); save('edit', 'c1', { messageId: 'm2', text: '다른 글' })
  save('edit', 'c2', { messageId: 'm3', text: '나간 방' }); save('inquiry', 'c1', { messageId: '', text: '문의 글' })
  assert.deepEqual(get('edit', 'c1'), { messageId: 'm2', text: '다른 글' })
  pruneEditDrafts(db, new Set(['c1']))
  assert.equal(get('edit', 'c2'), null); assert.deepEqual(get('inquiry', 'c1'), { messageId: '', text: '문의 글' })
  save('edit', 'c1', null); assert.equal(get('edit', 'c1'), null)
  assert.throws(() => save('edit', '../x', { messageId: 'm', text: 'x' }))
  const worker = read('main/storage/delivery-worker.ts')
  assert.equal(worker.match(/DELETE FROM field_drafts;/g)?.length, 2, 'gone with the account')
  assert.match(worker, /\$\{fieldDraftTable\};/)
  assert.match(worker, /pruneEditDrafts\(db, allowed\)/)
})
test('the words are written a moment after the last key, at once when the field goes, and before a quit', async () => {
  const Keeper = await keeperOf(), { flushDrafts } = await import('../../src/renderer/src/app/drafts')
  const saved: (string | null)[] = [], keeper = new Keeper(async draft => { saved.push(draft?.text ?? null) }, 20)
  const release = keeper.hold()
  keeper.change({ messageId: 'm', text: 'a' }); keeper.change({ messageId: 'm', text: 'ab' })
  assert.deepEqual(saved, []); await wait(40); assert.deepEqual(saved, ['ab'])
  keeper.change({ messageId: 'm', text: 'abc' }); await flushDrafts(); assert.deepEqual(saved, ['ab', 'abc'])
  keeper.change({ messageId: 'm', text: 'abc' }); await flushDrafts(); assert.equal(saved.length, 2, 'the same words are not written again')
  keeper.change(null); release(); await wait(0); assert.deepEqual(saved, ['ab', 'abc', null])
})
test('words that could not be written stop the quit and go again', async () => {
  const Keeper = await keeperOf(), { flushDrafts } = await import('../../src/renderer/src/app/drafts')
  let broken = true
  const saved: string[] = [], keeper = new Keeper(async draft => { if (broken) throw new Error('disk'); saved.push(draft!.text) }, 5000)
  const release = keeper.hold()
  keeper.change({ messageId: '', text: 'x' })
  await assert.rejects(flushDrafts())
  broken = false; await flushDrafts(); assert.deepEqual(saved, ['x']); release()
})
test('an edit comes back with its message as it is now; one whose message is gone does not', async () => {
  const { AccountSession } = await import('../../src/main/accounts/session')
  const saves: unknown[] = []
  let draft: FieldDraft | null = { messageId: 'm1', text: '고친 글' }, answer: () => Promise<unknown> = async () => null
  const session = Object.assign(Object.create(AccountSession.prototype), {
    closed: false, locked: false, credentials: { signal: new AbortController().signal }, hiddenMessages: { has: () => false }, index: new Map([['c1', { summary: { id: 'c1' } }]]),
    reader: { getDocument: () => answer() }, delivery: { fieldDraftState: async (command: { kind: string; draft?: FieldDraft | null }) => { if (command.kind === 'field-draft-read') return draft; saves.push(command); draft = command.draft ?? null; return null } }
  }) as InstanceType<typeof AccountSession>
  answer = async () => { throw new Error('no line') }
  assert.deepEqual(await session.editDraft('c1'), { messageId: 'm1', text: '고친 글', message: null }, 'without a line the words wait')
  assert.deepEqual(saves, [])
  answer = async () => null
  assert.equal(await session.editDraft('c1'), null)
  assert.deepEqual(saves, [{ kind: 'field-draft-save', field: 'edit', room: 'c1', draft: null }])
  assert.equal(await session.editDraft('c1'), null)
})
test('the chat field writes an edit down while its words differ, and lets it go when the edit ends', () => {
  const compose = read('renderer/src/history/compose.tsx'), widget = read('renderer/src/history/history-widget.tsx')
  assert.match(compose, /if \(editing\) \{ setEditText\(next\); keepEdit\(editing, next\); return \}/)
  assert.match(compose, /if \(!editing\) \{ if \(shownEdit\.current\) editKeeper\.change\(null\); shownEdit\.current = null; return \}/)
  assert.match(compose, /useEffect\(\(\) => editKeeper\.hold\(\), \[editKeeper\]\)/)
  assert.match(widget, /void askLeftEdit\(\(\) => window\.morse\.fieldDraft\(accountUid, 'edit', chatId\), \(\) => window\.morse\.editDraft\(accountUid, chatId\), leftEdit, \(\) => reopenEditNow\.current\(\)\)/)
  assert.match(compose, /function write\(next: string\): void \{\n[^\n]+\n    onTyped\?\.\(\)/); assert.match(compose, /onHold=\{next => \{ onTyped\?\.\(\)/); assert.match(widget, /onTyped=\{\(\) => \{ typedHere\.current = true \}\}/)
})
test('the inquiry room writes every change of its field down and reads it back', () => {
  const panel = read('renderer/src/channels/channel-inquiry-panel.tsx'), room = panel.slice(panel.indexOf('function InquiryThread('), panel.indexOf('export function InquiryPeerPanel'))
  assert.match(room, /window\.morse\.saveFieldDraft\(accountUid, 'inquiry', inquiryId, draft\)/)
  assert.match(room, /if \(live && draft && !keeper\.touched\)/)
  assert.equal(room.match(/setText\(/g)?.length, 2, 'the field changes only through what is written down, and by what was read back')
  assert.match(room, /const release = keeper\.hold\(\)/)
})

test('#714 the edit left opens at once on the message on screen, and never over a new message being typed', async () => {
  const text = (words: string) => ({ id: 'm1', text: words }) as never, left: { current: LeftEdit | null } = { current: null }, order: string[] = []
  const now = { editing: false, typed: false, onScreen: undefined as never, canChange: () => true, ownText: () => true }
  const kept = async () => { order.push('device'); return { messageId: 'm1', text: '고친 글' } }
  const look = (state: Partial<typeof now>) => (): void => { if (!left.current) return; const next = leftEditStep(left.current, { ...now, ...state }); order.push(next.step); if (next.step !== 'wait') left.current = null }
  await askLeftEdit(kept, async () => { order.push('server'); return null }, left, look({ onScreen: text('처음 글') })); assert.deepEqual(order.splice(0), ['device', 'open'], 'nothing is asked of the server')
  // Not on screen, a slow line, and typing meanwhile.
  let answer: (value: LeftEdit | null) => void = () => {}, typed = false
  const asked = askLeftEdit(kept, () => new Promise(resolve => { answer = resolve }), left, () => look({ typed })())
  await new Promise(resolve => setImmediate(resolve)); typed = true; answer({ messageId: 'm1', text: '고친 글', message: text('처음 글') }); await asked
  assert.deepEqual(order.splice(0), ['device', 'wait', 'leave']); assert.equal(left.current, null, 'nor when the message is scrolled to later')
  // The same words by now, set from another device; and a message that is not one's own text any more.
  assert.deepEqual(leftEditStep({ messageId: 'm1', text: '고친 글 ', message: text('고친 글') }, now), { step: 'drop' })
  assert.deepEqual(leftEditStep({ messageId: 'm1', text: '고친 글', message: text('처음 글') }, { ...now, ownText: () => false }), { step: 'drop' })
  assert.deepEqual(leftEditStep({ messageId: 'm1', text: '고친 글', message: null }, now), { step: 'wait' }); assert.deepEqual(leftEditStep({ messageId: 'm1', text: '고친 글', message: text('처음 글') }, { ...now, editing: true }), { step: 'leave' })
})
