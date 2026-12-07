import { nativeImage } from 'electron'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import { defaultChatBackground } from '../../shared/chat-background'
import { differenceHash, luminanceGrid, patternCopy, patternSize } from '../../shared/pattern-background'
import type { SettingsStore } from './settings'

// The user's decision 12-06 18:2x, the review's 18:4x (나): whether saved background bytes are a copy of the removed
// «Morse 패턴» picture (shared/pattern-background.ts). Only a picture of exactly its size is decoded; anything else, or a
// picture that cannot be read, is the person's own.
export function isPatternBackground(bytes: Uint8Array): boolean {
  const copy = Buffer.from(bytes)
  let pixels: Buffer | null = null
  try {
    const info = backgroundImageInfo(copy, true)
    if (!patternSize(info.width, info.height)) return false
    const image = nativeImage.createFromBuffer(copy), size = image.getSize()
    pixels = image.toBitmap()
    return pixels.length === size.width * size.height * 4 && patternCopy(size.width, size.height, differenceHash(luminanceGrid(pixels, size.width, size.height)))
  } catch { return false } finally { copy.fill(0); pixels?.fill(0) }
}

// The device's background at start: a copy of the picture goes back to the default and its bytes leave settings.json
// (SettingsStore.update drops backgroundPhoto for a preset).
export async function resetPatternDeviceBackground(settings: SettingsStore): Promise<boolean> {
  const value = settings.preferences.chatBackground
  if (value.preset !== 'photo') return false
  const bytes = settings.photo(value.photoId)
  if (!bytes) return false
  let match = false
  try { match = isPatternBackground(bytes) } finally { bytes.fill(0) }
  if (match) await settings.update({ chatBackground: defaultChatBackground })
  return match
}
