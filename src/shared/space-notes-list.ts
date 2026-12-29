import { comparePosition, positionMilliseconds, type MessagePosition } from './model'
import type { SpaceNoteRow } from './space-notes'

// #1148 (contracts/1148-notes-like-memo.md §1): the notes under the time they belong to — today, yesterday, the last 7 and 30 days, then the months of this
// year, then the years — with the pinned ones first; by when they were written, by when they were made, or by their names.
export type NoteOrder = 'updated' | 'created' | 'title'
export type NoteGroupName = 'pinned' | 'today' | 'yesterday' | 'week' | 'month' | { month: number } | { year: number } | null
export interface NoteGroup<T> { key: string; name: NoteGroupName; rows: T[] }
type Row = Pick<SpaceNoteRow, 'id' | 'title' | 'preview' | 'updated' | 'created' | 'pinned'>

// What a note is called where it has no name of its own.
export const noteName = (row: Pick<SpaceNoteRow, 'title' | 'preview'>): string => row.title.trim() || row.preview.trim()
export const noteTime = (row: Pick<SpaceNoteRow, 'updated' | 'created'>, order: NoteOrder): MessagePosition => order === 'created' && row.created ? row.created : row.updated

function belongs(at: number, now: number): NoteGroupName {
  const day = (back: number): number => { const date = new Date(now); date.setHours(0, 0, 0, 0); date.setDate(date.getDate() - back); return date.getTime() }
  if (at >= day(0)) return 'today'
  if (at >= day(1)) return 'yesterday'
  if (at >= day(7)) return 'week'
  if (at >= day(30)) return 'month'
  const date = new Date(at), year = date.getFullYear()
  return year === new Date(now).getFullYear() ? { month: date.getMonth() } : { year }
}
export function noteGroups<T extends Row>(rows: readonly T[], order: NoteOrder, now: number, compare: (a: string, b: string) => number): NoteGroup<T>[] {
  const sorted = [...rows].sort((a, b) => (order === 'title' ? compare(noteName(a), noteName(b)) : 0) || comparePosition(noteTime(b, order), noteTime(a, order)) || (a.id < b.id ? 1 : -1))
  const groups = new Map<string, NoteGroup<T>>()
  const put = (name: NoteGroupName, row: T): void => {
    const key = name === null ? 'all' : typeof name === 'string' ? name : 'month' in name ? `m${name.month}` : `y${name.year}`, group = groups.get(key)
    if (group) group.rows.push(row); else groups.set(key, { key, name, rows: [row] })
  }
  for (const row of sorted) if (row.pinned === true) put('pinned', row)
  for (const row of sorted) if (row.pinned !== true) put(order === 'title' ? null : belongs(positionMilliseconds(noteTime(row, order)), now), row)
  return [...groups.values()]
}
