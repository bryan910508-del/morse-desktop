import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { notePreview, parseNote, toggleNoteCheck, type NoteBlock } from '../../src/shared/notes-markdown'

// Notes format — Desktop (review 12-03 15:3x; contracts/notes-format.md §3 · §7-3 (가); plan
// reports/desktop/2026-12-03-plan-notes-format-desktop.md): the note is stored as iOS · Android store it — `## ` heading,
// `- [ ] ` / `- [x] ` checks, a `---` line, a closed ``` fence, **bold** · *italic* · `code` read left to right — and the
// read view draws it instead of showing the marks. Every drawn piece keeps where it sits in the stored text, so a click
// still puts the caret there, and a box pressed changes its one mark. Unknown marks stay text; an unclosed fence is text.
const kinds = (source: string): string[] => parseNote(source).map(block => block.kind)
const spansOf = (block: NoteBlock | undefined) => block && 'spans' in block ? block.spans.map(span => [span.style, span.text]) : null

test('N-1 the blocks: heading, checks, divider, closed fence; unknown and unclosed stay text', () => {
  assert.deepEqual(kinds('## 제목\n- [ ] 우유\n- [x] 빵\n- [X] 잼\n---\n```\ncode\n```\n끝'), ['heading', 'check', 'check', 'check', 'divider', 'code', 'text'])
  const blocks = parseNote('- [ ] a\n- [x] b\n- [X] c')
  assert.deepEqual(blocks.map(block => block.kind === 'check' && block.checked), [false, true, true])
  assert.deepEqual(kinds('# 하나\n### 셋\n- 항목\n1. 번호\n> 인용'), ['text', 'text', 'text', 'text', 'text'], 'unknown marks are text')
  assert.deepEqual(kinds('```\n안 닫힘\n둘'), ['text', 'text', 'text'], 'an unclosed fence is text (Android)')
  assert.deepEqual(kinds('a\r\nb\rc'), ['text', 'text', 'text'])
  assert.deepEqual(kinds(''), ['text'])
})

test('N-2 inline marks, left to right; an empty or unclosed mark is text', () => {
  assert.deepEqual(spansOf(parseNote('a **b** *c* `d` e')[0]), [['plain', 'a '], ['bold', 'b'], ['plain', ' '], ['italic', 'c'], ['plain', ' '], ['code', 'd'], ['plain', ' e']])
  assert.deepEqual(spansOf(parseNote('**열림')[0]), [['plain', '**열림']])
  assert.deepEqual(spansOf(parseNote('a ** b')[0]), [['plain', 'a ** b']])
  assert.deepEqual(spansOf(parseNote('## **굵은** 제목')[0]), [['bold', '굵은'], ['plain', ' 제목']])
})

test('N-3 every drawn piece is the stored text at its place', () => {
  const source = '## 제목 **굵게**\r\n- [x] 할 *일*\n---\n```\nx = 1\n```\n`c` 와 https://example.com'
  for (const block of parseNote(source)) {
    const spans = block.kind === 'code' ? block.lines : 'spans' in block ? block.spans : []
    for (const span of spans) assert.equal(source.slice(span.start, span.start + span.text.length), span.text)
    if (block.kind === 'check') assert.equal(source[block.mark], 'x')
  }
})

test('N-4 a box pressed changes its one mark; anything else is refused', () => {
  const source = '장보기\n- [ ] 우유\n- [x] 빵'
  const [, first, second] = parseNote(source)
  assert.ok(first?.kind === 'check' && second?.kind === 'check')
  assert.equal(toggleNoteCheck(source, first.mark), '장보기\n- [x] 우유\n- [x] 빵')
  assert.equal(toggleNoteCheck(source, second.mark), '장보기\n- [ ] 우유\n- [ ] 빵')
  assert.equal(toggleNoteCheck(source, 0), null)
  assert.equal(toggleNoteCheck('a - [ ] b', 5), null, 'not at a line start')
})

test('N-5 the list preview has no marks', () => {
  assert.equal(notePreview('## 장보기\n- [ ] **우유**\n- [x] 빵\n---\n```\nx\n```'), '장보기 우유 빵 x')
  assert.equal(notePreview('그냥   글'), '그냥 글')
})

test('N-6 wired: the read view draws the blocks and its boxes save; the list shows the preview without marks', () => {
  const view = readFileSync('src/renderer/src/notes/note-read-view.tsx', 'utf8')
  assert.match(view, /const blocks = useMemo\(\(\) => parseNote\(text\), \[text\]\)/)
  assert.match(view, /role="checkbox" aria-checked=\{block\.checked\}/)
  assert.match(view, /closest\?\.\('\.note-check-box'\)\) return/)
  const editor = readFileSync('src/renderer/src/notes/note-editor.tsx', 'utf8')
  assert.match(editor, /const next = toggleNoteCheck\(latest\.current\.body, mark\)/)
  assert.match(editor, /<NoteReadView ref=\{reading\} accountUid=\{accountUid\} text=\{body\} onEdit=\{startEditing\} onToggle=\{toggleCheck\} \/>/)
  assert.match(readFileSync('src/main/accounts/space-notes.ts', 'utf8'), /preview: notePreview\(body\)/)
})
