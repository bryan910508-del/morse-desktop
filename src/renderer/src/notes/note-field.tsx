import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react'
import { type ChangeSet, EditorState, Prec, type Range, type TransactionSpec } from '@codemirror/state'
import { Decoration, EditorView, keymap, placeholder, ViewPlugin, WidgetType, type Command, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { historyKeymap, standardKeymap } from '@codemirror/commands'
import { closeSearchPanel, findNext, findPrevious, openSearchPanel, search, SearchQuery, setSearchQuery } from '@codemirror/search'
import { openLink } from '../app/links'
import { controller } from '../app/ui'
import { findTextLinks, linkTarget } from '../../../shared/text-links'
import { noteBits, noteStyles, type NoteLine } from '../../../shared/note-page'
import { copied, deeper, divider, fromTitle, heldNote, inserted, intoTitle, lookNow, newLine, noteBody, noteText, openNoteText, reshape, settled, settling, shapeOf, tick, titleAfter, titleStep, toggleLook, unmark, type NoteShape, wholeWords } from './note-text'
import { tr } from '../../../shared/i18n'

// #1148 (contracts/1148-notes-like-memo.md §2): the text of a note, written as it looks. CodeMirror 6 holds the words (note-text.ts); this draws the lines and
// the looks, and takes the keys. Its page scrolls in the one around it, under the date and the title.
export interface NoteCaret { shape: NoteShape; look: number }
export interface NoteFieldHandle {
  focus(at: number | 'start' | 'end'): void
  // Where the caret is, while it is in the text.
  caret(): number | null
  // The rest of the title, cut where the caret stood, comes down as the first line.
  open(title: string, at: number): void
  shape(to: NoteShape): void
  look(style: 'bold' | 'italic' | 'underline' | 'strike'): void
  deeper(by: 1 | -1): void
  divide(): void
  now(): NoteCaret
  words(): string
  find(text: string): { count: number; at: number }
  step(by: 1 | -1): { count: number; at: number }
  endFind(): void
}
interface Props {
  accountUid: string; text: string; onFocus?(): void
  // `now`: a box was pressed — it goes at once.
  onChange(body: string, now: boolean): void
  // The title as it is, its new words after a line went between it and the text, and the caret back into it.
  title: string; titleMax: number; onTitle(title: string): void; onLeave(at?: number): void
  onCaret(caret: NoteCaret): void
}

const ownType = 'application/x-morse-note'
class Box extends WidgetType {
  constructor(readonly checked: boolean) { super() }
  eq(other: Box): boolean { return other.checked === this.checked }
  toDOM(): HTMLElement {
    const box = document.createElement('button')
    box.type = 'button'; box.className = 'note-tick'; box.tabIndex = -1
    box.setAttribute('role', 'checkbox'); box.setAttribute('aria-checked', String(this.checked)); box.setAttribute('aria-label', tr('완료'))
    return box
  }
  ignoreEvent(): boolean { return false }
}
const boxes = [false, true].map(checked => Decoration.widget({ widget: new Box(checked), side: -1 }))
const looks = Array.from({ length: 32 }, (_, bits) => Decoration.mark({ class: noteStyles.filter(style => bits & noteBits[style]).map(style => `note-${style}`).join(' ') }))
const lineLook = (line: NoteLine, lines: readonly NoteLine[], index: number): Decoration => {
  const deep: Record<string, string> = line.depth ? { style: `--note-depth: ${line.depth}` } : {}
  switch (line.kind) {
    case 'heading': return Decoration.line({ class: `note-heading level-${line.level}`, attributes: { role: 'heading', 'aria-level': String(line.level! + 1) } })
    case 'check': return Decoration.line({ class: `note-check${line.checked ? ' done' : ''}`, attributes: deep })
    case 'item': return Decoration.line({ class: 'note-item', attributes: { ...deep, 'data-sign': line.sign! } })
    case 'code': return Decoration.line({ class: `note-code${lines[index - 1]?.fence === line.fence ? '' : ' first'}${lines[index + 1]?.fence === line.fence ? '' : ' last'}`, attributes: { spellcheck: 'false' } })
    default: return Decoration.line({ class: `note-${line.kind}` })
  }
}
function drawn(view: EditorView): DecorationSet {
  const { lines, pieces } = heldNote(view.state), out: Range<Decoration>[] = [], doc = view.state.doc
  for (const { from, to } of view.visibleRanges) {
    for (let at = from; at <= to;) {
      const line = doc.lineAt(at), what = lines[line.number - 1]!
      if (what.kind !== 'text') out.push(lineLook(what, lines, line.number - 1).range(line.from))
      if (what.kind === 'check') out.push(boxes[Number(what.checked)]!.range(line.from))
      if (!what.fence) for (const link of findTextLinks(line.text)) {
        const start = line.from + link.start, end = line.from + link.end
        if (link.kind === 'url' && !pieces.some(piece => piece.bits & noteBits.code && piece.from < end && piece.to > start)) out.push(Decoration.mark({ class: 'note-link', attributes: { 'data-link': linkTarget(link) } }).range(start, end))
      }
      at = line.to + 1
    }
    for (const piece of pieces) if (piece.from < to && piece.to > from) out.push(looks[piece.bits]!.range(piece.from, piece.to))
  }
  return Decoration.set(out, true)
}
const drawing = ViewPlugin.fromClass(class {
  shown: DecorationSet
  constructor(view: EditorView) { this.shown = drawn(view) }
  update(update: ViewUpdate): void { if (update.docChanged || update.viewportChanged || heldNote(update.startState) !== heldNote(update.state)) this.shown = drawn(update.view) }
}, { decorations: plugin => plugin.shown })

const doing = (make: (state: EditorState) => TransactionSpec | null): Command => view => { const spec = make(view.state); if (spec) view.dispatch(spec); return Boolean(spec) }
const finder = search({ top: true, createPanel: () => { const dom = document.createElement('div'); dom.hidden = true; return { dom, top: true } }, scrollToMatch: range => EditorView.scrollIntoView(range, { y: 'center' }) })

export const NoteField = forwardRef<NoteFieldHandle, Props>(function NoteField(props, ref) {
  const holder = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null), latest = useRef(props)
  latest.current = props
  // The body as last given or told of.
  const told = useRef(props.text), wait = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const restart = useRef<(body: string, caret: number) => void>(() => {}), currentQuery = useRef<SearchQuery | null>(null)

  useLayoutEffect(() => {
    // What was typed is made to look as it will read (note-text.ts settled), but never while a letter is being put together (한글): that would break it off.
    // `waiting`: a mark typed becomes one when the caret leaves its line; else moving the caret changes nothing, and steps forward stay.
    let waiting = false, unread = false
    const settle = (editor: EditorView, changes?: ChangeSet): void => {
      if (editor.composing) { unread = true; return }
      const next = settled(editor.state, waiting || unread ? undefined : changes)
      unread = false
      waiting = next === 'later'
      if (next && next !== 'later') editor.dispatch(next)
    }
    const tell = (editor: EditorView, now: boolean): void => {
      const body = noteBody(editor.state)
      if (body !== told.current || now) { told.current = body; latest.current.onChange(body, now) }
    }
    const caretNow = (state: EditorState): NoteCaret => ({ shape: shapeOf(heldNote(state).lines[state.doc.lineAt(state.selection.main.head).number - 1]!), look: lookNow(state) })
    const link = (target: EventTarget | null): string | null => (target as Element | null)?.closest?.('[data-link]')?.getAttribute('data-link') ?? null
    let saidFull = -Infinity
    // A link is pressed while the text is not being written in, or with ⌘/Ctrl: then it opens and the caret stays where it was.
    let pressed: string | null = null
    const put = (editor: EditorView, data: DataTransfer | null, at?: { from: number; to: number }, event?: string): boolean => {
      const own = data?.getData(ownType), text = own || data?.getData('text/plain')
      if (text) editor.dispatch(inserted(editor.state, text, at, event))
      return true // Pictures and files have no place in a note yet.
    }
    const take = (editor: EditorView, data: DataTransfer | null): boolean => {
      const what = copied(editor.state)
      if (!what || !data) return false
      data.clearData(); data.setData('text/plain', what.text); data.setData(ownType, what.note)
      return true
    }
    const extensions = [
      noteText(() => { const now = performance.now(); if (now - saidFull > 3000) controller.toast(tr('노트에는 12만 자까지 담을 수 있어요')); saidFull = now }), drawing, finder, EditorView.lineWrapping, placeholder(tr('내용을 입력하세요')),
      EditorView.contentAttributes.of({ 'aria-label': tr('노트 내용'), spellcheck: 'true' }),
      Prec.high(keymap.of([
        { key: 'Enter', run: doing(newLine), shift: doing(newLine) },
        { key: 'Backspace', run: editor => {
          const { state } = editor, { main } = state.selection
          if (doing(unmark)(editor)) return true
          if (!main.empty || main.head !== 0) return false
          const { title, titleMax } = latest.current, up = intoTitle(state, title, titleMax)
          if (up) editor.dispatch(up)
          latest.current.onLeave(title.length); return true
        } },
        { key: 'Tab', run: doing(state => deeper(state, 1)), shift: doing(state => deeper(state, -1)) },
        { key: 'ArrowUp', run: editor => {
          const { main } = editor.state.selection
          if (!main.empty || editor.moveVertically(main, false).head !== main.head && editor.state.doc.lineAt(main.head).number > 1) return false
          const here = editor.coordsAtPos(main.head), top = editor.coordsAtPos(0)
          if (editor.state.doc.lineAt(main.head).number > 1 || !here || !top || here.top - top.top > 6) return false
          latest.current.onLeave(); return true
        } },
        ...(['bold', 'italic', 'underline'] as const).map((style, index) => ({ key: `Mod-${'biu'[index]}`, preventDefault: true, run: doing(state => toggleLook(state, style)) })),
        { key: 'Mod-Shift-x', preventDefault: true, run: doing(state => toggleLook(state, 'strike')) },
        ...([['t', 'title'], ['h', 'heading'], ['j', 'sub'], ['b', 'body'], ['l', 'check']] as const).map(([key, shape]) => ({ key: `Mod-Shift-${key}`, preventDefault: true, run: doing(state => reshape(state, shape)) }))
      ])),
      keymap.of([...historyKeymap, ...standardKeymap]),
      EditorView.domEventHandlers({
        focus: () => { latest.current.onFocus?.(); return false },
        compositionend: (_event, editor) => { clearTimeout(wait.current); wait.current = setTimeout(() => { if (view.current === editor) settle(editor) }, 60); return false },
        paste: (event, editor) => put(editor, event.clipboardData),
        copy: (event, editor) => take(editor, event.clipboardData),
        cut: (event, editor) => { if (!take(editor, event.clipboardData)) return false; editor.dispatch(editor.state.replaceSelection(''), { userEvent: 'delete.cut', scrollIntoView: true }); return true },
        dragstart: (event, editor) => { if (event.dataTransfer) take(editor, event.dataTransfer); return false },
        drop: (event, editor) => {
          const data = event.dataTransfer, at = editor.posAtCoords({ x: event.clientX, y: event.clientY }), { main } = editor.state.selection
          event.preventDefault()
          if (!data || at === null || data.files.length) return true
          const mine = editor.contentDOM.contains(document.activeElement ?? null) && Boolean(data.getData(ownType)) && !main.empty && !event.altKey && data.getData('text/plain') === copied(editor.state)?.text
          if (mine && at >= main.from && at <= main.to) return true
          let place = at
          if (mine) { const gone = editor.state.update({ changes: { from: main.from, to: main.to }, userEvent: 'move.drop' }); place = gone.changes.mapPos(at); editor.dispatch(gone) }
          put(editor, data, { from: place, to: place }, 'move.drop'); editor.focus()
          return true
        },
        mousedown: (event, editor) => {
          const box = (event.target as Element).closest?.('.note-tick')
          if (box) { event.preventDefault(); if (event.button === 0) { const turn = tick(editor.state, editor.state.doc.lineAt(editor.posAtDOM(box)).number); if (turn) editor.dispatch(turn) } return true }
          const target = event.button === 0 && (!editor.hasFocus || event.metaKey || event.ctrlKey) ? link(event.target) : null
          pressed = target
          if (target) event.preventDefault()
          return Boolean(target)
        },
        click: event => {
          const target = pressed && link(event.target) === pressed ? pressed : null
          pressed = null
          if (target) void openLink(latest.current.accountUid, target, undefined, event.metaKey || event.ctrlKey)
          return Boolean(target)
        }
      }),
      EditorView.updateListener.of(update => {
        for (const transaction of update.transactions) for (const effect of transaction.effects) if (effect.is(titleStep)) {
          const { title, left } = titleAfter(latest.current.title, effect.value, latest.current.titleMax)
          if (title !== latest.current.title) latest.current.onTitle(title)
          if (left) update.view.dispatch({ changes: { from: 0, insert: `${left}\n` } })
        }
        if (update.view.state !== update.state) return
        const mine = update.transactions.some(each => each.annotation(settling) || each.isUserEvent('undo') || each.isUserEvent('redo'))
        const changed = update.docChanged || heldNote(update.startState) !== heldNote(update.state)
        if (!mine && (changed || (update.selectionSet && waiting))) settle(update.view, update.docChanged ? update.changes : undefined)
        else if (mine && changed) unread = true
        if (update.view.state !== update.state) return // Settled just now: told from there.
        tell(update.view, update.transactions.some(each => each.isUserEvent('input.tick')))
        latest.current.onCaret(caretNow(update.state))
      })
    ]
    const editor = new EditorView({ parent: holder.current!, state: openNoteText(told.current, extensions) })
    const start = (body: string, caret: number): void => { editor.setState(openNoteText(body, extensions, caret)) }
    view.current = editor; restart.current = start
    // With nothing selected there is nothing to copy or cut: CodeMirror would take the whole line.
    for (const kind of ['copy', 'cut'] as const) holder.current!.addEventListener(kind, event => { if (view.current?.state.selection.main.empty) event.stopPropagation() }, true)
    return () => { clearTimeout(wait.current); view.current = null; editor.destroy() }
  }, [])

  // Another device's text, or what was thrown away: the caret stays where it was.
  useLayoutEffect(() => {
    if (props.text === told.current || !view.current) return
    told.current = props.text; restart.current(props.text, view.current.state.selection.main.head)
  }, [props.text])

  useImperativeHandle(ref, () => {
    const run = (make: (state: EditorState) => TransactionSpec | null): void => { const editor = view.current; if (editor) { doing(make)(editor); editor.focus() } }
    const found = (): { count: number; at: number } => {
      const editor = view.current, query = editor && currentQuery.current
      if (!editor || !query?.valid) return { count: 0, at: 0 }
      let count = 0, at = 0; const here = editor.state.selection.main
      for (let cursor = query.getCursor(editor.state), next = cursor.next(); !next.done; next = cursor.next()) { count++; if (next.value.from === here.from && next.value.to === here.to) at = count }
      return { count, at }
    }
    return {
      focus: at => { const editor = view.current; if (!editor) return; const end = editor.state.doc.length; editor.focus(); editor.dispatch({ selection: { anchor: at === 'start' ? 0 : at === 'end' ? end : Math.min(at, end) }, scrollIntoView: at !== 'start' }) },
      caret: () => view.current?.hasFocus ? view.current.state.selection.main.head : null,
      open: (title, at) => run(state => fromTitle(state, title, at)),
      shape: to => run(state => reshape(state, to)), look: style => run(state => toggleLook(state, style)), deeper: by => run(state => deeper(state, by)), divide: () => run(divider),
      now: () => { const { state } = view.current!; return { shape: shapeOf(heldNote(state).lines[state.doc.lineAt(state.selection.main.head).number - 1]!), look: lookNow(state) } },
      words: () => view.current ? wholeWords(view.current.state) : '',
      find: text => {
        const editor = view.current; if (!editor) return { count: 0, at: 0 }
        const query = currentQuery.current = new SearchQuery({ search: text, literal: true })
        openSearchPanel(editor); editor.dispatch({ effects: setSearchQuery.of(query), selection: { anchor: editor.state.selection.main.from } })
        if (query.valid) findNext(editor)
        return found()
      },
      step: by => { const editor = view.current; if (editor && currentQuery.current?.valid) (by === 1 ? findNext : findPrevious)(editor); return found() },
      endFind: () => { const editor = view.current; currentQuery.current = null; if (editor) { closeSearchPanel(editor); editor.focus() } }
    }
  }, [])
  return <div ref={holder} className="note-page" />
})
