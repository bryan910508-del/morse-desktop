import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { noteSpans, parseNote, type NoteBlock, type NoteSpan } from '../../src/shared/notes-markdown'

// #1148 (contracts/1148-notes-like-memo.md §7-6 · §7-12 · §7-13): the one set of notes the three apps read alike (handoff/notes-roundtrip.txt, whose head says how it is
// written; made-up words only). This app keeps a note's own characters, so what is told here is how each is read.
const real = (text: string): string => text.replaceAll('␍', '\r').replaceAll('␠', ' ').replaceAll('⇥', '\t')
const letters = { underline: 'u', strike: 's', bold: 'b', italic: 'i', code: 'c' } as const
const spans = (list: readonly NoteSpan[]): string => list.reduce<{ out: string; last: string }>(({ out, last }, span) => {
  const style = (Object.keys(letters) as (keyof typeof letters)[]).filter(key => span.styles.includes(key)).map(key => letters[key]).join('') || '-'
  return { out: out + (style === last ? '' : `{${style}}`) + span.text, last: style }
}, { out: '', last: '-' }).out
const drawn = (block: NoteBlock): string[] => {
  switch (block.kind) {
    case 'code': return block.lines.length ? block.lines.map(line => `code | ${line.text}`) : ['code | ']
    case 'divider': return ['rule | ']
    case 'heading': return [`${['title', 'heading', 'sub'][block.level - 1]} | ${spans(block.spans)}`]
    case 'check': return [`check ${block.depth} ${block.checked ? 'on' : 'off'} | ${spans(block.spans)}`]
    case 'item': return [`${block.list} ${block.depth}${block.list === 'number' ? ` ${block.sign.slice(0, -1)}` : ''} | ${spans(block.spans)}`]
    default: return [`${block.kind} | ${spans(block.spans)}`]
  }
}
const parts = readFileSync('test/fixtures/notes-roundtrip.txt', 'utf8').split(/^@@ (?!=>|줄 )/m).slice(1).map(part => { const at = part.indexOf('\n'); return { name: part.slice(0, at), rest: part.slice(at + 1) } })
const read = parts.filter(part => !part.name.startsWith('고침 '))

test('every note of the shared set is read as the two phones read it', () => {
  assert.ok(read.length >= 27, String(read.length))
  for (const { name, rest } of read) {
    const [body, wanted] = rest.split(/^@@ =>\n/m) as [string, string], source = real(body.replace(/\n$/, ''))
    // The empty line that closes a part of the file is no paragraph.
    assert.deepEqual(parseNote(source).flatMap(drawn), wanted.split('\n').filter(line => / \| /.test(line) || line.endsWith(' |')).map(real), name)
    // Each piece says where it stands: nothing drawn is a letter the note has not.
    for (const block of parseNote(source)) for (const span of block.kind === 'divider' ? [] : block.kind === 'code' ? block.lines : block.spans) assert.equal(source.slice(span.start, span.start + span.text.length), span.text, name)
  }
})

test('a mark with a space on its inner side is text, and one after it still closes', () => {
  const shown = (text: string): string => spans(noteSpans(text, 0))
  for (const text of ['2 * 3 * 4', '** 가**', '**가 **', '~~ 가~~', '***가 ***', '*가 **', '~~가 ~~', '<u> 가</u>', '<u>가 </u>', '가 *', '* *', '** **', '*** ***']) assert.equal(shown(text), text)
  assert.equal(shown(' **글** '), ' {b}글{-} '); assert.equal(shown('*가 * 나*'), '{i}가 * 나'); assert.equal(shown('**가 ** 나** 다'), '{b}가 ** 나{-} 다'); assert.equal(shown('2 * 3 *넷*'), '2 * 3 {i}넷')
  assert.equal(shown('` 가 `'), '{c} 가 ', 'in code a space is a letter')
})
