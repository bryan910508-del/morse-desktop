import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { notePreview, noteSpans, parseNote, type NoteBlock } from '../../src/shared/notes-markdown'

// #1148 (contracts/1148-notes-like-memo.md §2 · §7-5): what the notes can show beside 0315's marks. Drawing reads the stored text and never changes it.
const line = (source: string): NoteBlock => { const blocks = parseNote(source); assert.equal(blocks.length, 1); return blocks[0]! }
const spans = (text: string): [string, string][] => noteSpans(text, 0).map(span => [span.styles.join('+') || 'plain', span.text])

test('three headings, a quote', () => {
  assert.deepEqual(['# 하나', '## 둘', '### 셋'].map(source => { const block = line(source); return block.kind === 'heading' && [block.level, block.spans[0]!.text] }), [[1, '하나'], [2, '둘'], [3, '셋']])
  const quote = line('> 옮긴 글'); assert.ok(quote.kind === 'quote' && quote.spans[0]!.text === '옮긴 글' && quote.spans[0]!.start === 2)
})

test('lists: a bullet, a dash, a number as written; two spaces deeper each, four deep', () => {
  const items = parseNote('- 우유\n  - 저지방\n* 빵\n3. 셋째\n      12. 깊이\n            - 더 깊이').map(block => block.kind === 'item' ? [block.list, block.depth, block.sign, block.spans[0]!.text] : block.kind)
  assert.deepEqual(items, [['bullet', 0, '•', '우유'], ['bullet', 1, '•', '저지방'], ['dash', 0, '–', '빵'], ['number', 0, '3.', '셋째'], ['number', 3, '12.', '깊이'], ['bullet', 3, '•', '더 깊이']])
  // The mark of the line first: a dash, not a slanted « a».
  const dash = line('* a*'); assert.ok(dash.kind === 'item' && dash.list === 'dash' && dash.spans[0]!.text === 'a*')
  assert.equal(line('*기울임*').kind, 'text'); assert.equal(line('-붙음').kind, 'text'); assert.equal(line('2026.12.28').kind, 'text')
})

test('a check inside a list keeps its one mark where it is', () => {
  const source = '- [ ] 장보기\n  - [x] 우유', [, inner] = parseNote(source)
  assert.ok(inner?.kind === 'check' && inner.depth === 1 && inner.checked && source[inner.mark] === 'x')
})

test('marks in a line stand within one another; both bold and slanted; one never closed is text', () => {
  assert.deepEqual(spans('<u>밑줄 **굵게**</u> ~~지움~~'), [['underline', '밑줄 '], ['underline+bold', '굵게'], ['plain', ' '], ['strike', '지움']])
  assert.deepEqual(spans('***둘 다***'), [['bold+italic', '둘 다']])
  assert.deepEqual(spans('**가***나*'), [['bold', '가'], ['italic', '나']]); assert.deepEqual(spans('*가***나**'), [['italic', '가'], ['bold', '나']])
  assert.deepEqual(spans('`**글자 그대로**`'), [['code', '**글자 그대로**']])
  assert.deepEqual(spans('<u>열림 ~~열림'), [['plain', '<u>열림 ~~열림']]); assert.deepEqual(spans('~~~~ <u></u> ****'), [['plain', '~~~~ <u></u> ****']])
})

test('every piece drawn is the stored text at its place, in order, and only marks are left out: 4,000 made-up notes', () => {
  const parts = ['**', '*', '***', '`', '~~', '<u>', '</u>', '# ', '### ', '- ', '* ', '1. ', '- [ ] ', '- [x] ', '> ', '  ', ' ', '\n', '\r\n', '---', '```', '가', 'b', 'https://a.kr ']
  let seed = 7; const next = (below: number): number => { seed = seed * 48271 % 2147483647; return seed % below }
  for (let round = 0; round < 4000; round++) {
    const source = Array.from({ length: 2 + next(24) }, () => parts[next(parts.length)]).join('')
    let at = 0
    for (const block of parseNote(source)) for (const span of block.kind === 'code' ? block.lines : 'spans' in block ? block.spans : []) {
      assert.equal(source.slice(span.start, span.start + span.text.length), span.text); assert.ok(span.start >= at, source)
      assert.doesNotMatch(source.slice(at, span.start), /[가b]|https/, source); at = span.start + span.text.length
    }
    assert.doesNotMatch(source.slice(at), /[가b]|https/, source)
  }
})

test('a long line of marks never closed is read at once', () => {
  const started = Date.now(); noteSpans('<u>~~'.repeat(20000), 0); noteSpans('**가'.repeat(20000), 0); assert.ok(Date.now() - started < 2000)
})

test('the list\'s line has none of the marks; the read view draws each', () => {
  assert.equal(notePreview('# 장보기\n- 우유\n  1. <u>두 개</u>\n> ~~빵~~'), '장보기 우유 두 개 빵')
  const view = readFileSync('src/renderer/src/notes/note-read-view.tsx', 'utf8'), css = readFileSync('src/renderer/src/styles/notes.css', 'utf8')
  for (const kind of ['quote', 'item', 'heading', 'check']) assert.ok(view.includes(`case '${kind}':`))
  for (const style of ['bold', 'italic', 'underline', 'strike', 'code']) assert.match(css, new RegExp(`\\.note-${style} \\{`))
  assert.match(css, /padding-left: calc\(var\(--note-depth, 0\) \* 24px\)/)
})
