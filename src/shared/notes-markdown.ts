import { findTextLinks, linkTarget } from './text-links'

// Notes format (contracts/notes-format.md §3, review 12-03 15:3x): a note is stored as iOS and Android store it
// (MorseNotesMarkdownKit · NoteMarkdown) — lines split at \n (\r\n · \r · U+2028 read as one), `## ` a heading, `- [ ] ` /
// `- [x] ` (or `X`) a check, a line that is `---` a divider, a ``` line closed by another ``` line a code block (an
// unclosed one is text, as Android), and in a line **bold** · *italic* · `code` read left to right. Anything else is
// text as it is. Every piece keeps its place in the stored text (start), so drawing never changes a character.
export interface NoteSpan { start: number; text: string; style: 'plain' | 'bold' | 'italic' | 'code' }
export type NoteBlock =
  | { kind: 'text'; start: number; spans: NoteSpan[] }
  | { kind: 'heading'; start: number; spans: NoteSpan[] }
  | { kind: 'check'; start: number; checked: boolean; mark: number; spans: NoteSpan[] }
  | { kind: 'divider'; start: number }
  | { kind: 'code'; start: number; lines: NoteSpan[] }

const breaks = new Set(['\n', '\r', ' '])
function noteLines(source: string): { start: number; text: string }[] {
  const lines: { start: number; text: string }[] = []
  let start = 0
  for (let at = 0; at < source.length; at++) {
    if (!breaks.has(source[at]!)) continue
    lines.push({ start, text: source.slice(start, at) })
    if (source[at] === '\r' && source[at + 1] === '\n') at++
    start = at + 1
  }
  lines.push({ start, text: source.slice(start) })
  return lines
}

const inlineMarks: [string, NoteSpan['style']][] = [['**', 'bold'], ['`', 'code'], ['*', 'italic']]
export function noteSpans(text: string, base: number): NoteSpan[] {
  const spans: NoteSpan[] = []
  let plain = '', plainStart = base, at = 0
  const flush = (): void => { if (plain) spans.push({ start: plainStart, text: plain, style: 'plain' }); plain = '' }
  outer: while (at < text.length) {
    for (const [mark, style] of inlineMarks) {
      if (!text.startsWith(mark, at)) continue
      const close = text.indexOf(mark, at + mark.length)
      if (close <= at + mark.length) continue
      flush()
      spans.push({ start: base + at + mark.length, text: text.slice(at + mark.length, close), style })
      at = close + mark.length
      continue outer
    }
    if (!plain) plainStart = base + at
    plain += text[at]; at++
  }
  flush()
  return spans
}

export function parseNote(source: string): NoteBlock[] {
  const lines = noteLines(source), blocks: NoteBlock[] = []
  for (let index = 0; index < lines.length; index++) {
    const { start, text } = lines[index]!, trimmed = text.trim()
    if (trimmed === '```') {
      const close = lines.findIndex((line, other) => other > index && line.text.trim() === '```')
      if (close > index) {
        blocks.push({ kind: 'code', start, lines: lines.slice(index + 1, close).map(line => ({ start: line.start, text: line.text, style: 'code' as const })) })
        index = close
        continue
      }
    }
    if (trimmed === '---') { blocks.push({ kind: 'divider', start }); continue }
    if (text.startsWith('## ')) { blocks.push({ kind: 'heading', start, spans: noteSpans(text.slice(3), start + 3) }); continue }
    const check = /^- \[([ xX])\]\s/.exec(text)
    if (check) { blocks.push({ kind: 'check', start, checked: check[1] !== ' ', mark: start + 3, spans: noteSpans(text.slice(check[0].length), start + check[0].length) }); continue }
    blocks.push({ kind: 'text', start, spans: noteSpans(text, start) })
  }
  return blocks
}

// §3-6: a box pressed turns its one mark ( ↔ x); the rest of the text stays byte for byte. Null when `mark` is not a
// check's mark at a line start.
export function toggleNoteCheck(source: string, mark: number): string | null {
  const lineStart = mark - 3
  if (lineStart < 0 || (lineStart > 0 && !breaks.has(source[lineStart - 1]!))) return null
  if (source.slice(lineStart, mark) !== '- [' || source[mark + 1] !== ']' || !/\s/.test(source[mark + 2] ?? '')) return null
  const now = source[mark]
  if (now !== ' ' && now !== 'x' && now !== 'X') return null
  return source.slice(0, mark) + (now === ' ' ? 'x' : ' ') + source.slice(mark + 1)
}

// §3-3: the list row's line — the note's words without its marks.
export function notePreview(source: string, max = 160): string {
  return parseNote(source.slice(0, 4000)).map(block => block.kind === 'divider' ? '' : block.kind === 'code' ? block.lines.map(line => line.text).join(' ') : block.spans.map(span => span.text).join(''))
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

// B588: a piece's web addresses, pressable as in message bubbles (findTextLinks, web addresses only); none in code.
export interface NoteRun { start: number; text: string; link?: string }
export function noteRuns(span: NoteSpan): NoteRun[] {
  if (span.style === 'code') return [{ start: span.start, text: span.text }]
  const runs: NoteRun[] = []
  let at = 0
  for (const link of findTextLinks(span.text).filter(item => item.kind === 'url')) {
    if (link.start > at) runs.push({ start: span.start + at, text: span.text.slice(at, link.start) })
    runs.push({ start: span.start + link.start, text: link.text, link: linkTarget(link) })
    at = link.end
  }
  if (at < span.text.length) runs.push({ start: span.start + at, text: span.text.slice(at) })
  return runs
}
