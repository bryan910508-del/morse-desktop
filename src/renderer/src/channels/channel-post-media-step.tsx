import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactElement } from 'react'
import { ChevronLeft, ChevronRight, Play, Plus, Scissors, X } from 'lucide-react'
import { controller } from '../app/ui'
import { pausePlayback } from '../history/playback-bar'
import { applyStoredLevel } from '../media/viewer-volume'
import { usePieceOrder } from './piece-order'
import { tr } from '../../../shared/i18n'

// #544 (the user 12-22 «좋다» to the mock, iOS d897e2e69 · 624a2523f, after Instagram's new post): the media picked for
// a channel post open a step of their own before the words — each large on its own page, fitted and never cut, a ✕ on
// the picture's own corner that takes it out, ‹ › and dots, then the strip with the one shown outlined, «+» for more and
// «다음» in the send colour. «다음» goes back to the words, the media small above them on the write line. Desktop has no
// photo editor, so there is no tool row. Closing the step keeps what was picked.
// #545: a video's page shows its picture once it is made, and how far it is made until then (progress null: made).
// S4: a video over a minute carries its window until the minute is chosen.
export interface PostMediaItem { id: string; url: string; video?: { progress: number | null; width?: number; height?: number; file?: Uint8Array; window?: { duration: number; start: number; chosen: boolean } } }
// The mark on a video: a play sign once made; a ring of how far it is made until then; scissors while its minute waits
// to be chosen.
export function PostVideoMark({ progress, large, cut }: { progress: number | null; large?: boolean; cut?: boolean }): ReactElement {
  const size = large ? 56 : 28, stroke = large ? 4 : 3, radius = (size - stroke) / 2, around = 2 * Math.PI * radius
  if (cut) return <span className={`post-video-mark cut${large ? ' large' : ''}`} aria-label={tr('1분 고르기')}><Scissors size={large ? 24 : 13} /></span>
  return <span className={`post-video-mark${large ? ' large' : ''}`} role={progress === null ? undefined : 'progressbar'}
    aria-label={progress === null ? tr('영상') : tr('영상 준비 중')} aria-valuemin={progress === null ? undefined : 0} aria-valuemax={progress === null ? undefined : 100}
    aria-valuenow={progress === null ? undefined : Math.round(progress * 100)}>
    {progress === null ? <Play size={large ? 26 : 14} fill="currentColor" /> : <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="rgb(255 255 255 / .3)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#fff" strokeWidth={stroke} strokeLinecap="round"
        strokeDasharray={around} strokeDashoffset={around * (1 - Math.max(.03, progress))} transform={`rotate(-90 ${size / 2} ${size / 2})`} /></svg>}
  </span>
}
export interface PostMediaState { items: PostMediaItem[]; picking: boolean; max: number }
// #985 (the user 12-26 on the phone: «동영상 재생이 안된다»; iOS and Android the same): a made video plays where it stands — the very file that
// is sent, with its sound. The picture stays under it, so nothing jumps while its first frame comes; a press holds it and another goes on;
// at its end the picture and ▶ are back. It is let go when its page is left, the step closed, more are picked or the window is put away.
export function PostVideoPlayer({ file }: { file: Uint8Array }): ReactElement {
  const [url, setUrl] = useState<string | null>(null), [running, setRunning] = useState(false), film = useRef<HTMLVideoElement>(null)
  const stop = (): void => { setUrl(null); setRunning(false) }
  useEffect(() => {
    if (!url) return
    const away = (): void => { if (document.hidden) stop() }
    document.addEventListener('visibilitychange', away)
    return () => { document.removeEventListener('visibilitychange', away); URL.revokeObjectURL(url) }
  }, [url])
  const press = (): void => {
    if (!url) setUrl(URL.createObjectURL(new Blob([new Uint8Array(file)], { type: 'video/mp4' })))
    else if (running) film.current?.pause()
    else void film.current?.play().catch(() => {})
  }
  return <>
    {url && <video ref={film} className="post-video-film" src={url} autoPlay playsInline disablePictureInPicture
      onPlay={event => { applyStoredLevel(event.currentTarget); event.currentTarget.muted = false; pausePlayback(); setRunning(true) }}
      onPause={() => setRunning(false)} onEnded={stop} onError={() => { stop(); controller.toast(tr('이 동영상은 재생할 수 없습니다.'), 'error') }} />}
    <button type="button" className="post-video-press" aria-label={running ? tr('일시 정지') : tr('재생')} onClick={press}>{!running && <PostVideoMark progress={null} large />}</button>
  </>
}
// The write line owns the media; the step, shown in a layer above the window, reads them live and asks for changes.
export interface PostMediaSource {
  get(): PostMediaState
  subscribe(listener: () => void): () => void
  remove(id: string): void
  add(): void
  // #609: this one takes that one's place.
  move(id: string, target: string): void
  // S4: the minute of a long video — its window moved to a start, then used.
  windowStart?(id: string, start: number): void
  useWindow?(id: string): void
}
const windowSeconds = 60
const clock = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
// The bar of a long video under its page: the whole length, and over it the minute that is sent, dragged by the
// pointer or moved by the arrow keys (a second; ten with Shift) — iOS's trim and Android's start/end edit, one rule.
export function PostVideoWindow({ duration, start, onMove, onUse }: { duration: number; start: number; onMove(start: number): void; onUse(): void }): ReactElement {
  const track = useRef<HTMLDivElement>(null), grab = useRef<number | null>(null)
  const span = Math.max(0, duration - windowSeconds), part = Math.min(1, windowSeconds / duration)
  const at = (clientX: number): number => {
    const box = track.current!.getBoundingClientRect(), width = box.width * (1 - part)
    return width > 0 ? Math.max(0, Math.min(span, (clientX - box.left - grab.current!) / width * span)) : 0
  }
  return <div className="post-video-window">
    <div ref={track} className="post-video-window-track">
      <div className="post-video-window-span" role="slider" tabIndex={0} aria-label={tr('보낼 1분')} aria-valuemin={0} aria-valuemax={Math.round(span)} aria-valuenow={Math.round(start)}
        aria-valuetext={`${clock(start)} – ${clock(start + windowSeconds)}`} style={{ left: `${span ? start / span * (1 - part) * 100 : 0}%`, width: `${part * 100}%` }}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); grab.current = event.clientX - event.currentTarget.getBoundingClientRect().left }}
        onPointerMove={event => { if (grab.current !== null) onMove(at(event.clientX)) }}
        onPointerUp={event => { if (grab.current !== null) { onMove(at(event.clientX)); grab.current = null } }}
        onPointerCancel={() => { grab.current = null }}
        onKeyDown={event => {
          const step = event.shiftKey ? 10 : 1
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); event.stopPropagation(); onMove(start + (event.key === 'ArrowLeft' ? -step : step)) }
        }} />
    </div>
    <div className="post-video-window-row">
      <span>{tr('1분이 넘는 영상입니다. 보낼 1분을 고르세요.')} <b>{clock(start)} – {clock(start + windowSeconds)}</b></span>
      <button type="button" className="post-video-window-use" onClick={onUse}>{tr('이 1분 쓰기')}</button>
    </div>
  </div>
}

