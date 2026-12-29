import { noteLineMark, noteLines, noteSpans, parseNote, type NoteStyle } from './notes-markdown'

// #1148 (contracts/1148-notes-like-memo.md §2 · §7-6): a note as it is edited — its words without the marks, what each line is, and what each piece looks like.
// A line keeps the text it came as until it is changed, so a note opened and closed, or changed in one line, is given back letter for letter; a changed
// line is written the way the phones write it.
export type NoteLineKind = 'text' | 'heading' | 'quote' | 'check' | 'item' | 'divider' | 'code'
// A code block's two lines of ```, as they came. The lines of one block share it. `hollow`: it had no line of its own.
export interface NoteFence { open: string; close: string; hollow: boolean }
export interface NoteLine {
  kind: NoteLineKind
  // What is written before the words («- [ ] »); none on a line of text, a divider or a line of code.
  mark: string
  level?: 1 | 2 | 3; depth?: number; checked?: boolean; list?: 'bullet' | 'dash' | 'number'; sign?: string
  // The whole line as it came; null once it was changed. `end`: the break after it.
  raw: string | null; end: string
  fence?: NoteFence
}
// A piece's styles, one bit each, in the order they are written from the outside in (§7-12).
export const noteBits = { underline: 1, strike: 2, bold: 4, italic: 8, code: 16 } as const satisfies Record<NoteStyle, number>
export const noteStyles = Object.keys(noteBits) as NoteStyle[]
const wraps: [bit: number, open: string, close: string][] = [[1, '<u>', '</u>'], [2, '~~', '~~'], [4, '**', '**'], [8, '*', '*']]
export interface NotePiece { from: number; to: number; bits: number }
export interface NotePage { text: string; lines: NoteLine[]; pieces: NotePiece[] }

const bitsOf = (styles: readonly NoteStyle[]): number => styles.reduce((bits, style) => bits | noteBits[style], 0)
// What a line with this mark is.
export function noteLine(mark: string, end = '\n'): NoteLine {
  const block = mark ? parseNote(mark)[0]! : null, fresh = { mark, raw: null, end }
  switch (block?.kind) {
    case 'heading': return { ...fresh, kind: 'heading', level: block.level }
    case 'quote': return { ...fresh, kind: 'quote' }
    case 'check': return { ...fresh, kind: 'check', depth: block.depth, checked: block.checked }
    case 'item': return { ...fresh, kind: 'item', depth: block.depth, list: block.list, sign: block.sign }
    default: return { ...fresh, kind: 'text', mark: '' }
  }
}
export const dividerLine = (): NoteLine => ({ kind: 'divider', mark: '', raw: '---', end: '\n' })
export const codeLine = (fence: NoteFence): NoteLine => ({ kind: 'code', mark: '', raw: null, end: '\n', fence })
export const newFence = (): NoteFence => ({ open: '```\n', close: '```\n', hollow: false })
// A line that was changed: written anew. A divider or a hollow code block with words in it is what its words are.
export function changedLine(line: NoteLine, words: boolean): NoteLine {
  if (line.kind === 'divider') return words ? noteLine('', line.end) : line
  return line.raw === null ? line : { ...line, raw: null }
}

export function readNotePage(source: string): NotePage {
  const all = noteLines(source), lines: NoteLine[] = [], words: string[] = [], pieces: NotePiece[] = []
  const end = (index: number): string => source.slice(all[index]!.start + all[index]!.text.length, all[index + 1]?.start ?? source.length)
  const whole = (index: number): string => all[index]!.text + end(index)
  let at = 0, index = 0
  const put = (line: NoteLine, text: string): void => { lines.push(line); words.push(text); at += text.length + 1 }
  for (const block of parseNote(source)) {
    if (block.kind === 'code') {
      const count = block.lines.length, fence: NoteFence = { open: whole(index), close: whole(index + count + 1), hollow: count === 0 }
      if (!count) put({ ...codeLine(fence), raw: '' }, '')
      block.lines.forEach((line, nth) => { put({ ...codeLine(fence), raw: line.text, end: end(index + 1 + nth) }, line.text) })
      index += count + 2
      continue
    }
    const raw = all[index]!.text
    if (block.kind === 'divider') put({ ...dividerLine(), raw, end: end(index) }, '')
    else {
      let to = at
      for (const span of block.spans) {
        const from = to, bits = bitsOf(span.styles); to += span.text.length
        if (bits) pieces.push({ from, to, bits })
      }
      put({ ...noteLine(noteLineMark(raw), end(index)), raw }, block.spans.map(span => span.text).join(''))
    }
    index++
  }
  return { text: words.join('\n'), lines, pieces }
}

