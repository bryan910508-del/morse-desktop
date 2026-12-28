import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import Database from 'better-sqlite3-multiple-ciphers'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { showTextEditBox, type TextEditResult } from '../../src/renderer/src/boxes/text-edit-box'
import { executeCommentDraft } from '../../src/main/storage/channel-comment-drafts'
import { executeFieldDraft, fieldDraftTable } from '../../src/main/storage/field-draft-table'
import type { CommentDraftRecord } from '../../src/shared/channel-comment-drafts'
import type { FieldDraft, FieldDraftKind } from '../../src/shared/field-drafts'
import { mounted, settle } from './mounted'

// #1145 (review, 12-28): words written and not sent went without a word where a box was left — a click beside it, Esc, the lock; #1146: «쓰다 만 글 모두
// 지우기» left the comments' words, and so did a channel that was left. The table: reports/desktop/2026-12-28-lost-words.md.
const read = (path: string): string => readFileSync(`src/${path}`, 'utf8')
const layers = () => ui().layers
const outside = (): boolean => { const top = layers()[layers().length - 1]!, keep = top.keepOnOutsideClick; return typeof keep === 'function' ? keep() : Boolean(keep) }
const draw = (index = 0) => { const layer = layers()[index]!; const close = (): void => controller.closeLayer(layer.id); return mounted(index ? createElement(() => layer.render(close) as never) : layer.render(close)) }
type Screen = ReturnType<typeof mounted>
const type = async (screen: Screen, value: string): Promise<void> => { (screen.all.find(each => typeof each.props.onChange === 'function' && 'maxLength' in each.props)!.props.onChange as (value: unknown) => void)(value); await settle() }
const press = async (screen: Screen, label: string): Promise<void> => { (screen.all.find(each => each.type === 'button' && [each.props.children].flat(3).includes(label))!.props.onClick as () => void)(); await settle() }
const saved: Promise<TextEditResult> = Promise.resolve({ outcome: 'saved', message: '' })
const options = { title: '소개', label: '소개', initial: '처음', maxLength: 500, multiline: true }

test('a box with changed words stays at a click beside it, and Esc asks before they go', async () => {
  showTextEditBox({ ...options, save: () => saved })
  const screen = draw(); await settle()
  assert.equal(outside(), false, 'nothing written: it closes as before')
  await type(screen, '처음부터 다시 쓴 글')
  assert.equal(outside(), true)
  controller.closeTopLayer(); await settle()
  assert.equal(layers().length, 2, 'the question is over the box'); const question = draw(1); assert.match(question.text, /변경 사항을 버릴까요/)
  await press(question, '취소'); assert.equal(layers().length, 1); question.end()
  controller.closeTopLayer(); await settle(); const again = draw(1); await press(again, '버리기'); await settle(); again.end()
  assert.equal(layers().length, 0); screen.end()
  showTextEditBox({ ...options, save: () => saved }); const untouched = draw(); await settle(); controller.closeTopLayer(); await settle()
  assert.equal(layers().length, 0, 'nothing written: no question'); untouched.end()
})

test('a box whose save is on its way is not closed, and what is refused comes back to it', async () => {
  let answer: (value: TextEditResult) => void = () => {}
  showTextEditBox({ ...options, save: () => new Promise(resolve => { answer = resolve }) })
  const screen = draw(); await settle(); await type(screen, '고친 글'); await press(screen, '저장')
  assert.equal(outside(), true); controller.closeTopLayer(); await settle(); assert.equal(layers().length, 1)
  answer({ outcome: 'rejected', message: '거절됨' }); await settle()
  assert.match(screen.text, /거절됨/); assert.equal(layers().length, 1)
  await press(screen, '취소'); assert.equal(layers().length, 0, '«취소» is the answer already'); screen.end()
})

