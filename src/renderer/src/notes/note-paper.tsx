import type { KeyboardEvent, ReactNode, RefObject } from 'react'
import type { NoteText } from '../../../shared/space-note-text-save'
import { composingKey } from '../../../shared/shortcuts'
import { tr } from '../../../shared/i18n'
import { NoteField, type NoteCaret, type NoteFieldHandle } from './note-field'

export const noteTitleMax = 200
export interface NotePaper {
  accountUid: string; title: string; body: string
  // What the fields hold, a moment ahead of what is drawn.
  latest: RefObject<NoteText>
  heading: RefObject<HTMLInputElement | null>; field: RefObject<NoteFieldHandle | null>
  date?: ReactNode
  begin?(): void
  change(next: Partial<NoteText>): void
  write(next: string, now: boolean): void
  caret(next: NoteCaret): void
}
// #1148: one page — the date, the title, and the text written as it looks (note-field.tsx). A note's own (note-editor.tsx) and a new one's (new-note.tsx).
export function notePaper({ accountUid, title, body, latest, heading, field, date, begin, change, write, caret }: NotePaper): ReactNode {
  // Return in the title takes what is after the caret down to the text; the arrow down goes there.
  function titleKey(event: KeyboardEvent<HTMLInputElement>): void {
    if (composingKey({ key: event.key, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return
    const { selectionStart, selectionEnd, value } = event.currentTarget, at = selectionStart ?? value.length
    if (event.key === 'ArrowDown' && !event.shiftKey) { event.preventDefault(); field.current?.focus('start') }
    if (event.key !== 'Enter') return
    event.preventDefault()
    if (selectionEnd === at && at === value.length && !latest.current.body) field.current?.focus('start')
    else field.current?.open(value, at)
  }
  // After the title's own words have changed, where a line came up into them.
  const toTitle = (at?: number): void => titleCaret(heading, at)
  return <div className="note-editor-body" onMouseDown={event => { if (event.target === event.currentTarget && event.button === 0) { event.preventDefault(); field.current?.focus('end') } }}>
    {date}
    <input ref={heading} className="note-editor-title" value={title} maxLength={noteTitleMax} placeholder={tr('제목')} aria-label={tr('노트 제목')} onFocus={begin} onKeyDown={titleKey} onChange={event => change({ title: event.target.value })} />
    <NoteField ref={field} accountUid={accountUid} text={body} onFocus={begin} onChange={write} title={title} titleMax={noteTitleMax} onTitle={next => change({ title: next })} onLeave={toTitle} onCaret={caret} />
  </div>
}
export function titleCaret(heading: RefObject<HTMLInputElement | null>, at?: number): void {
  const input = heading.current
  if (input) requestAnimationFrame(() => { input.focus(); const place = at ?? input.value.length; input.setSelectionRange(place, place) })
}
export const noteWords = (title: string, words: string): string => [title.trim(), words].filter(part => part.trim()).join('\n')
export const pageWords = (title: string, field: RefObject<NoteFieldHandle | null>): string => noteWords(title, field.current?.words() ?? '')
