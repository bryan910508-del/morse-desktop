import type { ChatMessage } from './model'
import { parseNote } from './notes-markdown'
import { tr } from './i18n'

// #1172 (contracts/1172-note-to-chat.md, the three apps): a note sent to a chat is an ordinary text whose words are the note as anybody reads it, with the
// note itself beside them: its title, its body with its marks, and the numbers of the lines that can be checked. An app from before reads the words. Which
// lines are done, and by whom, is the server's alone (`checks`); a box in the body says nothing. Telegram keeps a list's items and its completions apart too
// (TelegramMediaTodo). It is a copy: the note's id, folder and dates are not sent, and the note is not touched.
export interface NoteFields { title: string; body: string; lines: number[] }
// `names`: what those who did a line are called in this room; one who is not known there has none (§5).
export interface MessageNote extends NoteFields { checks: Record<string, string>; names?: Record<string, string> }
export interface NoteWire { noteTitle?: string; noteBody?: string; noteLines?: number[] }
export const noteTitleMax = 200, noteBodyMostSent = 10_000, noteLinesMax = 100
// The server's own test of a line that can be checked (morse-note-message.js BOX).
const box = /^( *- \[)([ xX])(\] )/

// What of a note goes beside its words; null where it is more than a message carries, and then its words go alone.
export function noteToSend(title: string, body: string): NoteFields | null {
  const flat = body.replace(/\r\n|\r|\u2028/g, '\n'), name = title.replace(/\s+/g, ' ').trim()
  if (!flat.trim() || flat.length > noteBodyMostSent || name.length > noteTitleMax) return null
  // A box inside a block of code is its text.
  const starts = new Set(parseNote(flat).filter(block => block.kind === 'check').map(block => block.start)), lines: number[] = []
  let start = 0
  flat.split('\n').forEach((line, number) => { if (starts.has(start) && box.test(line)) lines.push(number); start += line.length + 1 })
  return lines.length > noteLinesMax ? null : { title: name, body: flat, lines }
}

// As the server takes it (morse-note-message.js noteOf); anything else is no note, and its message is its words.
export function noteFields(title: unknown, body: unknown, lines: unknown): NoteFields | null {
  if (typeof body !== 'string' || !body || body.length > noteBodyMostSent || body.includes('\r')) return null
  const name = title === undefined || title === null ? '' : title, numbers = lines === undefined || lines === null ? [] : lines
  if (typeof name !== 'string' || name.length > noteTitleMax || /[\r\n]/.test(name) || !Array.isArray(numbers) || numbers.length > noteLinesMax) return null
  const rows = body.split('\n')
  return numbers.every((line, at) => Number.isInteger(line) && (at === 0 || line > numbers[at - 1]) && box.test(rows[line as number] ?? '')) ? { title: name, body, lines: [...numbers] as number[] } : null
}
export function noteWire(note: NoteFields | null | undefined): NoteWire {
  const own = note && noteFields(note.title, note.body, note.lines)
  return own ? { noteTitle: own.title, noteBody: own.body, ...(own.lines.length ? { noteLines: own.lines } : {}) } : {}
}
// What a window hands over with a text to send: a note's title and body; its lines are told apart here.
export function sentNote(raw: unknown): NoteFields | undefined {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return typeof value.title === 'string' && typeof value.body === 'string' && value.body.length <= noteBodyMostSent * 2 ? noteToSend(value.title, value.body) ?? undefined : undefined
}
// A message on its way: what was done in the note is done by its sender, as the server will write it.
export function noteOfWire(wire: NoteWire, sender: string): { note?: MessageNote } {
  const own = noteFields(wire.noteTitle, wire.noteBody, wire.noteLines)
  return own ? { note: { ...own, checks: doneInBody(own, sender) } } : {}
}
function doneInBody(note: NoteFields, uid: string): Record<string, string> {
  const rows = note.body.split('\n')
  return Object.fromEntries(note.lines.filter(line => box.exec(rows[line]!)![2] !== ' ').map(line => [String(line), uid]))
}
// Only names of lines that can be checked, each with someone's id.
export function noteChecksOf(note: NoteFields, raw: Record<string, unknown>): Record<string, string> {
  return Object.fromEntries(note.lines.flatMap(line => { const uid = raw[String(line)]; return typeof uid === 'string' && uid && uid.length <= 160 ? [[String(line), uid]] : [] }))
}

// What this account pressed and the server does not show yet, or shows this account alone (senderOnly/checks_…): a line done by someone already keeps
// that person's name, one done here is this account's, one undone has none (§4 · §11).
export function checksOver(checks: Record<string, string>, mine: Readonly<Record<string, boolean>>, uid: string): Record<string, string> {
  const over = { ...checks }
  for (const [line, done] of Object.entries(mine)) if (!done) delete over[line]; else over[line] ??= uid
  return over
}
export function namedNote(note: MessageNote, nameOf: (uid: string) => string): MessageNote {
  const names = Object.fromEntries([...new Set(Object.values(note.checks))].flatMap(uid => { const name = nameOf(uid); return name ? [[uid, name]] : [] }))
  return Object.keys(names).length ? { ...note, names } : note
}
// Lines and what they are to be, as the server takes them (§3): a line's own number, up to a hundred at once.
export function noteCheckSelection(raw: unknown): Record<string, boolean> {
  const entries = raw && typeof raw === 'object' && !Array.isArray(raw) ? Object.entries(raw as Record<string, unknown>) : []
  if (!entries.length || entries.length > noteLinesMax || entries.some(([line, done]) => !/^(0|[1-9]\d{0,4})$/.test(line) || typeof done !== 'boolean')) throw new Error(tr('메시지를 다시 선택해 주세요.'))
  return Object.fromEntries(entries.sort(([a], [b]) => Number(a) - Number(b))) as Record<string, boolean>
}
// Whether the message says all of it already.
export const checksStand = (checks: Readonly<Record<string, string>>, wanted: Readonly<Record<string, boolean>>): boolean => Object.entries(wanted).every(([line, done]) => Boolean(checks[line]) === done)
export const checksDone = (note: MessageNote): number => note.lines.filter(line => note.checks[String(line)]).length

type Words = Pick<ChatMessage, 'kind' | 'note'> & Partial<Pick<ChatMessage, 'encrypted' | 'system'>>
export const noteOf = (message: Words): MessageNote | null => message.kind === 'text' && message.note && !message.encrypted && !message.system ? message.note : null
