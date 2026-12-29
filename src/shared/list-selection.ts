// #1189 (the user, 12-28; contracts/1189-desktop-list-select.md): several chats of the list chosen at once. What can be chosen and what the bar does with
// it are the iPhone's rules (MorseChatListSelection.swift), so that the same rows give the same buttons on the three apps.

// A row that can be chosen: a chat, a channel's row (one it follows, or one's own with its rooms), or the notes. The archive, the stories and what a search
// finds cannot. `pinned`: in the list shown. `alone`: the room with oneself.
export interface ListRow {
  id: string; kind: 'chat' | 'channel' | 'notes'
  pinned: boolean; unread: boolean; archived: boolean
  alone?: boolean; secret?: boolean; service?: boolean; leaves?: 'group' | 'discussion'
}

// «모두»: the chats alone. The notes, a channel's row and the room with oneself are chosen one by one: with one of them the bar deletes nothing.
export function everyChat(rows: readonly ListRow[]): string[] { return rows.filter(row => row.kind === 'chat' && !row.alone).map(row => row.id) }
export function isEveryChat(rows: readonly ListRow[], chosen: ReadonlySet<string>): boolean {
  const all = everyChat(rows)
  return all.length > 0 && all.length === chosen.size && all.every(id => chosen.has(id))
}
// Shift and a press: all from the row pressed before to this one, both of them (tdesktop dialogs_selection.cpp:256-293). None pressed before: this one alone.
export function between(rows: readonly ListRow[], from: string | null, to: string): string[] {
  const start = rows.findIndex(row => row.id === from), end = rows.findIndex(row => row.id === to)
  return start < 0 || end < 0 ? [to] : rows.slice(Math.min(start, end), Math.max(start, end) + 1).map(row => row.id)
}

// Each button's work: which rows it takes, in the order they are changed. No rows: the button is off.
export interface ListActions {
  read: { to: 'read' | 'unread'; all: boolean; ids: string[] }
  pin: { pins: boolean; ids: string[] }
  folder: { ids: string[] }
  archive: { archives: boolean; ids: string[] }
  remove: { ids: string[] }
}
export function listActions(rows: readonly ListRow[], chosen: ReadonlySet<string>, inFolder = false): ListActions {
  const taken = rows.filter(row => chosen.has(row.id)), ids = (list: readonly ListRow[]): string[] => list.map(row => row.id)
  // A secret chat's mark is not the account's to change here, the notes have none, and nothing is unread in the room with oneself.
  const readable = (list: readonly ListRow[]): ListRow[] => list.filter(row => row.kind !== 'notes' && !row.secret && !row.alone)
  const marks = readable(taken.length ? taken : rows), waiting = marks.filter(row => row.unread)
  const read: ListActions['read'] = waiting.length || !taken.length ? { to: 'read', all: !taken.length, ids: ids(waiting) } : { to: 'unread', all: false, ids: ids(marks) }
  // One still not pinned: those are pinned; else all are let go. The lowest row first — what is pinned later stands higher, so they keep their order.
  const pinnable = taken.filter(row => !row.secret && (!inFolder || row.kind === 'chat')), loose = pinnable.filter(row => !row.pinned)
  const pin = { pins: loose.length > 0 || !pinnable.length, ids: ids(loose.length ? loose : pinnable).reverse() }
  const folder = { ids: ids(taken.filter(row => row.kind === 'chat' && !row.secret)) }
  const notes = taken.some(row => row.kind === 'notes')
  // The official notice room is passed over; the notes are never archived, so with them the button is off.
  const kept = notes ? [] : taken.filter(row => !row.service), out = kept.filter(row => !row.archived)
  const archive = { archives: out.length > 0 || !kept.length, ids: ids(out.length ? out : kept) }
  const remove = { ids: taken.every(row => row.kind === 'chat' && !row.alone) ? ids(taken) : [] }
  return { read, pin, folder, archive, remove }
}
