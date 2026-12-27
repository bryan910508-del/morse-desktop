// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { ChatMessage, DialogSummary, MessagePosition } from './model'

// #179 (contracts/voice-listened.md · 검토 정함 ①–⑤; server plan reports/server/2026-12-04-plan-179-voice-listened-server.md):
// a voice or round video message keeps a small dot until it is played, as tdesktop's HistoryItem::isUnreadMedia
// (history/history_item.cpp:1863-1876) — one's own too (no out() check there), until the other side has played it.
// - 1:1: the message's contentReadAt (the first time a person other than its sender played it) answers both sides.
// - group · discussion: one's own = the same contentReadAt (the first other member, ②); a received one = this
//   account's own list users/{me}/contentRead/{chatId} {items:[{id, at}], before} — played when its id is among the items
//   or it was sent at or before `before` (server 7a4b52ce: the list keeps the newest 500 and moves `before` past the rest).
// - what this device has played and not seen back yet counts at once (tdesktop markContentsRead :1959-1975).
// - none: Saved Messages, secret chats, the notice chat; messages before the switch's `since` (⑤), or no `since` known
//   yet (as Android 86234ea0 VoiceListened.unplayed); the switch off.
export interface VoiceListenedSnapshot {
  // voice_listened for this account (app_config or featureAccess.voiceListened), and app_config/voice_listened.since.
  on: boolean
  since: number | null
  // The open group whose list is read, its items' ids and `before`, and what this device has played in the open chat.
  chatId: string | null
  ids: string[]
  before: number | null
  heard: string[]
}
type Room = Pick<DialogSummary, 'id' | 'kind' | 'service'>
type Listenable = Pick<ChatMessage, 'id' | 'kind' | 'circular' | 'encrypted' | 'system' | 'state' | 'senderId' | 'position' | 'contentReadAt'>

export function listenedRoom(room: Room | null | undefined): boolean {
  return Boolean(room && !room.service && !room.id.startsWith('memo_') && (room.kind === 'direct' || room.kind === 'group'))
}
export function listenable(message: Pick<ChatMessage, 'kind' | 'circular' | 'encrypted' | 'system' | 'state'>): boolean {
  return !message.encrypted && !message.system && message.state === 'sent' && (message.kind === 'voice' || (message.kind === 'video' && message.circular === true))
}
export const positionMs = (position: MessagePosition): number => position.seconds * 1000 + Math.floor(position.nanoseconds / 1e6)

export function mediaUnread(message: Listenable, me: string, room: Room | null | undefined, state: VoiceListenedSnapshot | null | undefined): boolean {
  if (!state?.on || state.since === null || !listenedRoom(room) || !listenable(message)) return false
  if (positionMs(message.position) < state.since) return false
  if (message.senderId === me) return !message.contentReadAt
  if (state.heard.includes(message.id)) return false
  if (room!.kind !== 'group') return !message.contentReadAt
  // A group's own list not read yet draws no dot rather than one that may go at once.
  if (state.chatId !== room!.id) return false
  if (state.ids.includes(message.id)) return false
  return state.before === null || positionMs(message.position) > state.before
}
// What a group's list document holds (Firestore fields): its items' ids (500 at most) and `before` (ms), else none.
export const contentReadIdsMax = 500
type Wire = { stringValue?: unknown; timestampValue?: unknown; arrayValue?: { values?: Wire[] }; mapValue?: { fields?: Record<string, Wire> } }
export function contentReadListOf(fields: Record<string, Wire> | null | undefined): { ids: string[]; before: number | null } {
  const ids = (fields?.items?.arrayValue?.values ?? []).map(item => item.mapValue?.fields?.id?.stringValue)
    .filter((id): id is string => typeof id === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(id)).slice(-contentReadIdsMax)
  const raw = fields?.before?.timestampValue, before = typeof raw === 'string' ? Date.parse(raw) : NaN
  return { ids, before: Number.isFinite(before) ? before : null }
}
