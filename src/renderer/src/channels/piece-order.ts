import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { moved } from '../dialogs/pinned-reorder'

// #609, #1205 (the user 12-24; iOS ChannelPostComposeView, Android ChannelPostDraftMediaView): a new post's pictures and videos are put in another
// order by dragging one onto another, whose place it takes. The one a drag is over, or else the nearest, is where it would go, as in tdesktop's
// album preview (attach_album_preview.cpp findClosestThumb · finishDrag); Alt with ← or → moves the one in focus by a place.
const threshold = 6, slide = 200, edge = 36

export interface PiecePlace { id: string; left: number; top: number; width: number; height: number }
export function closestPiece(places: readonly PiecePlace[], x: number, y: number): string | null {
  let best: string | null = null, least = Infinity
  for (const { id, left, top, width, height } of places) {
    const away = Math.hypot(Math.max(left - x, 0, x - left - width), Math.max(top - y, 0, y - top - height))
    if (away < least) { least = away; best = id }
  }
  return best
}
// The pieces with this one in that one's place; null when nothing moves, or one of the two is gone by now.
export function pieceMoved<T extends { id: string }>(items: readonly T[], id: string, target: string): T[] | null {
  const from = items.findIndex(item => item.id === id), to = items.findIndex(item => item.id === target)
  return from < 0 || to < 0 || from === to ? null : moved(items, from, to)
}

// How a held piece is drawn: smaller towards where it was pressed, so that the one under it is seen, and never out of where the pieces are, so nothing
// there grows or scrolls by it.
export interface HeldPiece { x: number; y: number; scale: number; originX: number; originY: number }
export function heldPiece(places: readonly PiecePlace[], id: string, press: { x: number; y: number }, x: number, y: number): HeldPiece | null {
  const own = places.find(place => place.id === id); if (!own) return null
  const scale = Math.min(.88, 140 / Math.max(own.width, own.height)), originX = press.x - own.left, originY = press.y - own.top
  const within = (by: number, start: number, size: number, low: number, high: number): number => Math.max(low - start, Math.min(high - start - size, by))
  return { scale, originX, originY,
    x: within(x, press.x - originX * scale, own.width * scale, Math.min(...places.map(place => place.left)), Math.max(...places.map(place => place.left + place.width))),
    y: within(y, press.y - originY * scale, own.height * scale, Math.min(...places.map(place => place.top)), Math.max(...places.map(place => place.top + place.height))) }
}

