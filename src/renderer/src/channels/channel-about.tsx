import { useLayoutEffect, useRef, useState } from 'react'
import { tr } from '../../../shared/i18n'
import { LinkedText } from '../history/linked-text'

// #685 (user 12-24): what a channel says about itself, three lines of it and «더 보기» at the end of the third; four are shown whole,
// as one line behind a press is no saving (PeerInfoScreenLabeledValueItem.swift:655-712, AboutLinkCell.java:708). Pressed, all of it
// stands there until the channel is left; opened again, it is three lines.
export const aboutLines = 3
export function aboutCut(lines: number): boolean { return lines > aboutLines + 1 }
export function ChannelAbout({ accountUid, text }: { accountUid: string; text: string }) {
  const words = useRef<HTMLParagraphElement>(null)
  const [cut, setCut] = useState(false), [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    const element = words.current
    if (!element || open) return
    // Counted as the words alone would stand in this width and letter size: «더 보기» in the third line would add to them.
    const measure = (): void => {
      element.classList.remove('cut')
      const next = aboutCut(Math.round(element.scrollHeight / parseFloat(getComputedStyle(element).lineHeight)))
      // At once, not with the next drawing: the page puts itself back where it was right after this (channel-section.tsx), and would
      // move by the lines that go.
      element.classList.toggle('cut', next)
      setCut(next)
    }
    measure()
    const watch = new ResizeObserver(measure); watch.observe(element)
    return () => watch.disconnect()
  }, [text, open])
  const short = cut && !open
  return <p ref={words} className={`channel-profile-about selectable${short ? ' cut' : ''}`} data-opened={open || undefined}>
    {short && <button type="button" className="channel-about-more" aria-expanded={false} onClick={() => setOpen(true)}>{tr('더 보기')}</button>}
    <LinkedText accountUid={accountUid} text={text} />
  </p>
}
// Where the channel was, for its next visit (kept-channels.ts): there the description is three lines again, so what it took beyond them
// is not counted.
export function placeWithoutAbout(scroller: HTMLElement): number {
  const place = scroller.scrollTop, about = scroller.querySelector<HTMLElement>('.channel-profile-about[data-opened]')
  if (!about) return place
  const extra = Math.max(0, about.offsetHeight - aboutLines * parseFloat(getComputedStyle(about).lineHeight))
  const top = place + about.getBoundingClientRect().top - scroller.getBoundingClientRect().top
  return Math.max(Math.min(place, top), place - extra)
}
