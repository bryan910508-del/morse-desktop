import { app } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { recordTapStep } from './tap-diagnostics'
import type { TouchWindow } from './touch-prompt'

// #1233: the native part, looked for at the first question; null where it cannot be loaded.
let found: TouchWindow | null | undefined
export function touchWindow(): TouchWindow | null {
  if (found !== undefined) return found
  if (process.platform !== 'darwin') return found = null
  try {
    const path = app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked/resources/native/morse_touch.node') : join(app.getAppPath(), 'resources/native/morse_touch.node')
    return found = createRequire(__filename)(path) as TouchWindow
  } catch (error) { recordTapStep('touch-window-off', error instanceof Error ? error.name : 'unknown'); return found = null }
}
