import { app } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { recordTapStep } from './tap-diagnostics'

// #293: when the fingers leave a Mac's trackpad (native/morse-scroll: NSEvent's phase and momentumPhase, which Electron's
// own input events leave out). Nothing is said elsewhere, nor when the addon cannot be loaded: a swipe then ends on a
// pause in the wheel, as before.
export type ScrollPhase = 'began' | 'ended' | 'momentum' | 'rest'
const phases: Record<number, ScrollPhase> = { 1: 'began', 2: 'ended', 3: 'momentum', 4: 'rest' }
let heard = false
export function scrollPhasesHeard(): boolean { return heard }
export function startScrollPhases(told: (phase: ScrollPhase, at: number) => void): void {
  if (process.platform !== 'darwin') return
  try {
    const path = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked/resources/native/morse_scroll.node') : join(app.getAppPath(), 'resources/native/morse_scroll.node')
    const addon = createRequire(__filename)(path) as { start(listener: (kind: number, at: number) => void): void }
    addon.start((kind, at) => { const phase = phases[kind]; if (phase) told(phase, at) })
    heard = true
  } catch (error) { recordTapStep('scroll-phases-off', error instanceof Error ? error.name : 'unknown') }
}
