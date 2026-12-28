import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { ChevronLeft, ChevronRight, Download, Film, Image as ImageIcon, Play } from 'lucide-react'
import type { ChannelHomeImage } from '../../../shared/channel-home'
import { inlineJpegSrc } from '../../../shared/media-metadata'
import { channelFeedAspect } from '../../../shared/photo-sizes'
import { tr } from '../../../shared/i18n'
import { Spinner } from '../ui/controls'
import { WheelSteps, wheelSettleMs } from './channel-video-steps'
import { FeedFilm, type FilmOf } from './feed-film'
import { decodingOf, keepPage, keptPage } from './kept-channels'

// #557 (the user 12-23; iOS MorseChannelFeedMediaPager, 1.0.34): a post's pictures turn in its feed card. The frame keeps the first one's shape, so the
// list under it never moves; one of another shape is shown whole on black; a video's page is its thumbnail, and plays there as a post's one film does (#453, feed-film.tsx).
const slack = .02
function fills(image: ChannelHomeImage | null, first: ChannelHomeImage | null): boolean {
  return !image?.width || !image.height || Math.abs(channelFeedAspect(image.width, image.height) / channelFeedAspect(first?.width ?? 0, first?.height ?? 0) - 1) <= slack
}
// A sideways notch or swipe is one picture (WheelSteps: what the trackpad runs on after it is not another). Null: the list's own scrolling.
export function feedWheelStep(steps: WheelSteps, event: { deltaX: number; deltaY: number; deltaMode: number; timeStamp: number }): -1 | 0 | 1 | null {
  return Math.abs(event.deltaX) > Math.abs(event.deltaY) ? steps.push(event.deltaX, event.deltaMode, event.timeStamp) : null
}
// #639: whose a sideways swipe is, from its first sideways event until the wheel is still. The pictures turn first; fingers right that begin at the
// first one are the screen's, a step back (tdesktop gives a swipe to what can still scroll that way, history_inner_widget.cpp:744).
export class FeedSwipe {
  private readonly steps = new WheelSteps()
  private last = -Infinity
  private owner: 'pages' | 'screen' | null = null
  push(event: Parameters<typeof feedWheelStep>[1], first: boolean): -1 | 0 | 1 | null {
    if (event.timeStamp - this.last >= wheelSettleMs) this.owner = null
    this.last = event.timeStamp
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) this.owner ??= first && event.deltaX < 0 ? 'screen' : 'pages'
    return this.owner === 'screen' ? null : feedWheelStep(this.steps, event)
  }
}
function pagePicture(image: ChannelHomeImage | null, first: ChannelHomeImage | null) {
  const blur = inlineJpegSrc(image?.blur), held = image?.status === 'held'
  if (image?.status === 'ready' && image.url) return <><img className={fills(image, first) ? undefined : 'whole'} src={image.url} alt="" draggable={false} decoding={decodingOf(image.url)} />
    {image.video && <span className="channel-home-post-video"><Play size={18} fill="currentColor" /></span>}</>
  // #616: held back by automatic download, a picture draws the arrow, a video its play mark.
  const mark = held && <span className={`channel-home-post-video${image.video ? '' : ' media-download'}`}>{image.video ? <Play size={18} fill="currentColor" /> : <Download size={20} />}</span>
  if (blur) return <><img className="blurred" src={blur} alt="" draggable={false} decoding="async" />{mark}</>
  if (mark) return mark
  if (image && (image.status === 'loading' || image.status === 'idle')) return <Spinner size={18} />
  return image?.video ? <Film size={28} /> : <ImageIcon size={28} />
}

