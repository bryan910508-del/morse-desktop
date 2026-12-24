import { useEffect, useState, type ReactNode, type VideoHTMLAttributes } from 'react'
import type { MediaMetadata } from '../../../shared/media-metadata'

// #636 (the user, 12-24): a video opened as Chromium's own 300×150 player and grew when its size came. tdesktop draws what it has of a video
// at the size it already knows, and the film takes that very place (OverlayWidget::initStreamingThumbnail → setStaticContent,
// media_view_overlay_widget.cpp:5086-5150, be80088b6). Here the one <video> stands from the first moment: until its metadata comes a <video>
// takes the size of its poster (HTML, the video element's natural size), so an empty poster of the film's own size gives it its last box by
// the same rules as the film — plain, tall or filling the window. The picture there is of it lies in it, and the bar comes with the first frame.
export interface VideoSize { width: number; height: number }
export const standingPoster = (size: VideoSize): string => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size.width}" height="${size.height}"/>`)}`
// The size a message's video was sent with.
export function sentVideoSize(metadata: MediaMetadata | null | undefined): VideoSize | null {
  const width = metadata?.videoWidthPx ?? metadata?.mediaWidthPx, height = metadata?.videoHeightPx ?? metadata?.mediaHeightPx
  return width && height ? { width, height } : null
}
// Sharp from 240 px, as the bubble's own (message.tsx MediaTile).
const sharpFrom = 240

// One per opening (its key): what has begun is not begun again. `pictures`: the best first; one main has let go of leaves the next to be seen.
// Without a size only the ring is drawn.
export function ViewerVideo({ src, size, pictures, coming, player, mounted, onLoadedData, ...rest }: Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src' | 'controls' | 'autoPlay' | 'poster' | 'className' | 'style'> & {
  src: string | null; size: VideoSize | null; pictures: (string | null | undefined)[]; coming: ReactNode; player: { current: HTMLMediaElement | null }; mounted?: (element: HTMLVideoElement) => void
}) {
  const [shown, setShown] = useState(false), [sharp, setSharp] = useState('')
  const drawn = pictures.filter((each): each is string => Boolean(each)), first = drawn[0] ?? ''
  useEffect(() => {
    if (!first || shown) return
    const image = new Image()
    image.onload = () => { if (Math.max(image.naturalWidth, image.naturalHeight) >= sharpFrom) setSharp(first) }
    image.src = first
    return () => { image.onload = null }
  }, [first, shown])
  const look = shown ? undefined : ['waiting', !size && 'unsized', drawn.length > 0 && sharp !== first && 'blurred'].filter(Boolean).join(' ')
  return <>
    {/* Nothing to press, copy or fill the screen with until there is a film. */}
    <video {...rest} ref={element => { player.current = src ? element : null; if (element) mounted?.(element) }} src={src ?? undefined} controls={shown} autoPlay className={look}
      poster={!shown && size ? standingPoster(size) : undefined} style={!shown && drawn.length ? { backgroundImage: drawn.map(each => `url("${each}")`).join(', ') } : undefined}
      onLoadedData={event => { setShown(true); onLoadedData?.(event) }} />
    {!shown && coming}
  </>
}
