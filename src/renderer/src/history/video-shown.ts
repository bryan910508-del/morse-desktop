import { useEffect, type RefObject } from 'react'
import { useDesktop } from '../app/store'

// #163: main is told while a video's place is on screen, so it can fetch the video ahead (videos-ahead.ts decides by the
// person's limit). #613: what draws a small one sharp is read only then too (video-frames.ts, by the limit for photos). A place that
// only passes by in a scroll is not told; the line coming back or the setting changing tells it again.
export const shownAfterMs = 400
export function useVideoShown(place: RefObject<Element | null>, video: boolean, tell: (shown: boolean) => void, about: string): void {
  const lineReady = useDesktop(snapshot => snapshot?.link === 'ready')
  const limits = useDesktop(snapshot => { const each = snapshot?.preferences.autoDownload; return each ? [each.video, each.photo].map(value => `${value.on}/${value.sources.user}/${value.sources.group}/${value.sources.channel}/${value.limit}`).join(' ') : '' })
  useEffect(() => {
    const element = place.current
    if (!video || !lineReady || !element || typeof IntersectionObserver === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | undefined, told = false
    const observer = new IntersectionObserver(entries => {
      clearTimeout(timer)
      if (entries[entries.length - 1]!.isIntersecting) { if (!told) timer = setTimeout(() => { told = true; tell(true) }, shownAfterMs) }
      else if (told) { told = false; tell(false) }
    })
    observer.observe(element)
    return () => { observer.disconnect(); clearTimeout(timer); if (told) tell(false) }
  }, [video, lineReady, limits, about])
}