test('an edit\'s words are on this device through the lock, come back to the same post alone, and go when the edit ends', async () => {
  const { keptWords } = await import('../../src/renderer/src/ui/words-box')
  const store = new Map<string, FieldDraft>()
  const globals = globalThis as unknown as { window: Record<string, unknown> }
  globals.window.morse = {
    fieldDraft: async (_uid: string, field: FieldDraftKind, room: string) => store.get(`${field}/${room}`) ?? null,
    saveFieldDraft: async (_uid: string, field: FieldDraftKind, room: string, draft: FieldDraft | null) => { if (draft) store.set(`${field}/${room}`, draft); else store.delete(`${field}/${room}`); return null }
  }
  const open = async (post: string): Promise<Screen> => { showTextEditBox({ ...options, kept: await keptWords('me', 'post-edit', 'c1', post), save: () => saved }); const screen = draw(); await settle(); return screen }
  const value = (screen: Screen): unknown => screen.all.find(each => 'maxLength' in each.props && 'value' in each.props)!.props.value
  const first = await open('p1'); await type(first, '길게 고친 게시물')
  controller.closeAllLayers(); first.end(); await settle()
  assert.deepEqual(store.get('post-edit/c1'), { messageId: 'p1', text: '길게 고친 게시물' })
  const other = await open('p2'); assert.equal(value(other), '처음'); controller.closeAllLayers(); other.end(); await settle()
  assert.equal(store.size, 1, 'another post opened and left alone does not take them')
  const back = await open('p1'); assert.equal(value(back), '길게 고친 게시물'); assert.equal(outside(), true)
  await press(back, '저장'); back.end(); await settle(); assert.equal(store.size, 0); assert.equal(layers().length, 0)
})

const comments = (): Database.Database => { const db = new Database(':memory:'); db.exec(`CREATE TABLE channel_comment_drafts (channel_id TEXT NOT NULL, post_id TEXT NOT NULL, text TEXT NOT NULL, revision TEXT NOT NULL UNIQUE, parent_id TEXT, parent_revision TEXT, PRIMARY KEY(channel_id,post_id));${fieldDraftTable}`); return db }
const words = (db: Database.Database, channelId: string, postId: string): CommentDraftRecord => executeCommentDraft(db, { kind: 'comment-draft-read', target: { channelId, postId } }) as CommentDraftRecord
const write = (db: Database.Database, channelId: string, postId: string, text: string): CommentDraftRecord => executeCommentDraft(db, { kind: 'comment-draft-write', request: { channelId, postId, text, expected: words(db, channelId, postId).revision, revision: randomUUID() } }) as CommentDraftRecord

test('#1146 the comments\' unsent words go with all drafts, with their channel and with their post, and a late field does not bring them back', async () => {
  const { blankCommentDrafts } = await import('../../src/main/storage/channel-comment-drafts')
  const db = comments(), held = write(db, 'c1', 'p1', '하나'); write(db, 'c1', 'p2', '둘'); write(db, 'c2', 'p1', '셋')
  const left = (): string[] => (executeCommentDraft(db, { kind: 'comment-draft-list' }) as CommentDraftRecord[]).map(row => row.text)
  blankCommentDrafts(db, 'c1', 'p1'); assert.deepEqual(left(), ['둘', '셋'])
  assert.throws(() => executeCommentDraft(db, { kind: 'comment-draft-write', request: { channelId: 'c1', postId: 'p1', text: '하나', expected: held.revision, revision: randomUUID() } }))
  blankCommentDrafts(db, 'c1'); assert.deepEqual(left(), ['셋'])
  blankCommentDrafts(db); assert.deepEqual(left(), [])
  write(db, 'c1', 'p1', '새로'); assert.deepEqual(left(), ['새로'], 'and new words are kept as before')
})

test('#1146 past a hundred the draft untouched the longest makes room, and the words being typed are kept', () => {
  const db = comments()
  for (let i = 0; i < 100; i++) write(db, 'c1', `p${i}`, `글 ${i}`)
  write(db, 'c1', 'p0', '다시 만진 글'); write(db, 'c1', 'new', '백한 번째')
  assert.equal(words(db, 'c1', 'new').text, '백한 번째'); assert.equal(words(db, 'c1', 'p0').text, '다시 만진 글'); assert.equal(words(db, 'c1', 'p1').text, '')
  assert.equal((executeCommentDraft(db, { kind: 'comment-draft-list' }) as CommentDraftRecord[]).length, 100)
})

