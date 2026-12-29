import './b384-dom-stub'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { noteRowMenu, noteTextRows } from '../../src/renderer/src/notes/note-actions'
import { openNoteActions } from '../../src/renderer/src/notes/note-changes'
import { moveNoteMenu } from '../../src/renderer/src/notes/note-folders'
import { readWords } from '../../src/renderer/src/notes/note-text'
import { popupMenu, type MenuAction, type MenuEntry } from '../../src/renderer/src/ui/popup-menu'

// User 12-28 06:17 (contracts/1172-note-to-chat.md §1): «공유» is a line of the note's «…» and of its row's menu; the bar has no button for it.
const row = { id: 'n1', version: '1:0', title: '장보기', preview: '', updated: { seconds: 1, nanoseconds: 0 }, created: null, pinned: false, folderId: null }
const named = (entries: MenuEntry[]): string[] => entries.flatMap(entry => entry && entry !== 'separator' ? [entry.label] : [])
async function pressed(kept: { draft: unknown; note: unknown } | 'fails', to = 'me'): Promise<{ rows: string[]; words: string[]; said: string[]; asked: string[] }> {
  const words: string[] = [], said: string[] = [], asked: string[] = [], open = popupMenu.open, show = controller.showLayer, toast = controller.toast, value = Object.getOwnPropertyDescriptor(desktop, 'value')
  let entries: MenuEntry[] = []
  popupMenu.open = (_point, list) => { entries = list }
  controller.showLayer = render => { words.push((render(() => {}) as { props: { words: string } }).props.words); return 'x' }
  controller.toast = ((text: string) => { said.push(text) }) as typeof controller.toast
  Object.defineProperty(desktop, 'value', { configurable: true, get: () => ({ activeAccountUid: to, spaceNotes: { shelf: true } }) })
  ;(window as unknown as { morse: unknown }).morse = { readNoteEditDraft: async () => { asked.push('draft'); if (kept === 'fails') throw new Error('no'); return { draft: kept.draft } }, readNoteText: async () => { asked.push('note'); return kept === 'fails' ? null : kept.note } }
  try {
    noteRowMenu('me', 'list', row as never, { x: 0, y: 0 })
    ;(entries.find(entry => entry && entry !== 'separator' && entry.label === '공유') as MenuAction).onSelect(); await new Promise(resolve => setTimeout(resolve, 5))
    return { rows: named(entries), words, said, asked }
  } finally { popupMenu.open = open; controller.showLayer = show; controller.toast = toast; if (value) Object.defineProperty(desktop, 'value', value); else delete (desktop as { value?: unknown }).value }
}

test('a note\'s row and the note\'s «…» offer «공유»; the bar over the note does not', async () => {
  assert.deepEqual((await pressed({ draft: null, note: { title: '', body: '가' } })).rows, ['고정', '공유', '폴더로 이동', '노트 삭제'])
  assert.deepEqual(named(noteTextRows('me', () => '', false, () => {})), ['노트에서 찾기', '공유', '텍스트 복사'])
  assert.doesNotMatch(readFileSync('src/renderer/src/notes/note-bar.tsx', 'utf8'), /공유|Share/)
  for (const file of ['note-editor', 'new-note']) assert.match(readFileSync(`src/renderer/src/notes/${file}.tsx`, 'utf8'), /noteTextRows\(accountUid, /, file)
})

test('from the list a note goes as it is read: what was typed in it and not saved yet first, and the open one as its page says', async () => {
  const saved = { title: '장보기 ', body: '- [ ] **우유**\n- [x] 빵\n* 봉투' }
  assert.deepEqual((await pressed({ draft: null, note: saved })).words, ['장보기\n☐ 우유\n☑ 빵\n– 봉투'])
  const typed = await pressed({ draft: { title: '새 제목', body: '- [ ] 달걀' }, note: saved }); assert.deepEqual([typed.words, typed.asked], [['새 제목\n☐ 달걀'], ['draft']])
  const page = { togglePin: async () => {}, letGo: async () => () => {}, words: () => '지금 쓰는 글' as string | null, page: () => ({ title: '', body: '지금 쓰는 글' }) }
  openNoteActions.set('n1', page)
  try {
    const here = await pressed({ draft: null, note: saved }); assert.deepEqual([here.words, here.asked], [['지금 쓰는 글'], []])
    page.words = () => null; assert.deepEqual((await pressed({ draft: null, note: saved })).words, ['장보기\n☐ 우유\n☑ 빵\n– 봉투']) // Its page is not read yet.
  } finally { openNoteActions.delete('n1') }
})

test('nothing opens for a note with no words, one that is gone or cannot be read, or another account by then', async () => {
  const none = await pressed({ draft: null, note: { title: ' ', body: '' } }); assert.deepEqual([none.words, none.said], [[], ['노트에 글이 없어요']])
  const gone = await pressed({ draft: null, note: null }); assert.deepEqual([gone.words, gone.said], [[], ['노트를 찾을 수 없어요']])
  const failed = await pressed('fails'); assert.deepEqual([failed.words, failed.said.length], [[], 1])
  const other = await pressed({ draft: null, note: { title: '가', body: '' } }, 'you'); assert.deepEqual([other.words, other.said], [[], []])
})

test('with no folder yet, «폴더로 이동» starts at «새 폴더»', () => {
  const again = popupMenu.openAgain, seen: string[][] = []; popupMenu.openAgain = entries => { seen.push(named(entries)) }
  try { moveNoteMenu('me', 'n1', [], null); moveNoteMenu('me', 'n1', [{ id: 'f', name: '집', order: 0 }], 'f') } finally { popupMenu.openAgain = again }
  assert.deepEqual(seen, [['새 폴더'], ['폴더 없음', '집', '새 폴더']])
})

test('a note of one checklist line is read with its box, as a longer one is', () => {
  assert.equal(readWords('- [ ] 우유'), '☐ 우유'); assert.equal(readWords(''), ''); assert.equal(readWords('---'), '———'); assert.equal(readWords('# 제목\n~~끝~~'), '제목\n끝')
})
