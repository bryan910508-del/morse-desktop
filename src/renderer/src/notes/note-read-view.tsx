import { forwardRef, useMemo, type ReactNode } from 'react'
import { Square, SquareCheck } from 'lucide-react'
import { openLink } from '../app/links'
import { noteRuns, parseNote, type NoteSpan } from '../../../shared/notes-markdown'
import { tr } from '../../../shared/i18n'

// B588 (D2): a note that is not being edited is drawn as text with its links pressable, as a message bubble draws
// them (LinkedText): a link opens — Morse's own addresses inside the app, others in the browser — and a click anywhere
// else starts editing with the caret where it was clicked. A drag that selects text stays a selection.
// Notes format (review 12-03 15:3x, contracts/notes-format.md §3 · §7-3 (가)): the note's marks are drawn as iOS and
// Android draw them — a heading, checks whose box can be pressed (onToggle, the one mark), a divider, code — and every
// drawn piece carries its place in the stored text (data-start), so a click still puts the caret where it fell.
export const NoteReadView = forwardRef<HTMLDivElement, { accountUid: string; text: string; onEdit: (offset: number) => void; onToggle?: (mark: number) => void }>(
  function NoteReadView({ accountUid, text, onEdit, onToggle }, ref) {
    const blocks = useMemo(() => parseNote(text), [text])
    const spans = (items: NoteSpan[]): ReactNode[] => items.flatMap((span, index) => noteRuns(span).map((part, at) => {
      const key = `${index}-${at}`
      // P2 gaps-85 L3 (click_handler_types.cpp:438): ⌘/Ctrl held opens without the question, as a message's link does.
      if (part.link) return <a key={key} className="note-link" href={part.link} data-start={part.start} onClick={event => { event.preventDefault(); event.stopPropagation(); void openLink(accountUid, part.link!, undefined, event.metaKey || event.ctrlKey) }}>{part.text}</a>
      if (span.style === 'bold') return <strong key={key} data-start={part.start}>{part.text}</strong>
      if (span.style === 'italic') return <em key={key} data-start={part.start}>{part.text}</em>
      if (span.style === 'code') return <code key={key} className="note-code-inline" data-start={part.start}>{part.text}</code>
      return <span key={key} data-start={part.start}>{part.text}</span>
    }))
    return <div ref={ref} className="note-editor-text note-editor-read" tabIndex={0} role="textbox" aria-readonly="true" aria-multiline="true" aria-label={tr('노트 내용')}
      onClick={event => {
        if ((event.target as Element).closest?.('a.note-link')) return
        if ((event.target as Element).closest?.('.note-check-box')) return
        if (window.getSelection()?.isCollapsed === false) return
        onEdit(caretOffset(event.currentTarget, event.clientX, event.clientY) ?? text.length)
      }}
      onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) { event.preventDefault(); onEdit(text.length) } }}>
      {blocks.map(block => {
        switch (block.kind) {
          case 'divider': return <hr key={block.start} className="note-divider" data-start={block.start} />
          case 'code': return <div key={block.start} className="note-code" data-start={block.start}>
            {block.lines.map(line => <div key={line.start} className="note-line" data-start={line.start}>{line.text}</div>)}
          </div>
          case 'heading': return <div key={block.start} className="note-line note-heading" data-start={block.start}>{spans(block.spans)}</div>
          case 'check': return <div key={block.start} className={`note-line note-check${block.checked ? ' done' : ''}`} data-start={block.start}>
            <button type="button" className="note-check-box" role="checkbox" aria-checked={block.checked} aria-label={tr('완료')} disabled={!onToggle}
              onClick={event => { event.stopPropagation(); onToggle?.(block.mark) }}>{block.checked ? <SquareCheck size={18} /> : <Square size={18} />}</button>
            <span className="note-check-text">{spans(block.spans)}</span>
          </div>
          default: return <div key={block.start} className="note-line" data-start={block.start}>{spans(block.spans)}</div>
        }
      })}
    </div>
  })

// Where in the note's text a click fell: the caret position under the pointer, as a place in the stored text — the
// drawn piece under it says where it starts (data-start) and holds that text exactly, so the caret's offset inside it
// adds; a click beside the text (an empty line, a box, a divider) is that line's start.
export function caretOffset(container: HTMLElement, x: number, y: number): number | null {
  const document = container.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  let node: Node | null = null, offset = 0
  const position = document.caretPositionFromPoint?.(x, y)
  if (position) { node = position.offsetNode; offset = position.offset }
  else {
    const range = document.caretRangeFromPoint?.(x, y)
    if (range) { node = range.startContainer; offset = range.startOffset }
  }
  if (!node || !container.contains(node)) return null
  const text = node.nodeType === 3
  const holder = (text ? node.parentElement : node as Element)?.closest?.('[data-start]') as HTMLElement | null
  if (!holder || !container.contains(holder)) return null
  const start = Number(holder.dataset.start)
  if (!Number.isFinite(start)) return null
  return text && holder === node.parentElement ? start + offset : start
}
