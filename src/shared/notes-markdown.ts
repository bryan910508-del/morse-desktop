import { findTextLinks, linkTarget } from './text-links'

// Notes format (contracts/notes-format.md §3, review 12-03 15:3x): a note is stored as iOS and Android store it
// (MorseNotesMarkdownKit · NoteMarkdown) — lines split at \n (\r\n · \r · U+2028 read as one), `## ` a heading, `- [ ] ` /
// `- [x] ` (or `X`) a check, a line that is `---` a divider, a ``` line closed by another ``` line a code block (an
// unclosed one is text, as Android), and in a line **bold** · *italic* · `code` read left to right. Anything else is
// text as it is. Every piece keeps its place in the stored text (start), so drawing never changes a character.
// #1148 (contracts/1148-notes-like-memo.md §2 · §7-5): three headings (`# ` · `## ` · `### `), lists (`- ` · `* ` · `1. `, two spaces deeper each, four
// deep), `> ` a quote; in a line `<u>underlined</u>` and `~~struck~~` too, one within another. The line's mark is read before the marks in it, so `* a*` is
// a dash. A mark with a space on its inner side, or nothing after it, is text (§7-13: «2 * 3 * 4»); in code a space is as any other letter. An app before this one shows these marks as text and keeps them.
export type NoteStyle = 'bold' | 'italic' | 'underline' | 'strike' | 'code'
export interface NoteSpan { start: number; text: string; styles: readonly NoteStyle[] }
export type NoteBlock =
  | { kind: 'text'; start: number; spans: NoteSpan[] }
  | { kind: 'heading'; start: number; level: 1 | 2 | 3; spans: NoteSpan[] }
  | { kind: 'check'; start: number; depth: number; checked: boolean; mark: number; spans: NoteSpan[] }
  // sign: what stands before the item — a bullet, a dash, or the number as it was written.
  | { kind: 'item'; start: number; depth: number; list: 'bullet' | 'dash' | 'number'; sign: string; spans: NoteSpan[] }
  | { kind: 'quote'; start: number; spans: NoteSpan[] }
  | { kind: 'divider'; start: number }
  | { kind: 'code'; start: number; lines: NoteSpan[] }

const breaks = new Set(['\n', '\r', ' '])
export function noteLines(source: string): { start: number; text: string }[] {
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

const inlineMarks: [open: string, close: string, style: NoteStyle][] = [['**', '**', 'bold'], ['`', '`', 'code'], ['*', '*', 'italic'], ['~~', '~~', 'strike'], ['<u>', '</u>', 'underline']]
// Where a mark opened before `from` closes: at the first of its kind with no space before it. Stars side by side are one: «가 **» closes neither `**` nor `*`.
function closing(text: string, mark: string, from: number): number {
  for (let end = text.indexOf(mark, from); end >= 0; end = text.indexOf(mark, end + 1)) {
    let before = end
    while (before > from && text[before - 1] === mark[0]) before--
    if (before === from || !/\s/.test(text[before - 1]!)) return end
  }
  return -1
}
export function noteSpans(text: string, base: number, within: readonly NoteStyle[] = []): NoteSpan[] {
  const spans: NoteSpan[] = [], unclosed = new Set<string>()
  let plain = '', plainStart = base, at = 0
  const flush = (): void => { if (plain) spans.push({ start: plainStart, text: plain, styles: within }); plain = '' }
  outer: while (at < text.length) {
    for (const [open, close, style] of inlineMarks) {
      if (unclosed.has(open) || !text.startsWith(open, at)) continue
      const from = at + open.length
      if (style !== 'code' && /^(?:\s|$)/.test(text.slice(from, from + 1))) continue
      // Bold and italic at once, `***a***`: the bold ends with the last two of the three.
      const both = style === 'bold' && text[from] === '*' ? closing(text, '***', from + 1) : -1
      const end = both > from + 1 ? both + 1 : style === 'code' ? text.indexOf(close, from) : closing(text, close, from)
      if (end < 0) { unclosed.add(open); continue }
      if (end === from) continue
      flush()
      const inner = text.slice(from, end), styles = within.includes(style) ? within : [...within, style]
      spans.push(...style === 'code' ? [{ start: base + from, text: inner, styles }] : noteSpans(inner, base + from, styles))
      at = end + close.length
      continue outer
    }
    if (!plain) plainStart = base + at
    plain += text[at]; at++
  }
  flush()
  return spans
}

const deepest = 3
const headingMark = /^(#{1,3}) /, itemMark = /^( *)(?:(- \[([ xX])\]\s)|([-*]) |(\d{1,9}\.) )/
// What stands before a line's words: its mark as it was written, or nothing.
export const noteLineMark = (text: string): string => (headingMark.exec(text) ?? (text.startsWith('> ') ? ['> '] : itemMark.exec(text)))?.[0] ?? ''
export function parseNote(source: string): NoteBlock[] {
  const lines = noteLines(source), blocks: NoteBlock[] = []
  for (let index = 0; index < lines.length; index++) {
    const { start, text } = lines[index]!, trimmed = text.trim()
    if (trimmed === '```') {
      const close = lines.findIndex((line, other) => other > index && line.text.trim() === '```')
      if (close > index) {
        blocks.push({ kind: 'code', start, lines: lines.slice(index + 1, close).map(line => ({ start: line.start, text: line.text, styles: ['code'] as const })) })
        index = close
        continue
      }
    }
    if (trimmed === '---') { blocks.push({ kind: 'divider', start }); continue }
    const after = (length: number): NoteSpan[] => noteSpans(text.slice(length), start + length)
    const heading = headingMark.exec(text)
    if (heading) { blocks.push({ kind: 'heading', start, level: heading[1]!.length as 1 | 2 | 3, spans: after(heading[0].length) }); continue }
    if (text.startsWith('> ')) { blocks.push({ kind: 'quote', start, spans: after(2) }); continue }
    const item = itemMark.exec(text)
    if (item) {
      const depth = Math.min(deepest, Math.floor(item[1]!.length / 2)), spans = after(item[0].length)
      if (item[2]) blocks.push({ kind: 'check', start, depth, checked: item[3] !== ' ', mark: start + item[1]!.length + 3, spans })
      else blocks.push({ kind: 'item', start, depth, list: item[5] ? 'number' : item[4] === '-' ? 'bullet' : 'dash', sign: item[5] ?? (item[4] === '-' ? '•' : '–'), spans })
      continue
    }
    blocks.push({ kind: 'text', start, spans: noteSpans(text, start) })
  }
  return blocks
}

// §3-3: the list row's line — the note's words without its marks.
export function notePreview(source: string, max = 160): string {
  return parseNote(source.slice(0, 4000)).map(block => block.kind === 'divider' ? '' : block.kind === 'code' ? block.lines.map(line => line.text).join(' ') : block.spans.map(span => span.text).join(''))
    .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

// B588: a piece's web addresses, pressable as in message bubbles (findTextLinks, web addresses only); none in code.
export interface NoteRun { start: number; text: string; link?: string }
export function noteRuns(span: NoteSpan): NoteRun[] {
  if (span.styles.includes('code')) return [{ start: span.start, text: span.text }]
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
