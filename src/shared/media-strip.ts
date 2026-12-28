// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { comparePosition, type ChatMessage, type MessagePosition } from './model'
import { localMediaVersion } from './media'

// backlog #59 (가): the photo viewer pages through the chat's photos and videos, not only one message's album, as
// tdesktop's does (media/view/media_view_overlay_widget.cpp:3820-3858 sharedMediaKey → SharedMediaType PhotoVideo,
// :3935-3957 validateSharedMedia, :1638-1648 refreshNavVisibility over _sharedMediaData). tdesktop reads that list from
// the server; here it is what this window already holds — the open chat's loaded history, or the shared media panel's
// list — and stops at its ends.
export interface StripEntry { message: ChatMessage; sender: string }
export interface StripSlot { entry: StripEntry; index: number }

// The slots of the strip, oldest first: every photo and video of the entries, and all of the shown message's own.
// The shown message is taken from the list when it is there (a newer copy: an edited caption), and kept where it was when
// it has left it, so its neighbours are still reached.
export function stripSlots(entries: readonly StripEntry[], shown: StripEntry): StripSlot[] {
  const current = entries.find(item => item.message.id === shown.message.id) ?? shown
  const seen = new Set<string>([current.message.id])
  const list = [current, ...entries.filter(item => !seen.has(item.message.id) && seen.add(item.message.id) && joins(item.message))]
  list.sort((a, b) => comparePosition(a.message.position, b.message.position))
  return list.flatMap(item => (item.message.attachments ?? [])
    .filter(part => part.available && (item === current || (!part.blind && (part.kind === 'image' || part.kind === 'video'))))
    .map(part => ({ entry: item, index: part.index })))
}

// backlog #59 (review 11-30 07:1x 3): the message on screen deleted — Telegram Android's PhotoViewer messagesDeleted
// (PhotoViewer.java:4541-4593 @f2908b14) takes it out of the list and shows what is now at its place: the next, or the last
// when it was the last; an empty list closes the viewer. The window holds an unbroken span of the history (or of the shared
// media panel's list), so a message gone from inside that span is deleted; one outside it is only out of the window, which
// moved, and stays on screen (stripSlots keeps it). Nothing held tells nothing. #417: `reaches`: the list goes to the room's own
// end on that side, where nothing can stand past it: the room's newest or first photo gone from it is deleted too.
// One this device is still sending (localChatMessage) has not come into the list yet, which is not having left it; `came`: it had.
export function stripAfterDelete(entries: readonly StripEntry[], shown: StripEntry, reaches: Readonly<Record<StripSide, boolean>> = { older: false, newer: false }, came = false): { kind: 'keep' } | { kind: 'show'; slot: StripSlot } | { kind: 'close' } {
  if (!entries.length || entries.some(item => item.message.id === shown.message.id) || (shown.message.version === localMediaVersion && !came)) return { kind: 'keep' }
  const at = shown.message.position
  const ends = shown.message.state === 'sent' ? reaches : { older: false, newer: false }
  const inside = (ends.older || entries.some(item => comparePosition(item.message.position, at) < 0)) && (ends.newer || entries.some(item => comparePosition(item.message.position, at) > 0))
  if (!inside) return { kind: 'keep' }
  const rest = stripSlots(entries, shown).filter(slot => slot.entry.message.id !== shown.message.id)
  const slot = rest.find(item => comparePosition(item.entry.message.position, at) > 0) ?? rest[rest.length - 1]
  return slot ? { kind: 'show', slot } : { kind: 'close' }
}

// A photo or video message of the chat's own, through the server: a voice, a file, a sticker, a round video, a channel
// post's card (it opens the channel), a service line and a send on its way or failed are not in the strip.
function joins(message: ChatMessage): boolean {
  return (message.kind === 'image' || message.kind === 'video') && !message.circular && !message.channelPost && !message.system
    && message.state === 'sent' && Boolean(message.version)
}

// #387: past what the window holds, the room's photos and videos are read (main room-media.ts) as tdesktop's viewer reads its
// shared media: 48 ids each side of the one on screen (kIdsLimit, media_view_overlay_widget.cpp:218). It reads on
// once the one on screen has gone 28 of the 48, with twenty left (kIdsPreloadAfter :221, validSharedMedia :3899-3933). Where the
// server's list of photos alone is not there, a read goes through up to 400 messages and starts only within the last three, as
// Telegram-iOS's (index <= 2 · >= count - 3) and Android's (review 12-19 08:2x). `more`: the sides that go on; `within`: which of the two.
export type StripSide = 'older' | 'newer'
export interface RoomMediaEnds { older: MessagePosition | null; newer: MessagePosition | null }
export interface RoomMediaSnapshot { id: string; revision: number; hits: StripEntry[]; older: boolean; newer: boolean; whole: boolean; within: number; status: 'ready' | 'closed' }
export const stripIdsLimit = 48, stripAskWithin = 21, stripAskWithinMessages = 3
export function stripAsk(count: number, position: number, more: Record<StripSide, boolean>, within: number): StripSide | null {
  if (more.older && position < within) return 'older'
  return more.newer && count - 1 - position < within ? 'newer' : null
}
// Review 12-20 06:36: every photo and video of the room is known — the window holds the room from end to end, or both ends were read —
// so the one on screen is «n / all» of them (tdesktop's header, media_view_overlay_widget.cpp:8978-9030, only with a known fullCount).
export function stripWhole(held: readonly StripEntry[], ends: RoomMediaEnds, read: Pick<RoomMediaSnapshot, 'whole'> | null): boolean {
  return read ? read.whole : held.length > 0 && !ends.older && !ends.newer
}
// The window's list is the newer word on its own span; what was read stands on either side of it.
export function stripJoin(held: readonly StripEntry[], read: readonly StripEntry[]): readonly StripEntry[] {
  if (!read.length || !held.length) return held.length ? held : read
  let first = held[0]!.message.position, last = first
  for (const { message: { position } } of held) { if (comparePosition(position, first) < 0) first = position; if (comparePosition(position, last) > 0) last = position }
  return [...held, ...read.filter(({ message: { position } }) => comparePosition(position, first) < 0 || comparePosition(position, last) > 0)]
}

// A source the viewer follows while it is open: the list changes as the history loads, or a message goes. `ends`: where the list
// stops short of the room's own ends (null: it does not), for the viewer to read on from.
export class MediaStripFeed {
  ends: RoomMediaEnds = { older: null, newer: null }
  // #990: it stops short of them and nothing reads on from there (a channel's inquiry room): how many there are is not known.
  partial = false
  // #417: the list goes to the room's own end on that side, by a page that is current.
  reaches: Readonly<Record<StripSide, boolean>> = { older: false, newer: false }
  private entries: readonly StripEntry[] = []
  private readonly listeners = new Set<() => void>()
  get = (): readonly StripEntry[] => this.entries
  set(entries: readonly StripEntry[]): void {
    if (entries === this.entries) return
    this.entries = entries
    for (const listener of [...this.listeners]) listener()
  }
  subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
}