// The page shown after the one at `removed` is taken out of `index`'s list, `countAfter` left; -1 closes the step.
export function pageAfterRemove(index: number, removed: number, countAfter: number): number {
  if (countAfter <= 0) return -1
  if (removed < index) return index - 1
  return Math.min(index, countAfter - 1)
}
// The page shown when the list goes from `before` to `after` items: the first added one, else the same page.
export function pageAfterAdd(before: number, after: number, index: number): number {
  return after > before ? before : index
}

// The page the picture shown is on once the one at `from` was put at `to`.
export function pageAfterMove(index: number, from: number, to: number): number {
  return index === from ? to : index > from && index <= to ? index - 1 : index < from && index >= to ? index + 1 : index
}

export function showPostMediaStep(source: PostMediaSource, start: number, onDone: () => void): string {
  return controller.showLayer(close => <PostMediaStep source={source} start={start} close={close} />, { onClose: onDone })
}

function PostMediaStep({ source, start, close }: { source: PostMediaSource; start: number; close(): void }) {
  const state = useSyncExternalStore(source.subscribe, source.get)
  const [page, setPage] = useState(Math.max(0, Math.min(start, state.items.length - 1)))
  const shown = useRef({ count: state.items.length, ids: state.items.map(item => item.id) })
  // Added from «+»: show the first new one. Taken out (here or on the write line): keep the right page; none left closes.
  useEffect(() => {
    const before = shown.current, ids = state.items.map(item => item.id)
    shown.current = { count: ids.length, ids }
    if (ids.length > before.count) { setPage(current => pageAfterAdd(before.count, ids.length, current)); return }
    if (ids.length < before.count) {
      const removed = before.ids.findIndex(id => !ids.includes(id))
      const next = pageAfterRemove(page, removed < 0 ? page : removed, ids.length)
      if (next < 0) close(); else setPage(next)
    }
  }, [state.items])
  const item = state.items[page] ?? state.items[state.items.length - 1]
  // Nothing to show (all taken out, or the write line gone): the step never stays as an empty layer.
  useEffect(() => { if (!item) close() }, [item])
  const go = (step: number): void => setPage(current => Math.max(0, Math.min(state.items.length - 1, current + step)))
  const next = (): void => close()
  const strip = useRef<HTMLDivElement>(null), order = usePieceOrder(strip, strip, !state.picking && state.items.length > 1, (id, target) => {
    const ids = source.get().items.map(each => each.id); source.move(id, target)
    const after = source.get().items.map(each => each.id); if (after.join() !== ids.join()) setPage(current => pageAfterMove(current, ids.indexOf(id), ids.indexOf(target)))
  })
  const keys = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.target instanceof HTMLButtonElement && event.target.closest('.post-media-strip')) return
    if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1) }
    else if (event.key === 'ArrowRight') { event.preventDefault(); go(1) }
  }
  if (!item) return null
  return <section className="post-media-step" role="dialog" aria-modal="true" aria-label={tr('새 게시물')} onKeyDown={keys}>
    <header className="post-media-top">
      <button type="button" className="icon-button" aria-label={tr('닫기')} onClick={close}><X size={20} /></button>
      <h2>{tr('새 게시물')}</h2>
      <span className="post-media-top-space" />
    </header>
    <div className="post-media-stage">
      <div className="post-media-fit"><span className="post-media-page">
        {item.url ? <img src={item.url} alt={tr('게시물 사진 {0}', [page + 1])} draggable={false} /> : <span className="post-media-making" role="img" aria-label={tr('게시물 사진 {0}', [page + 1])} />}
        {item.video?.file && !state.picking ? <PostVideoPlayer key={item.id} file={item.video.file} />
          : item.video && <PostVideoMark progress={item.video.progress} large cut={!!item.video.window && !item.video.window.chosen} />}
        <button type="button" className="post-media-remove" aria-label={tr('사진 빼기')} onClick={() => source.remove(item.id)}><X size={16} /></button></span></div>
      {page > 0 && <button type="button" className="post-media-arrow previous" aria-label={tr('이전 사진')} onClick={() => go(-1)}><ChevronLeft size={26} /></button>}
      {page < state.items.length - 1 && <button type="button" className="post-media-arrow next" aria-label={tr('다음 사진')} onClick={() => go(1)}><ChevronRight size={26} /></button>}
    </div>
    {item.video?.window && !item.video.window.chosen && source.windowStart && source.useWindow &&
      <PostVideoWindow duration={item.video.window.duration} start={item.video.window.start} onMove={start => source.windowStart!(item.id, start)} onUse={() => source.useWindow!(item.id)} />}
    {state.items.length > 1 && <div className="post-media-dots" aria-hidden="true">{state.items.map((each, index) => <i key={each.id} className={`post-media-dot${index === page ? ' current' : ''}`} />)}</div>}
    <footer className="post-media-bottom">
      <div ref={strip} className={`post-media-strip${order.className}`} {...order.list}>
        {state.items.map((each, index) => { const piece = order.piece(each.id); return <button key={each.id} type="button" {...piece} className={`post-media-thumb${index === page ? ' current' : ''}${piece.className}`} aria-keyshortcuts={state.items.length > 1 ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}
          aria-label={tr('게시물 사진 {0}', [index + 1])} aria-current={index === page || undefined} onClick={() => setPage(index)}>{each.url ? <img src={each.url} alt="" /> : <span className="post-media-making" />}
          {each.video && <PostVideoMark progress={each.video.progress} cut={!!each.video.window && !each.video.window.chosen} />}</button> })}
        <button type="button" className="post-media-add" aria-label={tr('사진 추가')} disabled={state.picking || state.items.length >= state.max} onClick={() => source.add()}><Plus size={22} /></button>
      </div>
      <button type="button" className="post-media-next" data-autofocus onClick={next}>{tr('다음')}</button>
    </footer>
  </section>
}
