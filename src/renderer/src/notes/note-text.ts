import { Annotation, type ChangeSet, EditorSelection, EditorState, StateEffect, StateField, type Extension, type Text, type Transaction, type TransactionSpec } from '@codemirror/state'
import { history, invertedEffects, isolateHistory } from '@codemirror/commands'
import { changedLine, codeLine, newFence, noteBits, noteLine, readNotePage, samePage, writeNotePage, type NoteLine, type NotePage, type NotePiece } from '../../../shared/note-page'

// #1148 (contracts/1148-notes-like-memo.md §2): the note being written, as CodeMirror holds it. Its text is the words alone; what each line is and what each
// piece looks like stand beside it (shared/note-page.ts) and go with every change, also back and forward. What is stored is written from the three.
interface Held { lines: readonly NoteLine[]; pieces: readonly NotePiece[] }
// Of a step back made of many letters the first is what counts: the later ones, which the history maps over it, are let go.
const hold = StateEffect.define<Held>({ map: () => undefined })
const setLines = StateEffect.define<readonly (readonly [number: number, line: NoteLine])[]>()
const setBits = StateEffect.define<{ from: number; to: number; bits: number }>()
const setLook = StateEffect.define<number>()
// The title's words before and after a line went between it and the text: taken back together with the text.
export interface TitleStep { from: string; to: string }
export const titleStep = StateEffect.define<TitleStep>()
// The title after such a step, also when it was written in since: the words that went are put after it or taken from its end. `left`: words it has no room for.
export function titleAfter(now: string, { from, to }: TitleStep, max: number): { title: string; left: string } {
  if (now === from) return { title: to, left: '' }
  if (to.startsWith(from)) { const moved = to.slice(from.length); return now.length + moved.length <= max ? { title: now + moved, left: '' } : { title: now, left: moved } }
  const moved = from.startsWith(to) ? from.slice(to.length) : ''
  return { title: moved && now.endsWith(moved) ? now.slice(0, -moved.length) : now, left: '' }
}
// A change this module made to agree with what is stored (settled).
export const settling = Annotation.define<boolean>()

// `next` over a stretch of the pieces, which never overlap.
function paint(pieces: readonly NotePiece[], from: number, to: number, next: (bits: number) => number): NotePiece[] {
  const out: NotePiece[] = []
  const add = (start: number, end: number, bits: number): void => {
    const last = out[out.length - 1]
    if (start >= end || !bits) return
    if (last && last.to === start && last.bits === bits) out[out.length - 1] = { ...last, to: end }
    else out.push({ from: start, to: end, bits })
  }
  let filled = from
  const fill = (end: number): void => { if (filled < end) { add(filled, end, next(0)); filled = end } }
  for (const piece of pieces) {
    if (piece.to <= from) { add(piece.from, piece.to, piece.bits); continue }
    if (piece.from >= to) { fill(to); add(piece.from, piece.to, piece.bits); continue }
    add(piece.from, from, piece.bits)
    const start = Math.max(piece.from, from), end = Math.min(piece.to, to)
    fill(start); add(start, end, next(piece.bits)); filled = end
    add(to, piece.to, piece.bits)
  }
  fill(to)
  return out
}
const bitsAt = (pieces: readonly NotePiece[], at: number): number => pieces.find(piece => piece.from <= at && at < piece.to)?.bits ?? 0

