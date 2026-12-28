import { useState, type CSSProperties } from 'react'
import { initials } from '../app/format'
import { decodingOf } from './kept-channels'

// #637 (the user, 12-24, of the looks shown): a cover is a 4:5 picture (iOS, Android and, since #560, here) in a place that is wider than it is
// tall. The whole picture stands in the middle of a blurred copy of itself, nothing cut off; in the narrowest window it fills the width at its own
// shape (channels.css). An 8:3 one from an older Desktop takes no more height than it needs, told by the picture once it is here.
export function ChannelCover({ url, place, name = '' }: { url: string | null; place: 'profile' | 'info' | 'preview'; name?: string }) {
  const [shape, setShape] = useState<{ url: string; ratio: number } | null>(null)
  const ratio = url && shape?.url === url ? shape.ratio : null
  return <div className={`channel-cover ${place}`} style={ratio ? { '--cover-ratio': ratio } as CSSProperties : undefined}>
    {url ? <>
      <img className="behind" src={url} alt="" aria-hidden="true" draggable={false} decoding={decodingOf(url)} />
      <img src={url} alt="" draggable={false} decoding={decodingOf(url)}
        onLoad={event => { const { naturalWidth, naturalHeight } = event.currentTarget; if (naturalWidth && naturalHeight) setShape({ url, ratio: naturalWidth / naturalHeight }) }} />
    </> : <span aria-hidden="true">{name && initials(name)}</span>}
  </div>
}