export function FeedPagesView({ pages, page, frame, film, onTurn, onOpen }: { pages: readonly (ChannelHomeImage | null)[]; page: number; frame?: RefObject<HTMLDivElement | null>; film?(whole: boolean): ReactNode; onTurn(step: 1 | -1): void; onOpen(): void }) {
  const first = pages[0] ?? null, image = pages[page] ?? null, before = page > 0, after = page < pages.length - 1
  const keys = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault(); event.stopPropagation()
    if (event.key === 'ArrowLeft' ? before : after) onTurn(event.key === 'ArrowLeft' ? -1 : 1)
  }
  return <div className="channel-home-pages">
    <div ref={frame} className="channel-home-post-image channel-home-pages-frame" style={{ aspectRatio: String(channelFeedAspect(first?.width ?? 0, first?.height ?? 0)) }} onKeyDown={keys}>
      <button type="button" className="channel-home-page" onClick={onOpen} aria-label={image?.status === 'held' && !image.video ? tr('사진 내려받기') : image?.video ? tr('동영상 {0} 열기', [page + 1]) : tr('사진 {0} 열기', [page + 1])}>{pagePicture(image, first)}</button>
      {film?.(!fills(image, first))}
      {before && <button type="button" className="channel-home-page-arrow previous" aria-label={tr('이전 사진')} onClick={() => onTurn(-1)}><ChevronLeft size={20} /></button>}
      {after && <button type="button" className="channel-home-page-arrow next" aria-label={tr('다음 사진')} onClick={() => onTurn(1)}><ChevronRight size={20} /></button>}
      <span className="channel-home-post-count">{page + 1}/{pages.length}</span>
    </div>
    <div className="channel-home-page-dots" aria-hidden="true">{pages.map((_, index) => <i key={index} className={`channel-home-page-dot${index === page ? ' current' : ''}`} />)}</div>
  </div>
}

export function FeedPages({ accountUid, channelId, postId, pages, filmOf, onOpen }: { accountUid: string; channelId: string; postId: string; pages: readonly (ChannelHomeImage | null)[]; filmOf(page: number): FilmOf | null; onOpen(page: number): void }) {
  const [turned, setTurned] = useState(() => keptPage(accountUid, channelId, postId)), page = Math.min(turned, pages.length - 1), film = filmOf(page)
  const frame = useRef<HTMLDivElement>(null), swipes = useRef(new FeedSwipe()), first = useRef(true), standing = useRef(page); first.current = page === 0; standing.current = page
  // Main reads the page after the one said: said once the card has been on screen, and at every turn.
  const say = (at: number): void => { void window.morse.showChannelHomePage(accountUid, channelId, postId, at).catch(() => {}) }
  function turn(step: 1 | -1): void {
    const next = page + step
    if (next < 0 || next >= pages.length) return
    // An arrow that goes at the end leaves the keyboard on the picture.
    if ((next === 0 || next === pages.length - 1) && document.activeElement?.classList.contains('channel-home-page-arrow') && frame.current?.contains(document.activeElement))
      frame.current.querySelector<HTMLElement>('.channel-home-page')?.focus({ preventScroll: true })
    setTurned(next); keepPage(accountUid, channelId, postId, next); say(next)
  }
  const latest = useRef(turn); latest.current = turn
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const seen = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { seen.disconnect(); say(standing.current) } })
    seen.observe(element)
    // Not passive, as React's own is: a sideways swipe over the picture does not move the list.
    const wheel = (event: WheelEvent): void => {
      const step = swipes.current.push(event, first.current)
      if (step === null) return
      event.preventDefault(); if (step) latest.current(step)
    }
    element.addEventListener('wheel', wheel, { passive: false })
    return () => { seen.disconnect(); element.removeEventListener('wheel', wheel) }
  }, [accountUid, channelId, postId])
  return <FeedPagesView pages={pages} page={page} frame={frame} film={whole => film && <FeedFilm accountUid={accountUid} film={film} whole={whole} />} onTurn={turn}
    onOpen={() => { if (pages[page]?.status === 'held' && !pages[page]!.video) void window.morse.fetchChannelPicture(accountUid, 'home', { channelId, postId, index: page }).catch(() => {}); else onOpen(page) }} />
}
