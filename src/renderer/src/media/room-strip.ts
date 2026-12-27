import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { stripAsk, stripAskWithin, stripJoin, stripSlots, stripWhole, type MediaStripFeed, type RoomMediaSnapshot, type StripEntry, type StripSide, type StripSlot } from '../../../shared/media-strip'
import { useDesktopEvent } from '../app/store'

export interface StripPlace { entry: StripEntry; index: number }
export const slotOf = (slots: readonly StripSlot[], place: StripPlace): number => slots.findIndex(slot => slot.entry.message.id === place.entry.message.id && slot.index === place.index)

// #387: what the photo viewer goes through — the window's photos and videos and, past them, the room's, read on as tdesktop's viewer
// reads its shared media (media_view_overlay_widget.cpp:3899-3957): only when the person comes near an end (stripAsk), one read
// at a time, and once for each move — a read that found nothing goes on only when the person presses that way again (review 12-19).
// `go` moves a step; at an end the room goes past, it reads on and moves when the next one is there (`waiting`: that side).
export function useRoomStrip(accountUid: string, chatId: string, feed: MediaStripFeed, shown: StripPlace, show: (slot: StripSlot) => void): {
  entries: readonly StripEntry[]; slots: StripSlot[]; position: number; inWindow: boolean; whole: boolean; more: Record<StripSide, boolean>; waiting: StripSide | null; go(step: number): void
} {
  const held = useSyncExternalStore(feed.subscribe, feed.get)
  const [read, setRead] = useState<RoomMediaSnapshot | null>(null), [waiting, setWaiting] = useState<StripSide | null>(null)
  const now = useRef({ read, shown, show }); now.current.shown = shown; now.current.show = show
  const alive = useRef(true), busy = useRef(false), moved = useRef(false), wanted = useRef<StripSide | null>(null)
  const take = (next: RoomMediaSnapshot): void => {
    if (!alive.current || (now.current.read && next.revision <= now.current.read.revision)) return
    now.current.read = next; setRead(next)
  }
  useDesktopEvent(event => { if (event.type === 'room-media-changed' && event.accountUid === accountUid && event.chatId === chatId) take(event.media) })
  const look = (): { slots: StripSlot[]; position: number; more: Record<StripSide, boolean> } => {
    const { read, shown } = now.current, slots = stripSlots(stripJoin(feed.get(), read?.hits ?? []), shown.entry)
    return { slots, position: slotOf(slots, shown), more: { older: read?.older === true, newer: read?.newer === true } }
  }
  const ask = async (): Promise<void> => {
    if (busy.current) { moved.current = true; return }
    busy.current = true
    let left: StripSide[] = ['older', 'newer']
    try {
      while (alive.current) {
        if (moved.current) { moved.current = false; left = ['older', 'newer'] }
        const at = look(), open = wanted.current ? left.filter(side => side === wanted.current) : left
        const side = at.position < 0 ? null : stripAsk(at.slots.length, at.position, { older: at.more.older && open.includes('older'), newer: at.more.newer && open.includes('newer') }, now.current.read?.within ?? stripAskWithin)
        if (!side) break
        left = left.filter(item => item !== side)
        take(await window.morse.moreRoomMedia(accountUid, chatId, side))
        if (wanted.current === side) {
          const next = look(), slot = next.position < 0 ? undefined : next.slots[next.position + (side === 'older' ? -1 : 1)]
          wanted.current = null; setWaiting(null)
          if (slot && alive.current) now.current.show(slot)
        }
      }
    } catch { /* Not read: pressing that way asks again. */ }
    finally { busy.current = false; if (wanted.current) { wanted.current = null; if (alive.current) setWaiting(null) } }
  }
  useEffect(() => {
    alive.current = true
    const { ends } = feed
    if (!ends.older && !ends.newer) return
    void window.morse.openRoomMedia(accountUid, chatId, crypto.randomUUID(), ends).then(take).catch(() => {})
    return () => { alive.current = false; void window.morse.closeRoomMedia(accountUid, chatId).catch(() => {}) }
  }, [accountUid, chatId, feed]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (read) void ask() }, [shown.entry.message.id, shown.index, read !== null]) // eslint-disable-line react-hooks/exhaustive-deps
  const entries = useMemo(() => stripJoin(held, read?.hits ?? []), [held, read])
  const slots = useMemo(() => stripSlots(entries, shown.entry), [entries, shown.entry]), position = slotOf(slots, shown)
  // One read past the window is read once more before it is forwarded (media-viewer.tsx, holdRoomMedia).
  const inWindow = !read?.hits.some(item => item.message.id === shown.entry.message.id) || held.some(item => item.message.id === shown.entry.message.id)
  const more = { older: read?.older === true, newer: read?.newer === true }
  const go = (step: number): void => {
    const slot = position >= 0 ? slots[position + step] : undefined, side: StripSide = step < 0 ? 'older' : 'newer'
    if (slot) { wanted.current = null; setWaiting(null); show(slot); return }
    if (position >= 0 && more[side]) { wanted.current = side; setWaiting(side); void ask() }
  }
  return { entries, slots, position, inWindow, whole: !feed.partial && stripWhole(held, feed.ends, read), more, waiting, go }
}
