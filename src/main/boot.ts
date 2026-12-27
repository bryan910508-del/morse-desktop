import { app } from 'electron'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { resolveLanguage, storedLanguage } from '../shared/i18n/resolve'
import { hardwareAccelerationOff } from '../shared/hardware-acceleration'

// Morse's start-up entry. The language is settled before the app's modules load, because some of them word their
// labels as they load: the choice saved in preferences.json, or the system's (iOS LocalizationService.initialLanguage).
// A change made in settings is saved and used from the next start. The saved file is read once here.
function savedSettings(): unknown {
  try { return JSON.parse(readFileSync(join(app.getPath('userData'), 'preferences.json'), 'utf8')) as unknown }
  catch { return null }
}
function savedLanguage(saved: unknown): unknown {
  return storedLanguage((saved as { preferences?: { language?: unknown; languageChoice?: unknown } } | null)?.preferences)
}
function systemLanguages(): string[] {
  try { return app.getPreferredSystemLanguages() } catch { return [] }
}
const saved = savedSettings()
process.env.MORSE_LANGUAGE = resolveLanguage(savedLanguage(saved), systemLanguages())
// #174 (D20): the graphics card's help, off as saved — Electron takes this only before the app is ready.
if (hardwareAccelerationOff(saved)) app.disableHardwareAcceleration()
createRequire(__filename)(join(__dirname, 'index.cjs'))
