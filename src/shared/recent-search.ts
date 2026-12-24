// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// Backlog #81 ⓐ: the chats chosen from earlier searches, shown while the chat list's search field has the focus and nothing
// is typed — tdesktop's Data::RecentPeers (data/components/recent_peers.cpp): newest first, each once, at most kLimit 48
// (:23), a chosen one moved to the front (bump :53-68), one taken out (remove :44-51) or all of them cleared (:70-76).
export const recentSearchLimit = 48
// A chat id this device keeps: a short string (Firestore ids are 20–40 characters, a direct pair id about 60).
const maxIdLength = 200

export function bumpRecent(list: readonly string[], id: string): string[] {
  if (list[0] === id) return [...list]
  return [id, ...list.filter(value => value !== id)].slice(0, recentSearchLimit)
}
export function removeRecent(list: readonly string[], id: string): string[] { return list.filter(value => value !== id) }

// What this device kept, read with care: anything but a list of short strings is nothing.
export function recentIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string' || !value || value.length > maxIdLength || out.includes(value)) continue
    out.push(value)
    if (out.length === recentSearchLimit) break
  }
  return out
}

// tdesktop keeps a peer it can still draw; here a chat is a row only while it is in the list — a chat left, deleted for
// me or gone from this account is not one, and the notes chat lives in the notes screen, not in this list.
export function recentDialogs<T extends { id: string }>(ids: readonly string[], dialogs: readonly T[], hidden: string): T[] {
  const byId = new Map(dialogs.map(dialog => [dialog.id, dialog]))
  return ids.flatMap(id => { const dialog = id === hidden ? undefined : byId.get(id); return dialog ? [dialog] : [] })
}
