import { backgroundImageInfo } from './background-photo-bytes'
import { profilePhotoBytes } from './profile-photo-upload'
import { tr } from './i18n'
export type ChannelPhotoKind = 'avatar' | 'cover'
export const maxChannelCoverWidth = 2048
// #560: a cover is kept 4:5 by every app (iOS ChannelEditView ImageCropRectView, Android); a screen cuts it to its own place.
export const channelCoverShape = { width: 4, height: 5 }
// How wide this app makes one: past what a phone's screen draws, and under the megabyte with room.
export const channelCoverWidth = 1280
export const maxChannelPhotoBytes = 1024 * 1024
export function channelPhotoKind(value: unknown): ChannelPhotoKind {
  // 0.67.0 durable records predate kind and contain representative photos only.
  if (value === undefined || value === 'avatar') return 'avatar'
  if (value === 'cover') return 'cover'
  throw new Error(tr('채널 사진 종류를 다시 확인해 주세요.'))
}
export function channelPhotoBytes(raw: unknown, kind: ChannelPhotoKind): Uint8Array {
  if (kind === 'avatar') return profilePhotoBytes(raw)
  if (kind !== 'cover' || !(raw instanceof Uint8Array) || raw.byteLength > maxChannelPhotoBytes) throw new Error(tr('채널 커버는 1 MB 이하로 준비해 주세요.'))
  const info = backgroundImageInfo(raw, true)
  // One this app cut 8:3 before 0.241.63 may still wait in its queue.
  const shaped = info.width * channelCoverShape.height === info.height * channelCoverShape.width || info.width * 3 === info.height * 8
  if (info.width > maxChannelCoverWidth || !shaped) throw new Error(tr('채널 커버를 4:5 세로 비율로 다시 준비해 주세요.'))
  return raw
}
