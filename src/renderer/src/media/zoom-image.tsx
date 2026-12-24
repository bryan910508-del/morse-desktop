import { forwardRef, type ReactNode, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { viewerZoomKey, type ShortcutInput } from '../../../shared/shortcuts'
import type { EarlyPicture } from './drawn-pictures'
import { dragged, imageBox, opened, resized, turned, wheelSteps, zoomIn, zoomOut, zoomReset, type Placed, type Point, type Size } from './viewer-zoom'

// B301: a picture in the media viewer that zooms and pans as tdesktop's OverlayWidget does (viewer-zoom.ts): Ctrl/⌘ with
// the wheel or a trackpad pinch around the pointer, Ctrl/⌘ with + − 0 around the centre, the middle button between its
// own size and the fit, a drag to move a picture larger than the screen. The three viewers (a chat's, a channel post's,
// a profile's) draw their pictures with it. `key` is the viewer's own keydown, so its other keys stay its.
export interface ZoomImageHandle { key(event: ShortcutInput & { preventDefault(): void; stopPropagation(): void }): boolean }

// P2 gaps-4 #8: `rotation` (counter-clockwise degrees) and the flips, as tdesktop's viewer turns and flips a photo; the
// picture is fitted as turned, and zoom and drag work on the turned box. #535: `reel`, a tall picture fills the width.
export const ZoomImage = forwardRef<ZoomImageHandle, { src: string | null; alt: string; className?: string; reel?: boolean; onError?(): void; onBackground?(): void; rotation?: number; flipX?: boolean; flipY?: boolean
  // #619 S18: what is here of the picture while it comes, at the place the whole one will have, and what is drawn over it.
  early?: EarlyPicture | null; onEarlyError?(): void; children?: ReactNode }>(function ZoomImage({ src, alt, className, reel = false, onError, onBackground, rotation = 0, flipX = false, flipY = false, early, onEarlyError, children }, handle) {
  const canvas = useRef<HTMLDivElement>(null)
  const [area, setArea] = useState<Size | null>(null)
  const [natural, setNatural] = useState<Size | null>(null)
  const [placed, setPlaced] = useState<Placed | null>(null)
  const [dragging, setDragging] = useState(false)
  const latest = useRef({ area, natural, placed }); latest.current = { area, natural, placed }
  const carried = useRef({ pinch: 0, wheel: 0 })
  const drag = useRef<{ id: number; x: number; y: number; start: Placed; moved: boolean } | null>(null)

  useLayoutEffect(() => {
    const element = canvas.current
    if (!element) return
    const measure = (): void => setArea({ width: element.clientWidth, height: element.clientHeight })
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  // Turned: fitted again with its sides as they now stand (the picture's own size kept apart from the turned one).
  const own = useRef<Size | null>(null)
  useEffect(() => {
    const box = latest.current.area, raw = own.current
    if (!box || !raw) return
    const size = turned(raw, rotation)
    latest.current = { ...latest.current, natural: size }
    setNatural(size); setPlaced(opened(size, box))
  }, [rotation])
  // A new size of the area (the window resized, or full screen): a fitted picture fits again.
  useEffect(() => {
    const { natural: size, placed: current } = latest.current
    if (!area || !size) return
    setPlaced(current ? resized(current, size, area, reel) : opened(size, area, reel))
  }, [area?.width, area?.height])

  const apply = (change: (placed: Placed, natural: Size, area: Size) => Placed): boolean => {
    const { area: box, natural: size, placed: current } = latest.current
    if (!box || !size || !current) return false
    // Several steps of one wheel event build on each other before the next render.
    const next = change(current, size, box)
    latest.current = { ...latest.current, placed: next }
    setPlaced(next)
    return true
  }
  const anchorOf = (clientX: number, clientY: number): Point => {
    const bounds = canvas.current!.getBoundingClientRect()
    return { x: clientX - bounds.left, y: clientY - bounds.top }
  }
  // A wheel with Ctrl/⌘ — or a trackpad pinch, which Chromium sends as one — zooms; it is not passive, so the page itself
  // never zooms under the viewer.
  useEffect(() => {
    const element = canvas.current
    if (!element) return
    const wheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      const result = wheelSteps(event.deltaY, carried.current)
      carried.current = { pinch: result.pinch, wheel: result.wheel }
      const anchor = anchorOf(event.clientX, event.clientY)
      for (let step = 0; step < Math.abs(result.steps); step++) apply((current, size, box) => result.steps > 0 ? zoomIn(current, size, box, anchor) : zoomOut(current, size, box, anchor))
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => element.removeEventListener('wheel', wheel)
  }, [])

  useImperativeHandle(handle, () => ({
    key: event => {
      const kind = viewerZoomKey(event)
      if (!kind) return false
      event.preventDefault(); event.stopPropagation()
      apply(kind === 'in' ? zoomIn : kind === 'out' ? zoomOut : zoomReset)
      return true
    }
  }), [])

  // Its own size when the message says it, else its shape across the whole area.
  const [earlyShape, setEarlyShape] = useState<Size | null>(null)
  const earlySize = early?.size ?? (earlyShape && { width: earlyShape.width * 1000, height: earlyShape.height * 1000 })
  const earlyPlace = early && !placed && area && earlySize ? opened(earlySize, area, reel) : null
  const larger = Boolean(placed && area && (placed.width > area.width || placed.height > area.height))
  const box = placed ? imageBox(placed, rotation) : null
  return <div ref={canvas} className="media-viewer-canvas" onMouseDown={event => { if (event.target === event.currentTarget) onBackground?.() }}>
    {early && !placed && <img key={early.src} src={early.src} alt="" aria-hidden="true" draggable={false} className={`media-viewer-zoom media-viewer-early${early.blurred ? ' blurred' : ''}`}
      style={earlyPlace ? { left: earlyPlace.x, top: earlyPlace.y, width: earlyPlace.width, height: earlyPlace.height } : { visibility: 'hidden' }}
      onLoad={event => setEarlyShape({ width: event.currentTarget.naturalWidth || 1, height: event.currentTarget.naturalHeight || 1 })} onError={onEarlyError} />}
    {children}
    {src && <img src={src} alt={alt} draggable={false} className={`media-viewer-zoom${className ? ` ${className}` : ''}`}
      style={placed && box ? { left: box.left, top: box.top, width: box.width, height: box.height, cursor: dragging ? 'grabbing' : larger ? 'grab' : undefined,
        ...(rotation || flipX || flipY ? { transform: `rotate(${-rotation}deg) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})` } : {}) } : { visibility: 'hidden' }}
      onLoad={event => {
        const image = event.currentTarget
        own.current = { width: image.naturalWidth || 1, height: image.naturalHeight || 1 }
        const size = turned(own.current, rotation)
        setNatural(size); carried.current = { pinch: 0, wheel: 0 }
        if (latest.current.area) setPlaced(opened(size, latest.current.area, reel))
      }}
      onError={onError}
      onPointerDown={event => {
        // tdesktop's middle button: its own size and the fit, back and forth (:8046-8047).
        if (event.button === 1) { event.preventDefault(); apply(zoomReset); return }
        if (event.button !== 0 || !latest.current.placed) return
        drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, start: latest.current.placed, moved: false }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const state = drag.current, box = latest.current.area
        if (!state || state.id !== event.pointerId || !box) return
        const dx = event.clientX - state.x, dy = event.clientY - state.y
        if (!state.moved && Math.hypot(dx, dy) < 4) return
        if (!state.moved) { state.moved = true; setDragging(true) }
        setPlaced(dragged(state.start, dx, dy, box))
      }}
      onPointerUp={event => { if (drag.current?.id === event.pointerId) { drag.current = null; setDragging(false) } }}
      onPointerCancel={() => { drag.current = null; setDragging(false) }} />}
  </div>
})
