import type { MediaSendWire } from '../../shared/model'
import { mediaType } from './media-type'
import { tr } from '../../shared/i18n'

// forwarded: whose words a voice that is not one gets — a message being forwarded, or this person's own recording.
export function forwardMediaFormat(kind: MediaSendWire['type'], bytes: Buffer, forwarded = false): { contentType: string; extension: string; limit: number } {
  const large = 50 * 1024 * 1024, small = 10 * 1024 * 1024
  if (kind === 'file') return { contentType: 'application/octet-stream', extension: 'bin', limit: large }
  if (kind === 'voice') {
    // Morse's recorder produces AAC in M4A. General-chat Storage deliberately
    // receives octet-stream, while message kind and .m4a retain voice identity.
    const boxSize = bytes.length >= 16 ? bytes.readUInt32BE(0) : 0
    const brand = bytes.subarray(8, 12).toString('ascii')
    if (boxSize < 16 || boxSize > bytes.length || bytes.subarray(4, 8).toString('ascii') !== 'ftyp' ||
        !['M4A ', 'isom', 'iso2', 'mp41', 'mp42'].includes(brand)) throw new Error(forwarded ? tr('이 메시지는 전달할 수 없어요.') : tr('녹음을 보내지 못했어요. 다시 녹음해 주세요.'), { cause: 'not-m4a' })
    return { contentType: 'application/octet-stream', extension: 'm4a', limit: large }
  }
  const type = mediaType(bytes)
  if (kind === 'sticker') {
    if (type.kind !== 'image' && type.contentType !== 'video/mp4') throw new Error(tr('이 메시지는 전달할 수 없어요.'))
  } else if (type.kind !== kind) throw new Error(tr('이 메시지는 전달할 수 없어요.'))
  return { contentType: type.contentType, extension: type.extension, limit: type.kind === 'image' ? small : large }
}
export function forwardMediaRoot(kind: MediaSendWire['type'], contentType: string): string {
  return kind === 'file' || kind === 'voice' ? 'chat_files' : contentType.startsWith('video/') ? 'chat_videos' : 'chat_media'
}
