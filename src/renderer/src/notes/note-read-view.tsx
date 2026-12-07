import { forwardRef, useMemo } from 'react'
import { openLink } from '../app/links'
import { noteParts } from './note-links'
import { tr } from '../../../shared/i18n'

// B588 (D2): a note that is not being edited is drawn as text with its links pressable, as a message bubble draws
// them (LinkedText): a link opens — Morse's own addresses inside the app, others in the browser — and a click anywhere
// else starts editing with the caret where it was clicked. A drag that selects text stays a selection.
export const NoteReadView = forwardRef<HTMLDivElement, { accountUid: string; text: string; onEdit: (offset: number) => void }>(
  function NoteReadView({ accountUid, text, onEdit }, ref) {
    const parts = useMemo(() => noteParts(text), [text])
    return <div ref={ref} className="note-editor-text note-editor-read" tabIndex={0} role="textbox" aria-readonly="true" aria-multiline="true" aria-label={tr('노트 내용')}
      onClick={event => {
        if ((event.target as Element).closest?.('a.note-link')) return
        if (window.getSelection()?.isCollapsed === false) return
        onEdit(caretOffset(event.currentTarget, event.clientX, event.clientY) ?? text.length)
      }}
      onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) { event.preventDefault(); onEdit(text.length) } }}>
      {parts.map((part, index) => part.link
        ? <a key={index} className="note-link" href={part.link} onClick={event => { event.preventDefault(); event.stopPropagation(); void openLink(accountUid, part.link!) }}>{part.text}</a>
        : part.text)}
    </div>
  })

// Where in the note's text a click fell: the caret position under the pointer, counted as characters of the text
// before it — the read view holds the text exactly, links included, so that count is the textarea's offset.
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
  const before = document.createRange()
  before.setStart(container, 0)
  before.setEnd(node, offset)
  return before.toString().length
}
