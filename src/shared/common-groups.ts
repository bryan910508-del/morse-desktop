// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { DialogSummary } from './model'

// Backlog #81 ⓒ: the groups in common with a person, as tdesktop's user info lists them (info_profile_inner_widget.cpp:317
// · common_groups/info_common_groups_inner_widget.cpp). Telegram asks its server (messages.getCommonChats, :92-104); Morse
// has no such read, so the list is counted from what this account already holds — its own group rooms, the documents of
// its chat list, each one a room whose participants this account is among — and nothing new is read. A room is one when
// both are among its participants now: a room either left or was removed from is not. A channel's discussion room is never
// one (so a channel's members, a private channel's above all, do not show through this list), nor a 1:1, a secret chat or
// the official notice chat. Newest first, as the chat list orders them; an archived room counts, and a room the operator
// closed counts as the list shows it (review 11-28 10:5x ④ — dialogs-widget.tsx lists it like any other room).
const at = (dialog: DialogSummary): number => dialog.top ? dialog.top.seconds * 1000 + Math.floor(dialog.top.nanoseconds / 1e6) : -Infinity
export function commonGroups(dialogs: readonly DialogSummary[], self: string, peer: string): DialogSummary[] {
  if (!self || !peer || peer === self) return []
  return dialogs.filter(dialog => dialog.kind === 'group' && !dialog.discussion && !dialog.service
    && dialog.participantUids.includes(self) && dialog.participantUids.includes(peer))
    .sort((a, b) => at(b) - at(a))
}
export const sameRooms = (a: readonly DialogSummary[], b: readonly DialogSummary[]): boolean => a.length === b.length && a.every((dialog, index) => dialog === b[index])
