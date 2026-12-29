import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { openLink } from '../app/links'
import { noteRuns, parseNote, type NoteSpan } from '../../../shared/notes-markdown'
import { tr } from '../../../shared/i18n'

// B588 (D2) · notes format (contracts/notes-format.md §3): a note that is only read — one in «최근 삭제된 노트» — with its marks drawn and its links pressable,
// as a message bubble draws them (LinkedText). A note that can be written in is a NoteField.
export function NoteReadView({ accountUid, text }: { accountUid: string; text: string }) {
  return <div className="note-editor-text note-editor-read" tabIndex={0} role="textbox" aria-readonly="true" aria-multiline="true" aria-label={tr('노트 내용')}><NoteBlocks accountUid={accountUid} text={text} /></div>
}
// A box in a chat (#1172): whether it is done, by whom, and the press on it where it can be pressed; null leaves it as it is written.
export interface NoteBox { done: boolean; by?: string; toggle?: () => void }
export function NoteBlocks({ accountUid, text, box }: { accountUid: string; text: string; box?: (start: number) => NoteBox | null }) {
  const blocks = useMemo(() => parseNote(text), [text])
  const spans = (items: NoteSpan[]): ReactNode[] => items.flatMap((span, index) => noteRuns(span).map((part, at) => {
    const key = `${index}-${at}`
    // P2 gaps-85 L3 (click_handler_types.cpp:438): ⌘/Ctrl held opens without the question, as a message's link does.
    if (part.link) return <a key={key} className={`note-link ${look(span) ?? ''}`.trimEnd()} href={part.link} onClick={event => { event.preventDefault(); event.stopPropagation(); void openLink(accountUid, part.link!, undefined, event.metaKey || event.ctrlKey) }}>{part.text}</a>
    return <span key={key} className={look(span)}>{part.text}</span>
  }))
  return <>
    {blocks.map(block => {
      switch (block.kind) {
        case 'divider': return <hr key={block.start} className="note-divider" />
        case 'code': return <div key={block.start} className="note-code">
          {block.lines.map(line => <div key={line.start} className="note-line">{line.text}</div>)}
        </div>
        case 'heading': return <div key={block.start} className={`note-line note-heading level-${block.level}`} role="heading" aria-level={block.level + 1}>{spans(block.spans)}</div>
        case 'quote': return <div key={block.start} className="note-line note-quote">{spans(block.spans)}</div>
        case 'item': return <div key={block.start} className="note-line note-item" style={deep(block.depth)}>
          <span className="note-item-sign">{block.sign}</span><span className="note-check-text">{spans(block.spans)}</span>
        </div>
        case 'check': {
          const own = box?.(block.start) ?? null, done = own ? own.done : block.checked
          return <div key={block.start} className={`note-line note-check${done ? ' done' : ''}`} style={deep(block.depth)}>
            {own?.toggle ? <button type="button" className="note-tick" role="checkbox" aria-checked={done} aria-label={block.spans.map(span => span.text).join('') || tr('완료')} onClick={event => { event.stopPropagation(); own.toggle!() }} />
              : <span className="note-tick" role="checkbox" aria-checked={done} aria-disabled="true" aria-label={tr('완료')} />}
            <span className="note-check-text">{spans(block.spans)}</span>{done && own?.by && <small className="note-check-by ellipsis">{own.by}</small>}
          </div>
        }
        default: return <div key={block.start} className="note-line">{spans(block.spans)}</div>
      }
    })}
  </>
}

// What a piece looks like: its styles together (bold and struck at once), one class each.
const look = (span: NoteSpan): string | undefined => span.styles.length ? span.styles.map(style => `note-${style}`).join(' ') : undefined
// How far in a list's line stands (notes.css).
const deep = (depth: number): CSSProperties | undefined => depth ? { '--note-depth': depth } as CSSProperties : undefined
