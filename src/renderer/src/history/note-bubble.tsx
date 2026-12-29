import { useMemo } from 'react'
import type { ChatMessage } from '../../../shared/model'
import { checksDone, type MessageNote } from '../../../shared/note-message'
import { NoteBlocks } from '../notes/note-read-view'
import { checkNoteLine } from './message-overlay'
import { tr } from '../../../shared/i18n'

// #1172 (contracts/1172-note-to-chat.md §1): a note in a chat, drawn as it looks. A box in it is everyone's in the room; the one who did it is named beside it.
export function NoteBubble({ accountUid, message, note, pressable }: { accountUid: string; message: ChatMessage; note: MessageNote; pressable: boolean }) {
  // Where a line begins in the body, and its number as the server counts it.
  const lines = useMemo(() => {
    const starts = new Map<number, number>(); let start = 0
    const own = new Set(note.lines)
    note.body.split('\n').forEach((line, number) => { if (own.has(number)) starts.set(start, number); start += line.length + 1 })
    return starts
  }, [note.body, note.lines])
  return <div className={`bubble-note selectable${note.lines.length ? '' : ' plain'}`}>
    {note.title && <strong className="bubble-note-title">{note.title}</strong>}
    <div className="note-editor-read"><NoteBlocks accountUid={accountUid} text={note.body} box={start => {
      const line = lines.get(start)
      if (line === undefined) return null
      const uid = note.checks[String(line)], done = Boolean(uid)
      return { done, by: uid === accountUid ? tr('나') : uid ? note.names?.[uid] : undefined, ...(pressable ? { toggle: () => { void checkNoteLine(accountUid, message, line, !done) } } : {}) }
    }} /></div>
    {note.lines.length > 0 && <div className="bubble-note-count">{tr('{0}개 중 {1}개 완료', [note.lines.length, checksDone(note)])}</div>}
  </div>
}