// What each line is after a change: a line joined to one before it is that one's, unless nothing of that one is left; a line cut in two goes on as text.
function followLines(lines: readonly NoteLine[], before: Text, transaction: Transaction): NoteLine[] {
  const after = transaction.newDoc, out: NoteLine[] = []
  let next = 1
  transaction.changes.iterChanges((fromA, toA, fromB, toB) => {
    const first = before.lineAt(fromA), last = before.lineAt(toA)
    const shared = first.number < next // The change before this one ended in the same line.
    while (next < first.number) out.push(lines[next++ - 1]!)
    const head = shared ? out.pop()! : lines[first.number - 1]!, tail = first.number === last.number ? head : lines[last.number - 1]!
    const from = after.lineAt(fromB), to = after.lineAt(toB), count = to.number - from.number + 1
    const wordsBefore = shared || fromA > first.from, wordsAfter = toA < last.to
    const changed = (line: NoteLine, text: string): NoteLine => changedLine(line, text !== '')
    if (count === 1) {
      const joined = first.number !== last.number, gone = joined && !wordsBefore && (wordsAfter || head.kind === 'divider') && fromB === toB
      const mine = gone || (joined && head.kind === 'divider' && fromB === toB) ? tail : head
      const whole = gone && toA === last.from
      out.push(whole ? tail : { ...changed(mine, from.text), end: tail.end })
    } else {
      const opened = before.sliceString(first.from, first.to) === from.text && !shared // The first line stands as it was; the new ones come after it.
      const kept = to.text === last.text && toA === last.from && !(shared && first.number === last.number) // The last line stands as it was; the new ones come before it.
      const fresh = (line: NoteLine): NoteLine => line.fence ? codeLine(line.fence) : noteLine('')
      out.push(opened && !(kept && first.number === last.number) ? head : kept && first.number === last.number ? fresh(head) : { ...changed(head, from.text), end: '\n' })
      for (let number = from.number + 1; number < to.number; number++) out.push(fresh(head))
      out.push(kept ? tail : first.number === last.number ? { ...fresh(head), end: tail.end } : changed(tail, to.text))
    }
    next = last.number + 1
  })
  while (next <= lines.length) out.push(lines[next++ - 1]!)
  while (out.length < after.lines) out.push(noteLine(''))
  return out.slice(0, after.lines)
}

// The look new letters take: of the letter before them, or of the one they take the place of; at a line's start, of the one after.
function lookOf(held: Held, doc: Text, from: number, to: number): number {
  if (to > from) return bitsAt(held.pieces, from)
  const line = doc.lineAt(from)
  return from > line.from ? bitsAt(held.pieces, from - 1) : from < line.to ? bitsAt(held.pieces, from) : 0
}
// A look chosen with nothing selected: the next letters'.
const chosenLook = StateField.define<number | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects) if (effect.is(setLook)) return effect.value
    return transaction.docChanged || !transaction.newSelection.eq(transaction.startState.selection) ? null : value
  }
})
const heldField = StateField.define<Held>({
  create: state => ({ lines: Array.from({ length: state.doc.lines }, () => noteLine('')), pieces: [] }),
  update(value, transaction) {
    let whole: Held | null = null
    for (const effect of transaction.effects) if (effect.is(hold) && effect.value.lines.length === transaction.newDoc.lines) whole = effect.value
    if (whole) return whole
    let { lines, pieces } = value
    if (transaction.docChanged) {
      const old = transaction.startState
      lines = followLines(value.lines, old.doc, transaction)
      pieces = value.pieces.map(piece => ({ from: transaction.changes.mapPos(piece.from, 1), to: transaction.changes.mapPos(piece.to, -1), bits: piece.bits })).filter(piece => piece.from < piece.to)
      const typed = transaction.isUserEvent('input'), chosen = old.field(chosenLook)
      transaction.changes.iterChanges((fromA, toA, fromB, toB) => {
        if (fromB === toB) return
        const one = transaction.newDoc.lineAt(fromB), words = typed && toB <= one.to && !lines[one.number - 1]?.fence
        const bits = words ? chosen ?? lookOf(value, old.doc, fromA, toA) : 0
        pieces = paint(pieces, fromB, toB, () => bits)
      })
    }
    for (const effect of transaction.effects) {
      if (effect.is(setLines)) { const next = [...lines]; for (const [number, line] of effect.value) if (number >= 1 && number <= next.length) next[number - 1] = line; lines = next }
      if (effect.is(setBits)) pieces = paint(pieces, effect.value.from, effect.value.to, () => effect.value.bits)
    }
    if (lines !== value.lines) lines = recount(value.lines, lines)
    return lines === value.lines && pieces === value.pieces ? value : { lines, pieces }
  }
})

