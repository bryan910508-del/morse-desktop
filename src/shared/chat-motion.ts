import type { ChatThemeId } from './chat-themes'

// Chat theme motion (contract chat-themes-draft.md §9 · decisions (c) and 12-06 23:0x «작은 정함 셋»; the numbers are those of
// the contract's demo, reports/marketing/screenshots-2026-12/tools/bg-motion-demo.mjs __render — read for their values and
// written anew here, no code taken). Only «구름» and «오로라» move, and only when a message is sent from this device.
export type MotionStrength = 'off' | 'subtle' | 'vivid'
export const motionStrengths: readonly MotionStrength[] = ['off', 'subtle', 'vivid']
export type MotionKind = 'storm' | 'sun' | 'aurora-light' | 'aurora-dark'
export type MotionSide = 'left' | 'right'

// «구름» dark is the storm (lightning behind the clouds), light the sunset (a glow behind them); «오로라» changes colour only.
export function motionKind(theme: ChatThemeId, dark: boolean): MotionKind | null {
  if (theme === 'cloud') return dark ? 'storm' : 'sun'
  if (theme === 'aurora') return dark ? 'aurora-dark' : 'aurora-light'
  return null
}
const lights = (kind: MotionKind): boolean => kind === 'storm' || kind === 'sun'

// How strong: «은은하게» 0.45 (the default), «또렷하게» full.
const strengthValue = (strength: MotionStrength): number => strength === 'vivid' ? 1 : strength === 'subtle' ? 0.45 : 0
// User 12-07 16:3x «권장대로» (contracts/chat-themes-decisions.md 16:3x 덧): with the system's reduced motion the background
// still lights and changes colour, calm — at most «은은하게», no flicker, nothing moving place.
export const calmStrength = (strength: MotionStrength): MotionStrength => strength === 'vivid' ? 'subtle' : strength

const smooth = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
const pulse = (t: number, at: number, rise: number, hold: number, fall: number): number =>
  t < at ? 0 : t < at + rise ? (t - at) / rise : t < at + rise + hold ? 1 : t < at + rise + hold + fall ? 1 - (t - at - rise - hold) / fall : 0

// The light's opacity over its time: the storm's short «·» on the left and longer «—» on the right (lightning at 0.42 of the
// strength when soft, so the screen brightens about a fifth at most); the sunset's glow rises over a second and fades by 3.8 s.
export function lightKeyframes(kind: 'storm' | 'sun', side: MotionSide, strength: MotionStrength, calm = false): { duration: number; frames: { offset: number; opacity: number }[] } {
  const value = strengthValue(strength), soft = strength !== 'vivid'
  let seconds: number, at: (t: number) => number
  if (kind === 'storm' && calm) {
    // Calm: the flash becomes a slow brightening and fading (0.8 s up, 0.4 s held, 1.4 s down), never a flicker.
    const peak = value * (soft ? 0.42 : 1)
    seconds = 2.65
    at = t => peak * smooth(0.05, 0.85, t) * (1 - smooth(1.25, 2.65, t))
  } else if (kind === 'storm') {
    const peak = value * (soft ? 0.42 : 1)
    const [rise, hold, fall] = side === 'left' ? (soft ? [0.16, 0.12, 0.55] : [0.04, 0.06, 0.25]) : (soft ? [0.2, 0.3, 0.7] : [0.05, 0.45, 0.5])
    seconds = 0.05 + rise + hold + fall
    at = t => peak * pulse(t, 0.05, rise, hold, fall)
  } else {
    seconds = 3.8
    at = t => value * smooth(0, 1, t) * (1 - smooth(2, 3.8, t))
  }
  const steps = calm ? 80 : 40, frames = Array.from({ length: steps + 1 }, (_, index) => ({ offset: index / steps, opacity: at(seconds * index / steps) }))
  return { duration: Math.round(seconds * 1000), frames }
}

// The sky's three colours, one step a send (hue in degrees, saturation), and how long a step takes.
const colours: Record<MotionKind, { hue: readonly number[]; saturation: readonly number[]; ms: number }> = {
  storm: { hue: [0, 30, -26], saturation: [1, 1.45, 1.4], ms: 1400 },
  sun: { hue: [0, -14, 12], saturation: [1, 1.12, 1.1], ms: 1400 },
  'aurora-light': { hue: [0, -24, -46], saturation: [1, 1.08, 1.06], ms: 2200 },
  'aurora-dark': { hue: [0, 24, 48], saturation: [1, 1.08, 1.12], ms: 2200 }
}
export const colorFilter = (kind: MotionKind, step: number): string => `hue-rotate(${colours[kind].hue[step]}deg) saturate(${colours[kind].saturation[step]})`
export const colorStepMs = (kind: MotionKind): number => colours[kind].ms

// What one chat keeps while it is open: the colour step (from the first when it opens — 23:0x ②), how many lights lit
// (left and right alternate by these — ①), and when the last one began and how long it lasts.
export interface MotionState { step: number; lit: number; lastLightAt: number; lastLightMs: number }
export const motionStart = (): MotionState => ({ step: 0, lit: 0, lastLightAt: -Infinity, lastLightMs: 0 })

// A message sent from this device (23:0x ③ — one's own sent elsewhere moves nothing). «끔» moves nothing; reduced motion,
// power saving or a hidden window take the colour step at once and light nothing; a light waits a second and for the one
// before it to end.
export function onOwnSend(state: MotionState, now: number, strength: MotionStrength, kind: MotionKind, reduced: boolean, calm = false):
  { state: MotionState; from: number; to: number; light: MotionSide | null } {
  if (strength === 'off') return { state, from: state.step, to: state.step, light: null }
  const from = state.step, to = (state.step + 1) % 3
  const free = now - state.lastLightAt >= Math.max(1000, state.lastLightMs)
  if (reduced || !lights(kind) || !free) return { state: { ...state, step: to }, from, to, light: null }
  const side: MotionSide = state.lit % 2 === 0 ? 'left' : 'right'
  const ms = lightKeyframes(kind as 'storm' | 'sun', side, strength, calm).duration
  return { state: { step: to, lit: state.lit + 1, lastLightAt: now, lastLightMs: ms }, from, to, light: side }
}
