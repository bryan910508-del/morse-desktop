import { useEffect, useRef } from 'react'
import { calmStrength, colorFilter, colorStepMs, lightKeyframes, motionKind, motionStart, onOwnSend } from '../../../shared/chat-motion'
import { useDesktop } from '../app/store'
import type { ChatThemeId } from '../../../shared/chat-themes'

// Chat theme motion (contract chat-themes-draft.md §9 · decisions (c), 12-06 23:0x — 3월 다음): over «테마 기본»'s picture a
// copy of the sky takes the colour steps and the lights lie on it in screen blend; only a send from this device moves them.

// How many messages this device has sent into the open chat since it opened: an id not there when it opened, from the
// chat's own queue or pressed a moment ago (pressed-sends.ts). Messages sent from elsewhere never come through here.
export function useOwnSends(chatId: string, items: readonly { id: string }[], pressed: readonly { id: string }[]): number {
  const seen = useRef<{ chatId: string; ids: Set<string>; count: number } | null>(null)
  if (!seen.current || seen.current.chatId !== chatId) seen.current = { chatId, ids: new Set([...items, ...pressed].map(item => item.id)), count: 0 }
  for (const item of [...pressed, ...items]) if (!seen.current.ids.has(item.id)) { seen.current.ids.add(item.id); seen.current.count++ }
  return seen.current.count
}

// #259: the theme shown in this room — its own, else the app's (history-widget.tsx).
export function ThemeMotion({ theme, sent, on }: { theme: ChatThemeId; sent: number; on: boolean }) {
  const strength = useDesktop(snapshot => snapshot?.preferences.chatMotion ?? 'subtle')
  const mode = useDesktop(snapshot => snapshot?.preferences.theme ?? 'system'), systemDark = useDesktop(snapshot => snapshot?.systemDark ?? true)
  const dark = mode === 'dark' || mode === 'black' || (mode === 'system' && systemDark)
  const kind = on && strength !== 'off' ? motionKind(theme, dark) : null
  const sky = useRef<HTMLDivElement>(null), left = useRef<HTMLImageElement>(null), right = useRef<HTMLImageElement>(null), glow = useRef<HTMLDivElement>(null)
  const state = useRef(motionStart()), counted = useRef(sent)
  // A new theme or mode starts again from the first colour, as a chat opened anew does.
  useEffect(() => { state.current = motionStart(); if (sky.current) { sky.current.style.transition = 'none'; sky.current.style.filter = '' } }, [kind])
  useEffect(() => {
    const more = sent > counted.current; counted.current = sent
    if (!more || !kind) return
    // Power saving (and its «메시지 애니메이션 줄이기» — power-saving.ts) and a hidden window rest: the colour steps at once,
    // no light. The system's reduced motion is calm (user 12-07 16:3x): at most «은은하게», no flicker, nothing moving place.
    const rest = document.documentElement.classList.contains('reduce-motion') || document.hidden
    const calm = !rest && matchMedia('(prefers-reduced-motion: reduce)').matches
    const shown = calm ? calmStrength(strength) : strength
    const result = onOwnSend(state.current, performance.now(), shown, kind, rest, calm)
    state.current = result.state
    if (sky.current) {
      if (rest) sky.current.style.transition = 'none'
      // The reduced-motion stylesheet (base.css) shortens every transition; the colour step keeps its own length.
      else sky.current.style.setProperty('transition', `filter ${colorStepMs(kind)}ms ease-in-out`, 'important')
      sky.current.style.filter = colorFilter(kind, result.to)
    }
    if (result.light && (kind === 'storm' || kind === 'sun')) {
      const keys = lightKeyframes(kind, result.light, shown, calm)
      ;(result.light === 'left' ? left : right).current?.animate(keys.frames, { duration: keys.duration, easing: 'linear' })
      // The storm's flash also lifts the whole sky a little, more for the longer «—» (the contract's ambient light).
      if (kind === 'storm') glow.current?.animate(keys.frames.map(frame => ({ offset: frame.offset, opacity: frame.opacity * (result.light === 'left' ? 0.1 : 0.14) })), { duration: keys.duration, easing: 'linear' })
    }
  }, [sent, kind, strength])
  if (!kind) return null
  const pictures = kind === 'storm' ? ['storm-left', 'storm-right'] : kind === 'sun' ? ['glow-left', 'glow-right'] : null
  return <div className="theme-motion" aria-hidden="true">
    <div ref={sky} className="theme-motion-sky" />
    {pictures && <>
      <img ref={left} className="theme-motion-light" src={`/themes/motion/${pictures[0]}.webp`} alt="" draggable={false} />
      <img ref={right} className="theme-motion-light" src={`/themes/motion/${pictures[1]}.webp`} alt="" draggable={false} />
    </>}
    {kind === 'storm' && <div ref={glow} className="theme-motion-glow" />}
  </div>
}