// §7-14: a list that counted 1 · 2 · 3 counts on after a line came into it or left it; what follows a line that is no more of the list begins at 1. A list written
// otherwise (1 · 1 · 1) stays as it was written.
const numeral = (value: NoteLine): number => Number.parseInt(value.sign!, 10)
const listed = (value: NoteLine | undefined): boolean => value?.kind === 'item' || value?.kind === 'check'
// The nearest line of the same numbered list, one way or the other; -1 when the list ends there.
function neighbour(lines: readonly NoteLine[], index: number, step: 1 | -1, depth: number): number {
  for (let at = index + step; at >= 0 && at < lines.length; at += step) {
    const value = lines[at]!
    if (!listed(value) || value.depth! < depth) return -1
    if (value.depth === depth) return value.list === 'number' ? at : -1
  }
  return -1
}
function counted(lines: readonly NoteLine[], index: number, depth: number): { first: number; from: number } | null {
  let first = index
  for (let at = neighbour(lines, first, -1, depth); at >= 0; at = neighbour(lines, first, -1, depth)) { if (numeral(lines[at]!) + 1 !== numeral(lines[first]!)) return null; first = at }
  for (let at = index, next = neighbour(lines, at, 1, depth); next >= 0; at = next, next = neighbour(lines, at, 1, depth)) if (numeral(lines[at]!) + 1 !== numeral(lines[next]!)) return null
  return { first, from: numeral(lines[first]!) }
}
function recount(before: readonly NoteLine[], after: readonly NoteLine[]): readonly NoteLine[] {
  let same = 0, head = 0
  while (same < before.length && same < after.length && before[before.length - 1 - same] === after[after.length - 1 - same]) same++
  while (head < before.length - same && head < after.length - same && before[head] === after[head]) head++
  if (!same || (head + same === before.length && before.length === after.length)) return after
  let out: NoteLine[] | null = null, least = 4
  for (let at = after.length - same; at < after.length && least > 0; at++) {
    const value = after[at]!
    if (!listed(value)) break
    if (value.depth! >= least) continue
    least = value.depth!
    if (value.list !== 'number') continue
    const was = counted(before, at - after.length + before.length, least)
    if (!was) continue
    const above = neighbour(out ?? after, at, -1, least)
    let number = above >= 0 ? numeral((out ?? after)[above]!) + 1 : was.first >= head ? was.from : 1
    for (let next = at; next >= 0; next = neighbour(after, next, 1, least), number++) {
      if (numeral(after[next]!) === number) break
      out ??= [...after]
      out[next] = noteLine(after[next]!.mark.replace(/\d+/, String(Math.min(number, 999_999_999))), after[next]!.end)
    }
  }
  return out ?? after
}

export const notePage = (state: EditorState): NotePage => { const held = state.field(heldField); return { text: state.doc.toString(), lines: held.lines as NoteLine[], pieces: held.pieces as NotePiece[] } }
export const heldNote = (state: EditorState): Held => state.field(heldField)
// The two last written: the note as it is and as a change would leave it (room). Kept by the state's own words, not in the history.
let written: { held: Held; doc: Text; body: string }[] = []
export function noteBody(state: EditorState): string {
  const held = state.field(heldField), known = written.find(each => each.held === held && each.doc === state.doc)
  if (known) return known.body
  const body = writeNotePage(notePage(state))
  written = [{ held, doc: state.doc, body }, ...written.slice(0, 1)]; return body
}

export const noteBodyMax = 120_000
// A note has room for no more than the phones and the server take: a change past it is not made.
const room = (full: () => void): Extension => EditorState.transactionFilter.of(transaction => {
  const marked = transaction.effects.some(effect => effect.is(setLines) || effect.is(setBits)) // The marks of a shape or a look take room too.
  if (!transaction.docChanged && !marked) return transaction
  if (transaction.isUserEvent('undo') || transaction.isUserEvent('redo') || transaction.annotation(settling)) return transaction
  const now = noteBody(transaction.startState).length, grows = transaction.newDoc.length - transaction.startState.doc.length
  if (!marked && now + Math.max(0, grows) < noteBodyMax - 2000) return transaction
  const next = noteBody(transaction.state).length
  if (next <= noteBodyMax || next <= now) return transaction
  full(); return []
})

// `full`: something was not put in, for want of room.
export function noteText(full: () => void = () => {}): Extension {
  return [heldField, chosenLook, room(full), history({ newGroupDelay: 700 }), EditorState.lineSeparator.of('\n'), invertedEffects.of(transaction => {
    const effects: StateEffect<unknown>[] = [], before = transaction.startState.field(heldField)
    if (before !== transaction.state.field(heldField)) effects.push(hold.of(before))
    for (const effect of transaction.effects) if (effect.is(titleStep)) effects.push(titleStep.of({ from: effect.value.to, to: effect.value.from }))
    return effects
  })]
}
export function openNoteText(body: string, extensions: Extension, caret = 0): EditorState {
  const page = readNotePage(body), at = Math.min(caret, page.text.length)
  return EditorState.create({ doc: page.text, selection: { anchor: at }, extensions: [heldField.init(() => ({ lines: page.lines, pieces: page.pieces })), extensions] })
}

