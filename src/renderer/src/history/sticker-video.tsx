import { useEffect, useRef, useState } from 'react'
import { stickerMoves } from '../../../shared/stickers'
import { watchSticker, type StickerWatch } from './sticker-playback'
import { releaseStickerVideo } from './sticker-release'

// B472b: every MP4 sticker — a bubble, the sticker panel, a pack's sheet — is drawn by this one view. It starts paused
// on its first frame (as Telegram Desktop draws a sticker's still picture before its player has a frame,
// history_view_sticker.cpp:238-256) and repeats only once its length is known to move (stickerMoves): one of length 0
// stays that frame, still, instead of restarting without end. Review 11-22 09:5x: and it plays only while it can be seen
// (sticker-playback.ts — on screen, the window shown), as tdesktop's panel pauses the rows out of view.
// Review 11-22 14:2x: leaving the page — the panel or a sheet closed, a room left, a row scrolled away — it lets its
// player go (sticker-release.ts).
// #369: `onReady` — its first frame is there (a pack's cell lets its outline and thumbnail go).
// loop: false plays a chat's sticker once — tdesktop's «Loop animated stickers» off (history_view_sticker.cpp:370-375).
// still: held on its first frame — power saving «대화 스티커 멈추기» for a chat's sticker (review 12-02 19:0x, D26).
// lazy (D2 ⑥b, review 12-14 05:06): a panel's or pack sheet's sticker gets its file only once it comes near the view —
// tdesktop sets a player up only for the rows it paints (stickers_list_widget.cpp:1945-1950 · :2283-2312). The picture is
// the same file, drawn the same way.
export function stickerVideoSource(src: string, lazy: boolean, near: boolean): string | undefined { return !lazy || near ? src : undefined }
let nearObserver: IntersectionObserver | null = null
const nearCallbacks = new WeakMap<Element, () => void>()
function watchNear(element: Element, near: () => void): () => void {
  if (typeof IntersectionObserver === 'undefined') { near(); return () => {} }
  nearObserver ??= new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) { const callback = nearCallbacks.get(entry.target); nearObserver?.unobserve(entry.target); nearCallbacks.delete(entry.target); callback?.() }
    // scrollMargin: ahead of the panel's own scrolling box too, not only the window's edge.
  }, { rootMargin: '160px', scrollMargin: '160px' } as IntersectionObserverInit)
  nearCallbacks.set(element, near); nearObserver.observe(element)
  return () => { nearCallbacks.delete(element); nearObserver?.unobserve(element) }
}
export function StickerVideo({ src, loop = true, still = false, lazy = false, onReady }: { src: string; loop?: boolean; still?: boolean; lazy?: boolean; onReady?: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
  const [near, setNear] = useState(!lazy)
  useEffect(() => { const element = ref.current; if (!lazy || near || !element) return; return watchNear(element, () => setNear(true)) }, [lazy, near])
  const looping = useRef(loop); looping.current = loop
  const watch = useRef<StickerWatch | null>(null)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const watching = watchSticker(element)
    watch.current = watching
    // A length already known before the watcher came (a cached file) is told at once.
    if (Number.isFinite(element.duration)) { const moves = stickerMoves(element.duration); element.loop = moves && looping.current; watching.setMoves(moves) }
    return () => { watching.stop(); releaseStickerVideo(element); if (watch.current === watching) watch.current = null }
  }, [])
  // The switch moved while the sticker is drawn: it takes the new rule at once.
  useEffect(() => { const element = ref.current; if (element && Number.isFinite(element.duration)) element.loop = stickerMoves(element.duration) && loop }, [loop])
  useEffect(() => { watch.current?.setStill(still) }, [still])
  return <video ref={ref} src={stickerVideoSource(src, lazy, near)} muted playsInline preload={near ? 'auto' : 'none'} onLoadedData={onReady}
    onDurationChange={event => {
      const video = event.currentTarget, moves = stickerMoves(video.duration)
      video.loop = moves && loop
      watch.current?.setMoves(moves)
    }} />
}
