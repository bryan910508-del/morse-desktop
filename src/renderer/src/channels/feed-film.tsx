import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import { tr } from '../../../shared/i18n'
import { usePowerSaving } from '../app/power-saving'
import { useDesktop } from '../app/store'
import { useUi } from '../app/ui'
import { usePlaybackOn } from '../history/playback-bar'
import { useRecordingNow } from '../history/recording-now'
import { usePageHidden } from '../history/round-loop'
import { videoLineLost } from '../media/video-error'
import { applyStoredLevel } from '../media/viewer-volume'
import { FilmChooser, filmSeen, FilmTimes, type FilmPlace, type FilmScreen } from './film-chooser'

// #453 (contracts/987-channel-post-viewer.md §4): a film of a channel's list plays over its own picture, silent and over again, while it is the one
// chosen (film-chooser.ts). It never takes the press, which is the card's; the button at its corner turns its sound on for the list it stands in.
// The picture and its ▶ stay under it: until there is a frame a video draws nothing.
export const FilmScreens = createContext<FilmScreen | null>(null)
// requestId: the channel's opened posts it is one of; the channel tab's list has none.
export interface FilmOf { surface: 'home' | 'channel'; requestId?: string; channelId: string; postId: string; revision: string; index: number }

const chooser = new FilmChooser()
const steps = Array.from({ length: 21 }, (_, step) => step / 20)
const times = new FilmTimes()
const keyOf = (channelId: string, postId: string, index: number): string => `${channelId}/${postId}/${index}`
let playing: { key: string; element: HTMLVideoElement } | null = null
function keepPlace(): void { if (playing) times.keep(playing.key, playing.element) }
// Null: it does not play in its card.
export function filmStood(channelId: string, postId: string, index: number): number | null {
  return playing?.key === keyOf(channelId, postId, index) ? playing.element.currentTime : null
}
// The viewer leaves it here: back in its card it goes on from there.
export function filmLeft(channelId: string, postId: string, index: number, film: HTMLVideoElement | null): void { times.keep(keyOf(channelId, postId, index), film) }

// None plays by itself: under a layer, in a window no one sees, saving power, or into what sounds or is recorded. Less motion does not stop them (user 12-26,
// #1033): that is of transitions, here and in the system, and the phones play them too.
function useFilmsRest(): boolean {
  const hidden = usePageHidden(), covered = useUi(state => state.layers.length > 0), locked = useDesktop(snapshot => Boolean(snapshot?.appLock.locked))
  const calm = usePowerSaving().active
  const sounding = usePlaybackOn(), recording = useRecordingNow()
  return hidden || covered || locked || calm || sounding || recording
}

export function FeedFilm({ accountUid, film, whole = false }: { accountUid: string; film: FilmOf; whole?: boolean }) {
  const screen = useContext(FilmScreens)
  return screen && <Film key={keyOf(film.channelId, film.postId, film.index)} accountUid={accountUid} film={film} whole={whole} screen={screen} />
}
function Film({ accountUid, film, whole, screen }: { accountUid: string; film: FilmOf; whole: boolean; screen: FilmScreen }) {
  const { surface, requestId, channelId, postId, index } = film, key = keyOf(channelId, postId, index)
  const rest = useFilmsRest(), lineReady = useDesktop(snapshot => snapshot?.link === 'ready')
  const place = useRef<HTMLDivElement>(null), video = useRef<HTMLVideoElement>(null), revision = useRef(film.revision); revision.current = film.revision
  // Broken itself, not by the line: it is not asked for again.
  const [broken, setBroken] = useState(false), [chosen, setChosen] = useState(false), [url, setUrl] = useState<string | null>(null), [drawn, setDrawn] = useState(false), [asked, setAsked] = useState(0), [, redraw] = useState(0)
  useEffect(() => {
    const element = place.current
    if (rest || broken || !element) return
    const here: FilmPlace = { screen, seen: 0, turn: setChosen }, leave = chooser.add(here)
    const seen = new IntersectionObserver(entries => chooser.saw(here, filmSeen(entries[entries.length - 1]!)), { threshold: steps })
    seen.observe(element)
    const moved = (event: Event): void => { if (event.target instanceof Node && event.target.contains(element)) chooser.moved(screen) }
    document.addEventListener('scroll', moved, { capture: true, passive: true })
    return () => { document.removeEventListener('scroll', moved, { capture: true }); seen.disconnect(); leave() }
  }, [rest, broken, screen])
  useEffect(() => {
    if (!chosen) return
    const selectionId = crypto.randomUUID()
    let left = false
    const close = (): void => { void window.morse.closeChannelFilm(accountUid, selectionId).catch(() => {}) }
    window.morse.openChannelFilm(accountUid, surface, { requestId: requestId ?? selectionId, selectionId, channelId, postId, revision: revision.current, index, presentation: 'video' })
      .then(token => { if (!left) setUrl(token && `morse://app/__channel-film/${token}`); else if (token) close() }).catch(() => {})
    return () => { left = true; if (playing?.key === key) { keepPlace(); playing = null } setUrl(null); setDrawn(false); close() }
  }, [chosen, asked, accountUid, surface, requestId, key])
  // One the line did not bring is asked for again when it is back.
  useEffect(() => { if (lineReady && chosen && !url) setAsked(times => times + 1) }, [lineReady])
  useEffect(() => { if (video.current) video.current.muted = !screen.sound }, [url, screen.sound])
  return <div ref={place} className="feed-film">
    {url && <video ref={video} className={whole ? 'whole' : undefined} src={url} loop muted playsInline preload="auto" disablePictureInPicture aria-hidden="true"
      onLoadedMetadata={event => {
        const element = event.currentTarget, at = times.at(key)
        playing = { key, element }; applyStoredLevel(element); if (at && at < element.duration) element.currentTime = at
        void element.play().catch(() => {})
      }}
      onLoadedData={() => setDrawn(true)} onError={event => { keepPlace(); setBroken(!videoLineLost(event.currentTarget.error?.code, lineReady)); setUrl(null); setDrawn(false) }} />}
    {drawn && <button type="button" className="feed-film-sound" aria-label={screen.sound ? tr('소리 끄기') : tr('소리 켜기')} onClick={() => { screen.sound = !screen.sound; redraw(times => times + 1) }}>
      <span>{screen.sound ? <Volume2 size={18} /> : <VolumeX size={18} />}</span></button>}
  </div>
}
