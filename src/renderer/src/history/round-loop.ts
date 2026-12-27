import { type RefObject, useEffect, useRef, useState } from 'react'
import { useDesktop } from '../app/store'
import { usePowerSaving } from '../app/power-saving'
import { useUi } from '../app/ui'
import { shownAfterMs } from './video-shown'

// #631 (the user 12-23): a round video plays by itself, silent and over again, where it can be seen: on screen for a moment, the
// window not covered or minimized (the page is then hidden) and no box or picture over the chat — tdesktop pauses it for a layer
// too (Window::GifPauseReason::Layer). Saving power, none does, as on iOS (MorsePowerSaving.effectiveDisableAutoVideoPlay).
export function roundLoopPlays(state: { onScreen: boolean; hidden: boolean; covered: boolean }): boolean { return state.onScreen && !state.hidden && !state.covered }

// off: not on screen, or not to play by itself; opening: asked of main; ready: `url` is there; none: main does not play this one by
// itself (over the size, videos not fetched, not to be read); failed: the line dropped — asked again when it is back.
export type RoundLoopState = 'off' | 'opening' | 'ready' | 'none' | 'failed'
// allowed: it would, were it on screen.
export interface RoundLoop { url: string | null; state: RoundLoopState; seen: boolean; allowed: boolean; broken(): void }

export function useOnScreen(place: RefObject<Element | null>): boolean {
  const [onScreen, setOnScreen] = useState(false)
  useEffect(() => {
    const element = place.current
    if (!element || typeof IntersectionObserver === 'undefined') return
    let timer: ReturnType<typeof setTimeout> | undefined
    const observer = new IntersectionObserver(entries => {
      clearTimeout(timer)
      if (entries[entries.length - 1]!.isIntersecting) timer = setTimeout(() => setOnScreen(true), shownAfterMs); else setOnScreen(false)
    })
    observer.observe(element)
    return () => { observer.disconnect(); clearTimeout(timer) }
  }, [])
  return onScreen
}
export function usePageHidden(): boolean {
  const [hidden, setHidden] = useState(() => document.hidden)
  useEffect(() => {
    const changed = (): void => setHidden(document.hidden)
    document.addEventListener('visibilitychange', changed); changed()
    return () => document.removeEventListener('visibilitychange', changed)
  }, [])
  return hidden
}

// `held`: its sound is on (round-video.tsx) — the player keeps what it plays from, on screen or not.
export function useRoundLoop(place: RefObject<Element | null>, accountUid: string, chatId: string, message: { id: string; version: string }, enabled: boolean, held: boolean): RoundLoop {
  const onScreen = useOnScreen(place), hidden = usePageHidden(), covered = useUi(state => state.layers.length > 0), saving = usePowerSaving().active
  const locked = useDesktop(snapshot => Boolean(snapshot?.appLock.locked)), lineReady = useDesktop(snapshot => snapshot?.link === 'ready')
  const limits = useDesktop(snapshot => { const each = snapshot?.preferences.autoDownload.video; return each ? `${each.on}/${each.sources.user}/${each.sources.group}/${each.sources.channel}/${each.limit}` : '' })
  const [answer, setAnswer] = useState<{ url: string | null; state: RoundLoopState }>({ url: null, state: 'off' }), [again, setAgain] = useState(0)
  // A reaction or an edit makes a new version of the message, not another video: it plays on.
  const version = useRef(message.version); version.current = message.version
  // The window could not play it as it came: once more, when all of it is here.
  const whole = useRef(false), given = useRef(false)
  useEffect(() => { whole.current = false; given.current = false }, [accountUid, chatId, message.id])
  const wanted = !locked && (held || (enabled && onScreen && !saving))
  useEffect(() => {
    if (!wanted || given.current) { setAnswer({ url: null, state: given.current ? 'none' : 'off' }); return }
    const requestId = crypto.randomUUID()
    let left = false
    const close = (): void => { void window.morse.closeRoundLoop(accountUid, requestId).catch(() => {}) }
    setAnswer({ url: null, state: 'opening' })
    window.morse.openRoundLoop(accountUid, chatId, { requestId, messageId: message.id, version: version.current, index: 0 }, whole.current).then(token => {
      if (left) { if (token) close(); return }
      setAnswer(token ? { url: `morse://app/__round-loop/${token}`, state: 'ready' } : { url: null, state: 'none' })
    }).catch(() => { if (!left) setAnswer({ url: null, state: 'failed' }) })
    return () => { left = true; close() }
  }, [wanted, again, accountUid, chatId, message.id])
  // Refused for its size or the setting, or lost with the line: looked at anew when that changed.
  const idle = answer.state === 'none' || answer.state === 'failed'
  useEffect(() => { if (idle && lineReady) setAgain(times => times + 1) }, [lineReady, limits])
  return { ...answer, seen: roundLoopPlays({ onScreen, hidden, covered }), allowed: enabled && !saving && answer.state !== 'none', broken: () => {
    if (whole.current) given.current = true; else whole.current = true
    setAgain(times => times + 1)
  } }
}