interface Drag { id: string; target: string; held: HeldPiece | null }
export interface PieceOrder {
  className: string
  list: { onPointerDown(event: ReactPointerEvent<HTMLElement>): void; onClickCapture(event: { preventDefault(): void; stopPropagation(): void }): void; onDragStart(event: { preventDefault(): void }): void; onKeyDown(event: KeyboardEvent<HTMLElement>): void }
  piece(id: string): { 'data-piece': string; className: string; style: CSSProperties }
}
// `area` holds the pieces, each marked with piece(id); `scroll` is what scrolls them.
export function usePieceOrder(area: RefObject<HTMLElement | null>, scroll: RefObject<HTMLElement | null>, enabled: boolean, onMove: (id: string, target: string) => void): PieceOrder {
  const [drag, setDrag] = useState<Drag | null>(null), [settling, setSettling] = useState(false)
  const stop = useRef<(() => void) | null>(null), dragged = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const move = useRef(onMove); move.current = onMove
  useEffect(() => { if (!enabled) stop.current?.() }, [enabled])
  useEffect(() => () => { stop.current?.(); clearTimeout(timer.current) }, [])
  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    const pressed = event.target as HTMLElement, id = pressed.closest<HTMLElement>('[data-piece]')?.dataset.piece
    if (!enabled || event.button !== 0 || !event.isPrimary || !id || pressed.closest('[data-piece-tools]')) return
    stop.current?.()
    const pointerId = event.pointerId, start = { x: event.clientX, y: event.clientY }, at = { ...start }
    let places: PiecePlace[] = [], from = { left: 0, top: 0 }, held: Drag | null = null, frame = 0
    const rolled = (): { left: number; top: number } => ({ left: scroll.current?.scrollLeft ?? 0, top: scroll.current?.scrollTop ?? 0 })
    const follow = (): void => {
      const now = rolled(), x = now.left - from.left, y = now.top - from.top
      held = { id, target: closestPiece(places, at.x + x, at.y + y) ?? id, held: heldPiece(places, id, start, at.x - start.x + x, at.y - start.y + y) }; setDrag(held)
    }
    // Held at the end of a list longer than its room, it goes on that way.
    const roll = (): void => {
      const list = scroll.current, box = list?.getBoundingClientRect()
      if (list && box) {
        const step = (point: number, low: number, high: number): number => point < low + edge ? -8 : point > high - edge ? 8 : 0, before = rolled()
        list.scrollLeft += step(at.x, box.left, box.right); list.scrollTop += step(at.y, box.top, box.bottom)
        const after = rolled(); if (after.left !== before.left || after.top !== before.top) follow()
      }
      frame = requestAnimationFrame(roll)
    }
    const end = (): void => {
      cancelAnimationFrame(frame); stop.current = null; setDrag(null)
      removeEventListener('pointermove', go, true); removeEventListener('pointerup', up, true); removeEventListener('pointercancel', end, true); removeEventListener('blur', end); removeEventListener('keydown', key, true)
      if (!held) return
      // The press that ends a drag opens nothing.
      dragged.current = true; setTimeout(() => { dragged.current = false }, 0)
      setSettling(true); clearTimeout(timer.current); timer.current = setTimeout(() => setSettling(false), slide)
    }
    const go = (next: PointerEvent): void => {
      if (next.pointerId !== pointerId) return
      at.x = next.clientX; at.y = next.clientY
      if (!held) {
        if (Math.hypot(at.x - start.x, at.y - start.y) < threshold) return
        places = Array.from(area.current?.querySelectorAll<HTMLElement>('[data-piece]') ?? [], piece => { const { left, top, width, height } = piece.getBoundingClientRect(); return { id: piece.dataset.piece!, left, top, width, height } })
        if (places.length < 2) { end(); return }
        from = rolled(); frame = requestAnimationFrame(roll)
      }
      next.preventDefault(); follow()
    }
    const up = (next: PointerEvent): void => {
      if (next.pointerId !== pointerId) return
      const last = held; end()
      if (last && last.target !== id) move.current(id, last.target)
    }
    const key = (next: globalThis.KeyboardEvent): void => { if (held && next.key === 'Escape') { next.preventDefault(); next.stopImmediatePropagation(); end() } }
    stop.current = end
    addEventListener('pointermove', go, true); addEventListener('pointerup', up, true); addEventListener('pointercancel', end, true); addEventListener('blur', end); addEventListener('keydown', key, true)
  }, [enabled, area, scroll])
  return {
    className: drag ? ' ordering' : settling ? ' settling' : '',
    list: {
      onPointerDown,
      onClickCapture: event => { if (dragged.current) { event.preventDefault(); event.stopPropagation() } },
      onDragStart: event => event.preventDefault(),
      onKeyDown: event => {
        const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0, id = (event.target as HTMLElement).closest<HTMLElement>('[data-piece]')?.dataset.piece
        if (!enabled || !step || !id || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        event.preventDefault(); event.stopPropagation()
        const ids = Array.from(area.current?.querySelectorAll<HTMLElement>('[data-piece]') ?? [], piece => piece.dataset.piece!), target = ids[ids.indexOf(id) + step], focused = event.target as HTMLElement
        if (!target) return
        move.current(id, target); requestAnimationFrame(() => { if (focused.isConnected) focused.focus() })
      },
    },
    piece: id => ({ 'data-piece': id, className: !drag ? '' : drag.id === id ? ' dragged' : drag.target === id ? ' target' : '', style: drag?.id === id && drag.held ? { transformOrigin: `${drag.held.originX}px ${drag.held.originY}px`, transform: `translate(${drag.held.x}px, ${drag.held.y}px) scale(${drag.held.scale})` } : {} }),
  }
}