const line = (state: EditorState, number: number): NoteLine => state.field(heldField).lines[number - 1]!
const caretLine = (state: EditorState) => state.doc.lineAt(state.selection.main.head)
const words = (event: string, spec: TransactionSpec): TransactionSpec => ({ scrollIntoView: true, userEvent: event, ...spec })

function linesStand(state: EditorState, changes: ChangeSet): boolean {
  const { lines, pieces } = state.field(heldField), numbers = new Set<number>()
  changes.iterChangedRanges((_a, _b, from, to) => { for (let number = state.doc.lineAt(from).number, last = state.doc.lineAt(to).number; number <= last && numbers.size < 50; number++) numbers.add(number) })
  if (numbers.size >= 50 || lines.some(value => value.fence)) return false
  for (const number of numbers) {
    const { from, to, text } = state.doc.line(number)
    if (text.includes('```')) return false
    const page: NotePage = { text, lines: [lines[number - 1]!], pieces: pieces.filter(piece => piece.from < to && piece.to > from).map(piece => ({ from: Math.max(piece.from, from) - from, to: Math.min(piece.to, to) - from, bits: piece.bits })) }
    if (!samePage(page, readNotePage(writeNotePage(page)))) return false
  }
  return true
}
// What was typed is what the note says: words that read as a mark («- », «**글**») become it, as they would when the note is opened next. A divider or a
// code fence waits until the caret has left its line. Null when there is nothing to change; 'later' when it waits.
// `changes`: what was just typed, over a note that was settled: only those lines are read again, as a line reads the same whatever is around it — but for code.
export function settled(state: EditorState, changes?: ChangeSet): TransactionSpec | 'later' | null {
  if (changes && !changes.empty && linesStand(state, changes)) return null
  const page = notePage(state), next = readNotePage(noteBody(state))
  if (samePage(page, next)) return null
  const at = caretLine(state)
  if (line(state, at.number).kind === 'text' && /^\s*(?:---|```)\s*$/.test(at.text)) return 'later'
  const before = page.text, after = next.text
  let from = 0, end = 0
  while (from < before.length && from < after.length && before[from] === after[from]) from++
  while (end < before.length - from && end < after.length - from && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  const head = state.selection.main.head, held = state.field(heldField), inside = head > from && head <= before.length - end
  // After a closing mark one goes on without its look.
  const look = inside && head > at.from ? bitsAt(held.pieces, head - 1) : null
  return {
    changes: { from, to: before.length - end, insert: after.slice(from, after.length - end) },
    ...(inside && state.selection.main.empty ? { selection: { anchor: Math.max(from, after.length - end - (before.length - end - head)) } } : {}),
    effects: [hold.of({ lines: next.lines, pieces: next.pieces }), ...(look === null ? [] : [setLook.of(look)])],
    annotations: [settling.of(true), isolateHistory.of('full')], scrollIntoView: true
  }
}

export type NoteShape = 'title' | 'heading' | 'sub' | 'body' | 'mono' | 'bullet' | 'dash' | 'number' | 'check' | 'quote'
const marks: Partial<Record<NoteShape, string>> = { title: '# ', heading: '## ', sub: '### ', body: '', bullet: '- ', dash: '* ', check: '- [ ] ', quote: '> ' }
export function shapeOf(value: NoteLine): NoteShape {
  switch (value.kind) {
    case 'heading': return (['title', 'heading', 'sub'] as const)[value.level! - 1]!
    case 'item': return value.list!
    case 'code': return 'mono'
    case 'divider': case 'text': return 'body'
    default: return value.kind
  }
}
const indented = (depth: number, mark: string): string => '  '.repeat(depth) + mark
// The number a line gets in a numbered list: one more than the one above.
const numberAfter = (lines: readonly NoteLine[], index: number, depth: number): number => { const above = neighbour(lines, index, -1, depth); return above < 0 ? 1 : Math.min(numeral(lines[above]!) + 1, 999_999_999) }
const touched = (state: EditorState): number[] => {
  const { from, to } = state.selection.main, first = state.doc.lineAt(from).number, last = state.doc.lineAt(to)
  const end = last.number > first && to === last.from ? last.number - 1 : last.number // A selection that ends at a line's start is not of that line.
  return Array.from({ length: end - first + 1 }, (_, index) => first + index)
}
export function reshape(state: EditorState, shape: NoteShape): TransactionSpec {
  const numbers = touched(state), lines = [...state.field(heldField).lines], all = numbers.every(number => shapeOf(lines[number - 1]!) === shape && lines[number - 1]!.kind !== 'divider')
  const to: NoteShape = all && shape !== 'body' ? 'body' : shape, fence = newFence(), out: [number, NoteLine][] = []
  for (const number of numbers) {
    const now = lines[number - 1]!
    if (now.kind === 'divider' && to !== 'body') continue
    const depth = listed(now) ? now.depth! : 0, list = ['bullet', 'dash', 'number', 'check'].includes(to)
    const next = to === 'mono' ? { ...codeLine(fence), end: now.end }
      : noteLine(to === 'number' ? indented(depth, `${numberAfter(lines, number - 1, depth)}. `) : list ? indented(depth, marks[to]!) : marks[to]!, now.end)
    lines[number - 1] = next; out.push([number, next])
  }
  // A line of code has no looks.
  const bare = to === 'mono' ? numbers.map(number => state.doc.line(number)).filter(each => each.length).map(each => setBits.of({ from: each.from, to: each.to, bits: 0 })) : []
  return words('input.shape', { effects: [setLines.of(out), ...bare], annotations: isolateHistory.of('full') })
}

export const lookNow = (state: EditorState): number => {
  const { from, to, empty } = state.selection.main
  if (empty) return state.field(chosenLook) ?? lookOf(state.field(heldField), state.doc, from, from)
  let bits = 31, letter = false; const held = state.field(heldField), text = state.sliceDoc(from, to)
  for (let at = 0; at < text.length && bits; at++) if (!/\s/.test(text[at]!)) { letter = true; bits &= bitsAt(held.pieces, from + at) }
  return letter ? bits : 0
}
export function toggleLook(state: EditorState, style: 'bold' | 'italic' | 'underline' | 'strike'): TransactionSpec {
  const bit = noteBits[style], now = lookNow(state), { from, to, empty } = state.selection.main
  if (empty) return { effects: line(state, caretLine(state).number).fence ? [] : [setLook.of(now ^ bit)] }
  const on = !(now & bit), held = state.field(heldField), effects: StateEffect<unknown>[] = [], lines: [number, NoteLine][] = []
  for (const number of touched(state)) {
    const at = state.doc.line(number), start = Math.max(from, at.from), end = Math.min(to, at.to)
    if (line(state, number).fence || start >= end) continue
    lines.push([number, changedLine(line(state, number), true)])
    for (const piece of paint(held.pieces, start, end, bits => (on ? bits | bit : bits & ~bit) || 32)) {
      const a = Math.max(piece.from, start), b = Math.min(piece.to, end)
      if (a < b) effects.push(setBits.of({ from: a, to: b, bits: piece.bits & 31 }))
    }
  }
  return words('input.look', { effects: [setLines.of(lines), ...effects], annotations: isolateHistory.of('full') })
}

// The list's next line: the same mark, one number on, not ticked.
const following = (value: NoteLine): NoteLine => {
  if (value.kind === 'check') return noteLine(indented(value.depth!, '- [ ] '))
  if (value.kind === 'item') return noteLine(indented(value.depth!, value.list === 'number' ? `${Math.min(Number.parseInt(value.sign!, 10) + 1, 999_999_999)}. ` : value.list === 'bullet' ? '- ' : '* '))
  return value.kind === 'quote' ? noteLine('> ') : noteLine('')
}
export function newLine(state: EditorState): TransactionSpec {
  const { from, to, empty } = state.selection.main, at = state.doc.lineAt(from), now = line(state, at.number)
  if (empty && !at.length) {
    if (listed(now)) return now.depth ? deeper(state, -1)! : words('input', { effects: setLines.of([[at.number, noteLine('', now.end)]]) })
    if (now.kind === 'quote') return words('input', { effects: setLines.of([[at.number, noteLine('', now.end)]]) })
    // An empty last line of a code block ends it.
    const lines = state.field(heldField).lines
    if (now.fence && lines[at.number - 2]?.fence === now.fence && lines[at.number]?.fence !== now.fence) return words('input', { effects: setLines.of([[at.number, noteLine('', now.end)]]) })
  }
  if (empty && now.kind === 'text' && at.text.trim() === '```') {
    return words('input', { changes: { from: at.from, to: at.to }, selection: { anchor: at.from }, effects: setLines.of([[at.number, { ...codeLine(newFence()), end: now.end }]]) })
  }
  const look = now.fence ? 0 : state.field(chosenLook) ?? lookOf(state.field(heldField), state.doc, from, from), end = line(state, state.doc.lineAt(to).number).end
  const rest = empty ? now : { ...now, raw: null, end } // The line goes on without the words selected in it.
  const next = !now.fence && from > at.from && (listed(now) || now.kind === 'quote') ? [setLines.of([[at.number + 1, { ...following(now), end }]])]
    // Before an item's first word: an empty item above it.
    : !now.fence && from === at.from && (listed(now) || now.kind === 'quote') ? [setLines.of(now.kind === 'check' ? [[at.number, following(now)], [at.number + 1, rest]] : [[at.number, { ...now, raw: null, end: '\n' }], [at.number + 1, { ...following(now), end }]])] : []
  return words('input', { changes: { from, to, insert: '\n' }, selection: { anchor: from + 1 }, effects: [...next, ...(look ? [setLook.of(look)] : [])] })
}
// Backspace at a line's start takes its mark first; null when there is none and the key does what it does.
export function unmark(state: EditorState): TransactionSpec | null {
  const { head, empty } = state.selection.main, at = state.doc.lineAt(head), now = line(state, at.number)
  if (!empty || head !== at.from || now.kind === 'text') return null
  if (listed(now) && now.depth) return deeper(state, -1)
  return words('delete.backward', { effects: setLines.of([[at.number, noteLine('', now.end)]]) })
}
// Tab and Shift+Tab in a list; null elsewhere.
export function deeper(state: EditorState, by: 1 | -1): TransactionSpec | null {
  const lines = state.field(heldField).lines, out: [number, NoteLine][] = []
  let list = false; const next = [...lines]
  for (const number of touched(state)) {
    const now = lines[number - 1]!
    if (!listed(now)) continue
    list = true
    const depth = Math.min(3, Math.max(0, now.depth! + by))
    if (depth === now.depth) continue
    // In a list that counts, the number of its new place.
    const mark = now.list === 'number' && counted(lines, number - 1, now.depth!) ? `${numberAfter(next, number - 1, depth)}. ` : now.mark.trimStart()
    const moved = next[number - 1] = noteLine(indented(depth, mark), now.end); out.push([number, moved])
  }
  return !list ? null : words('input.indent', { effects: out.length ? [setLines.of(out)] : [] })
}
// A box pressed: its one mark turns, the rest of the line as it came (contracts/notes-format.md §3-6).
export function tick(state: EditorState, number: number): TransactionSpec | null {
  const now = number <= state.doc.lines ? line(state, number) : null
  if (now?.kind !== 'check') return null
  const at = now.mark.indexOf('[') + 1, turn = (text: string): string => text.slice(0, at) + (now.checked ? ' ' : 'x') + text.slice(at + 1)
  return { userEvent: 'input.tick', annotations: isolateHistory.of('full'), effects: setLines.of([[number, { ...now, mark: turn(now.mark), raw: now.raw === null ? null : turn(now.raw), checked: !now.checked }]]) }
}

// §7-17: a line as it is read outside a note — in a chat, in another app.
function said(value: NoteLine, text: string): string {
  switch (value.kind) {
    case 'check': return `${'  '.repeat(value.depth!)}${value.checked ? '☑' : '☐'} ${text}`
    case 'item': return `${'  '.repeat(value.depth!)}${value.sign} ${text}`
    case 'quote': return `> ${text}`
    case 'divider': return '———'
    default: return text
  }
}
// What is copied: the words as they are read, and for a note of ours the marks too.
export function copied(state: EditorState): { text: string; note: string } | null {
  const { from, to, empty } = state.selection.main
  if (empty) return null
  const held = state.field(heldField), first = state.doc.lineAt(from), last = state.doc.lineAt(to), lines = held.lines.slice(first.number - 1, last.number)
  // A part of a line is its words.
  if (from > first.from || (first.number === last.number && lines[0]!.kind !== 'divider')) lines[0] = lines[0]!.fence ? codeLine(newFence()) : noteLine('')
  const page: NotePage = { text: state.sliceDoc(from, to), lines: lines.map(value => value.kind === 'divider' ? value : { ...value, raw: null }),
    pieces: held.pieces.filter(piece => piece.to > from && piece.from < to).map(piece => ({ from: Math.max(piece.from, from) - from, to: Math.min(piece.to, to) - from, bits: piece.bits })) }
  // One line of code is its words.
  const code = page.lines.every(value => value.fence)
  return { text: page.text.split('\n').map((text, index) => said(page.lines[index]!, text)).join('\n'), note: code && page.lines.length === 1 ? page.text : writeNotePage(page) }
}
// A whole note as it is read, one still in the list too.
export const wholeWords = (state: EditorState): string => { const page = notePage(state); return page.text.split('\n').map((text, index) => said(page.lines[index]!, text)).join('\n') }
export const readWords = (body: string): string => wholeWords(openNoteText(body, []))
// Words put in, read as a note's: marks in them are marks, and in a code block they are code.
export function inserted(state: EditorState, source: string, at: { from: number; to: number } = state.selection.main, event = 'input.paste'): TransactionSpec {
  const clean = source.replace(/\r\n?|\u2028|\u2029/g, '\n'), start = state.doc.lineAt(at.from), stop = state.doc.lineAt(at.to), target = line(state, start.number)
  if (target.fence) return words(event, { changes: { from: at.from, to: at.to, insert: clean }, selection: { anchor: at.from + clean.length } })
  let page = readNotePage(clean)
  const before = at.from > start.from, after = at.to < stop.to, alone = (value: NoteLine): boolean => value.kind === 'divider' || value.kind === 'code'
  // A divider or code stands in lines of its own.
  if (before && alone(page.lines[0]!)) page = { text: `\n${page.text}`, lines: [noteLine(''), ...page.lines], pieces: page.pieces.map(piece => ({ ...piece, from: piece.from + 1, to: piece.to + 1 })) }
  if (after && alone(page.lines[page.lines.length - 1]!)) page = { ...page, text: `${page.text}\n`, lines: [...page.lines, noteLine('')] }
  const count = page.lines.length, texts = page.text.split('\n'), out: [number, NoteLine][] = []
  page.lines.forEach((value, index) => {
    const first = index === 0, last = index === count - 1
    if (first && (before || (value.kind === 'text' && (count === 1 || target.kind !== 'text')))) return
    if (last && !first && after && value.kind === 'text') return
    const whole = !(first && before) && !(last && after)
    out.push([start.number + index, { ...(whole ? value : changedLine(value, texts[index] !== '')), end: value.end || '\n' }])
  })
  return words(event, { changes: { from: at.from, to: at.to, insert: page.text }, selection: EditorSelection.cursor(at.from + page.text.length),
    effects: [...(out.length ? [setLines.of(out)] : []), ...page.pieces.map(piece => setBits.of({ from: at.from + piece.from, to: at.from + piece.to, bits: piece.bits }))] })
}

export function divider(state: EditorState): TransactionSpec {
  const at = caretLine(state)
  return inserted(state, at.length ? '\n---\n' : '---\n', { from: at.to, to: at.to }, 'input.shape')
}

// The first line goes up into the title, or a part of the title comes down as the first line.
export function intoTitle(state: EditorState, title: string, max: number): TransactionSpec | null {
  const first = state.doc.line(1), joined = title + first.text
  if (joined.length > max || (state.doc.lines === 1 && !first.length)) return null
  return words('delete.backward', { changes: { from: 0, to: Math.min(first.to + 1, state.doc.length) }, effects: first.length ? titleStep.of({ from: title, to: joined }) : [], annotations: isolateHistory.of('full') })
}
export function fromTitle(state: EditorState, title: string, at: number): TransactionSpec {
  const rest = title.slice(at)
  return words('input', { changes: { from: 0, insert: `${rest}\n` }, selection: { anchor: 0 }, effects: [setLines.of([[1, noteLine('')]]), ...(rest ? [titleStep.of({ from: title, to: title.slice(0, at) })] : [])], annotations: isolateHistory.of('full') })
}