// The pieces as one number a letter.
function letters(page: NotePage): Uint8Array {
  const bits = new Uint8Array(page.text.length)
  for (const piece of page.pieces) for (let at = Math.max(0, piece.from); at < Math.min(piece.to, bits.length); at++) bits[at]! |= piece.bits
  return bits
}
const space = /\s/
// Words with their marks, from the outside in: a mark stands beside a letter, the spaces at a piece's ends outside it (§7-13).
function marked(text: string, bits: Uint8Array, from: number, to: number, level: number): string {
  if (from >= to) return ''
  const wrap = wraps[level], has = (at: number): boolean => Boolean(bits[at]! & (wrap ? wrap[0] : noteBits.code))
  let out = ''
  for (let at = from; at < to;) {
    const on = has(at); let end = at + 1
    while (end < to && has(end) === on) end++
    if (!wrap) { const part = text.slice(at, end); out += on && !part.includes('`') ? `\`${part}\`` : part }
    else if (!on) out += marked(text, bits, at, end, level + 1)
    else {
      let first = at, last = end
      while (first < last && space.test(text[first]!) && !(bits[first]! & noteBits.code)) first++
      while (last > first && space.test(text[last - 1]!) && !(bits[last - 1]! & noteBits.code)) last--
      out += marked(text, bits, at, first, level + 1) + (first < last ? wrap[1] + marked(text, bits, first, last, level + 1) + wrap[2] : '') + marked(text, bits, last, end, level + 1)
    }
    at = end
  }
  return out
}
// How words are read back: the letters, each with its styles. A space's styles are not told apart, but in code.
function readsAs(written: string, text: string, bits: Uint8Array): boolean {
  let at = 0
  for (const span of noteSpans(written, 0)) {
    const styles = bitsOf(span.styles)
    if (!text.startsWith(span.text, at)) return false
    for (let index = 0; index < span.text.length; index++, at++) if (bits[at] !== styles && (!space.test(text[at]!) || (bits[at]! | styles) & noteBits.code)) return false
  }
  return at === text.length
}
// Each piece by itself: «**가*****나***» is read where «**가*나***» is not (a bold that ends in italic).
function apart(text: string, bits: Uint8Array): string {
  let out = ''
  for (let at = 0; at < text.length;) { let end = at + 1; while (end < text.length && bits[end] === bits[at]) end++; out += marked(text, bits, at, end, 0); at = end }
  return out
}
// A look the marks cannot tell («**a**b**»: a star within bold) is left out, one at a time, rather than the words.
function wordsWithMarks(text: string, bits: Uint8Array): string {
  if (!bits.some(Boolean)) return text
  const full = marked(text, bits, 0, text.length, 0)
  for (const drop of [0, 8, 4, 2, 1, 16, 12, 31]) {
    const fewer = bits.map(value => value & ~drop)
    for (const write of [drop ? marked(text, fewer, 0, text.length, 0) : full, apart(text, fewer)]) if (readsAs(write, text, fewer)) return write
  }
  return full
}

export function writeNotePage(page: NotePage): string {
  const words = page.text.split('\n'), last = page.lines.length - 1
  let bits: Uint8Array | null = null, out = '', at = 0
  page.lines.forEach((line, index) => {
    const text = words[index]!, end = index === last ? '' : line.end || '\n', fence = line.fence
    if (fence && page.lines[index - 1]?.fence !== fence) out += fence.open
    if (line.raw !== null) out += fence?.hollow && text === '' ? '' : line.raw
    else if (fence) out += text
    else { bits ??= letters(page); out += line.mark + wordsWithMarks(text, bits.subarray(at, at + text.length)) }
    if (fence) {
      const closes = page.lines[index + 1]?.fence !== fence, hollow = fence.hollow && line.raw !== null
      if (!hollow) out += closes ? line.end || '\n' : end
      if (closes) out += index === last ? fence.close.replace(/[\r\n\u2028]+$/, '') : /[\r\n\u2028]$/.test(fence.close) ? fence.close : fence.close + '\n'
    } else out += end
    at += text.length + 1
  })
  return out
}

// Whether two pages look the same: the words, what each line is, and each letter's look (a space's only in code).
export function samePage(a: NotePage, b: NotePage): boolean {
  if (a.text !== b.text || a.lines.length !== b.lines.length) return false
  for (let index = 0; index < a.lines.length; index++) if (!sameLine(a.lines[index]!, b.lines[index]!) || starts(a, index) !== starts(b, index)) return false
  const one = letters(a), two = letters(b)
  for (let at = 0; at < one.length; at++) if (one[at] !== two[at] && (!space.test(a.text[at]!) || (one[at]! | two[at]!) & noteBits.code)) return false
  return true
}
const sameLine = (a: NoteLine, b: NoteLine): boolean => a.kind === b.kind && a.mark === b.mark
// Whether a code block begins at this line.
const starts = (page: NotePage, index: number): boolean => Boolean(page.lines[index]!.fence && page.lines[index - 1]?.fence !== page.lines[index]!.fence)