test('#1146 an inquiry\'s unsent words go too, an edit stays, and a post\'s edit goes with the post', async () => {
  const { clearInquiryDrafts, dropPostEdit } = await import('../../src/main/storage/field-draft-table')
  const db = comments(), save = (field: FieldDraftKind, room: string): void => { executeFieldDraft(db, { kind: 'field-draft-save', field, room, draft: { messageId: 'm1', text: '글' } }) }
  const has = (field: FieldDraftKind, room: string): boolean => executeFieldDraft(db, { kind: 'field-draft-read', field, room }) !== null
  save('inquiry', 'r1'); save('edit', 'r1'); save('inquiry-edit', 'r1'); save('post-edit', 'c1')
  clearInquiryDrafts(db); assert.deepEqual([has('inquiry', 'r1'), has('edit', 'r1'), has('inquiry-edit', 'r1'), has('post-edit', 'c1')], [false, true, true, true])
  dropPostEdit(db, 'c1', 'other'); assert.equal(has('post-edit', 'c1'), true); dropPostEdit(db, 'c1', 'm1'); assert.equal(has('post-edit', 'c1'), false)
  assert.throws(() => save('anything' as FieldDraftKind, 'r1'))
  const worker = read('main/storage/delivery-worker.ts')
  assert.match(worker, /DELETE FROM reply_drafts;'\)\n\s+blankCommentDrafts\(db\); clearInquiryDrafts\(db\)/)
  assert.match(read('main/accounts/session.ts'), /request\.kind === 'post-delete' && over !== 'refused'\) this\.forgetChannelDrafts\(request\.channelId, request\.postId\)/)
  const main = read('main/index.ts')
  assert.match(main, /channelMembershipApi\.leave\(channel\)\.then\(result => \{ if \(result !== 'unconfirmed'\) session\.forgetChannelDrafts\(channel\)/)
  assert.match(main, /channelDeletionApi\.delete\(channel\)\.then\(result => \{ if \(result === 'done'\) session\.forgetChannelDrafts\(channel\)/)
})

test('every box of the person\'s own words is opened by the one rule', () => {
  const boxes: [string, string][] = [['boxes/text-edit-box.tsx', 'TextEditBox'], ['boxes/report-box.tsx', 'ReportBox'], ['boxes/channel-create-box.tsx', 'ChannelCreateBox'], ['boxes/group-boxes.tsx', 'CreateGroupBox'],
    ['history/event-box.tsx', 'EventBox'], ['info/info-panel.tsx', 'ContactDetailsBox'], ['channels/channel-stories.tsx', 'ChannelStoryComposer'], ['channels/channel-inquiry-panel.tsx', 'EditMessageBox']]
  for (const [path, box] of boxes) {
    const source = read(`renderer/src/${path}`)
    assert.match(source, new RegExp(`showWordsBox\\(\\(close, words\\) => <${box} [^\\n]*words=\\{words\\}`), box)
    assert.doesNotMatch(source, new RegExp(`showLayer\\(close => <${box}\\b`), box)
  }
})

test('the inquiry room keeps what its words answer, and an attachment closed unsent gives its words back', () => {
  const panel = read('renderer/src/channels/channel-inquiry-panel.tsx'), room = panel.slice(panel.indexOf('function InquiryThread('), panel.indexOf('export function InquiryPeerPanel'))
  assert.match(room, /keeper\.change\(next\.trim\(\) \|\| answers \? \{ messageId: answers, text: next \} : null\)/)
  assert.match(room, /setReplyLeft\(draft\.messageId \|\| null\)/)
  assert.match(room, /giveBack: async back => \{ if \(back\?\.trim\(\)\) \{ write\([^\n]+\); await keeper\.flush\(\) \} \}/)
})
