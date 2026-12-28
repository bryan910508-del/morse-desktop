import { writeSaved, type SaveTarget } from './media-session'
import { MediaFailure } from './download-media'
import { tr } from '../../shared/i18n'

// #365 (tdesktop's one viewer saves a profile's photo as it does a chat's, OverlayWidget::saveMedia): the picture on screen, as it came.
export const maxSavedPicture = 64 * 1024 * 1024
function ending(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(12, bytes.byteLength))
  if (head.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
  if (head[0] === 255 && head[1] === 216 && head[2] === 255) return 'jpg'
  if (['GIF87a', 'GIF89a'].includes(head.subarray(0, 6).toString('ascii'))) return 'gif'
  return head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP' ? 'webp' : null
}
// Named by when it was saved, never by whose it is.
export function savedPictureName(bytes: Uint8Array, now: Date): string | null {
  const type = ending(bytes), two = (value: number): string => String(value).padStart(2, '0')
  return type && `${tr('프로필 사진')} ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}.${type}`
}
export async function savePicture(raw: unknown, choose: (name: string) => Promise<SaveTarget | null>, now = new Date()): Promise<string | null> {
  const name = raw instanceof Uint8Array && raw.byteLength && raw.byteLength <= maxSavedPicture ? savedPictureName(raw, now) : null
  if (!name) throw new Error(tr('파일을 저장하지 못했습니다.'))
  for (let tries = 1; ; tries++) {
    const target = await choose(name)
    if (!target) return null
    const { path, exclusive } = typeof target === 'string' ? { path: target, exclusive: false } : target
    try { await writeSaved(raw as Uint8Array, path, exclusive); return path } catch (error) {
      if (exclusive && tries < 5 && (error as NodeJS.ErrnoException | null)?.code === 'EEXIST') continue
      throw new MediaFailure(tr('파일을 저장하지 못했습니다. 저장 위치와 여유 공간을 확인해 주세요.'))
    }
  }
}
