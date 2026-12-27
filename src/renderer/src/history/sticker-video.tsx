import { useEffect, useRef } from 'react'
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
export function StickerVideo({ src, loop = true, still = false, onReady }: { src: string; loop?: boolean; still?: boolean; onReady?: () => void }) {
  const ref = useRef<HTMLVideoElement>(null)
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
  return <video ref={ref} src={src} muted playsInline preload="auto" onLoadedData={onReady}
    onDurationChange={event => {
      const video = event.currentTarget, moves = stickerMoves(video.duration)
      video.loop = moves && loop
      watch.current?.setMoves(moves)
    }} />
}
