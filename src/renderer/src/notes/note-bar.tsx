import { useEffect, useRef, useState, type RefObject } from 'react'
import { Bold, ChevronDown, ChevronUp, Code, Heading1, Heading2, Heading3, IndentDecrease, IndentIncrease, Italic, List, ListChecks, ListOrdered, Minus, Search, SeparatorHorizontal, Strikethrough, TextQuote, Type, Underline, X } from 'lucide-react'
import { composingKey } from '../../../shared/shortcuts'
import { noteBits } from '../../../shared/note-page'
import { popupMenu, type MenuEntry } from '../ui/popup-menu'
import type { NoteCaret, NoteFieldHandle } from './note-field'
import type { NoteShape } from './note-text'
import { tr } from '../../../shared/i18n'

// #1148 (contracts/1148-notes-like-memo.md §2): the bar over a note — «Aa» and the checklist; what a note cannot hold yet has no button.
type Field = RefObject<NoteFieldHandle | null>
const mac = navigator.platform.startsWith('Mac'), key = (letter: string, shift = false): string => mac ? `${shift ? '⇧' : ''}⌘${letter}` : `Ctrl+${shift ? 'Shift+' : ''}${letter}`
const lookRows = [['bold', tr('굵게'), Bold, key('B')], ['italic', tr('기울임'), Italic, key('I')], ['underline', tr('밑줄'), Underline, key('U')], ['strike', tr('취소선'), Strikethrough, key('X', true)]] as const

function Looks({ field }: { field: Field }) {
  const [look, setLook] = useState(() => field.current?.now().look ?? 0)
  return <div className="note-looks" role="group" aria-label={tr('글자 모양')}>
    {lookRows.map(([style, label, Icon, keys]) => <button key={style} type="button" className="icon-button" aria-label={label} title={`${label} ${keys}`} aria-pressed={Boolean(look & noteBits[style])}
      onMouseDown={event => event.preventDefault()} onClick={() => { field.current?.look(style); setLook(field.current?.now().look ?? 0) }}><Icon size={18} /></button>)}
  </div>
}

export function openNoteShapes(field: Field, point: { x: number; y: number }, onClose?: () => void): void {
  const now = field.current?.now().shape
  const row = (shape: NoteShape, label: string, Icon: typeof Bold, detail?: string): MenuEntry => ({ label, icon: <Icon size={18} />, detail: shape === now ? '✓' : detail, onSelect: () => field.current?.shape(shape) })
  const list = now === 'bullet' || now === 'dash' || now === 'number' || now === 'check'
  popupMenu.open(point, [
    row('title', tr('제목'), Heading1, key('T', true)), row('heading', tr('머리말'), Heading2, key('H', true)), row('sub', tr('부머리말'), Heading3, key('J', true)), row('body', tr('본문'), Type, key('B', true)), row('mono', tr('고정폭'), Code),
    'separator',
    row('bullet', tr('글머리표 목록'), List), row('dash', tr('대시 목록'), Minus), row('number', tr('번호 목록'), ListOrdered), row('quote', tr('인용'), TextQuote),
    { label: tr('구분선'), icon: <SeparatorHorizontal size={18} />, onSelect: () => field.current?.divide() },
    list && 'separator',
    list && { label: tr('들여쓰기'), icon: <IndentIncrease size={18} />, onSelect: () => field.current?.deeper(1) },
    list && { label: tr('내어쓰기'), icon: <IndentDecrease size={18} />, onSelect: () => field.current?.deeper(-1) }
  ], { header: <Looks field={field} />, onClose })
}

export function NoteTools({ field, caret, disabled }: { field: Field; caret: NoteCaret; disabled: boolean }) {
  // Blue tells that something is on: the menu is open, the line is a check.
  const [open, setOpen] = useState(false)
  return <div className="note-tools">
    <button className="icon-button note-aa" aria-label={tr('서식')} title={tr('서식')} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onMouseDown={event => event.preventDefault()}
      onClick={event => { const at = event.currentTarget.getBoundingClientRect(); openNoteShapes(field, { x: at.left, y: at.bottom + 4 }, () => setOpen(false)); setOpen(true) }}>Aa</button>
    <button className="icon-button" aria-label={tr('체크 목록')} title={`${tr('체크 목록')} ${key('L', true)}`} aria-pressed={caret.shape === 'check'} disabled={disabled} onMouseDown={event => event.preventDefault()} onClick={() => field.current?.shape('check')}><ListChecks size={20} /></button>
  </div>
}

// ⌘F in a note: its own words, not the chats'.
export function NoteFind({ field, close }: { field: Field; close(): void }) {
  const [text, setText] = useState(''), [found, setFound] = useState({ count: 0, at: 0 }), input = useRef<HTMLInputElement>(null)
  useEffect(() => { input.current?.focus(); const handle = field.current; return () => handle?.endFind() }, [])
  const step = (by: 1 | -1): void => { if (field.current) setFound(field.current.step(by)) }
  return <div className="note-find" role="search">
    <Search size={16} />
    <input ref={input} value={text} placeholder={tr('노트에서 찾기')} aria-label={tr('노트에서 찾기')} maxLength={200} onChange={event => { setText(event.target.value); if (field.current) setFound(field.current.find(event.target.value)) }}
      onKeyDown={event => {
        if (composingKey({ key: event.key, isComposing: event.nativeEvent.isComposing, keyCode: event.keyCode })) return
        if (event.key === 'Enter') { event.preventDefault(); step(event.shiftKey ? -1 : 1) }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close() }
      }} />
    <span className="note-find-count" role="status">{text.trim() && (found.count ? `${found.at}/${found.count}` : tr('찾은 글이 없어요'))}</span>
    <button className="icon-button small" aria-label={tr('이전 결과')} disabled={!found.count} onClick={() => step(-1)}><ChevronUp size={18} /></button>
    <button className="icon-button small" aria-label={tr('다음 결과')} disabled={!found.count} onClick={() => step(1)}><ChevronDown size={18} /></button>
    <button className="icon-button small" aria-label={tr('닫기')} onClick={close}><X size={18} /></button>
  </div>
}
