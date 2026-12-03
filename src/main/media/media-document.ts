import type { AttachmentKind, AttachmentSummary } from '../../shared/media'
import { timestamp, type FirestoreDocument } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
import { channelPostCardPath } from './channel-post-media-document'

export const storageBucket = 'talky-a38c3.firebasestorage.app'
export interface MediaResource { summary: AttachmentSummary; path: string | null
  // A channel post's picture is read through authorizeMorseMediaRead, which needs the post it belongs to.
  grantPostId?: string
  // B364: what picks a server copy for a photo (photo-sizes.ts) — the original's long side when the message says it,
  // and when the message was made.
  photo?: { longEdge: number | null; createdAt: number | null }
  // B371: an ordinary chat or inquiry video, which the viewer may play while it downloads (ranged-video.ts).
  streamable?: true }
const labels: Record<AttachmentKind, string> = { image: tr('사진'), video: tr('동영상'), voice: tr('음성 메시지'), file: tr('파일'), sticker: tr('스티커') }

// fileSize as iOS and Android write it (an integer of bytes); none when it is missing or out of range.
function fileSize(doc: FirestoreDocument): number | undefined {
  const field = doc.fields.fileSize as { integerValue?: unknown; doubleValue?: unknown } | undefined
  const size = Number(typeof field?.integerValue === 'string' ? field.integerValue : field?.doubleValue)
  return Number.isSafeInteger(size) && size > 0 && size < 4 * 1024 * 1024 * 1024 ? size : undefined
}
function value(doc: FirestoreDocument, key: string): string {
  const input = doc.fields[key]?.stringValue
  return typeof input === 'string' && input.length <= 10000 ? input.trim() : ''
}
export function safeFileName(input: string, fallback = tr('첨부 파일')): string {
  let name = input.replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069/\\:*?"<>|]/g, '_').trim()
  while (Buffer.byteLength(name) > 180) name = [...name].slice(0, -1).join('')
  name = name.replace(/[. ]+$/g, '')
  return !name || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(name) ? fallback : name
}

// Resolve an observed document reference only. Never forward its bearer URL,
// query string, credentials or a renderer-supplied URL to the downloader.
// A chat keeps its media under chat_*; a channel inquiry keeps every kind under the inquiry_*
// prefixes the server manages (morse-message-media-authority MANAGED_PREFIXES), and iOS
// MorsePendingMediaUploadManager puts inquiry photos in inquiry_files.
export type MediaScope = 'chat' | 'inquiry'
function storageRoots(scope: MediaScope, kind: AttachmentKind): string[] {
  if (scope === 'inquiry') return ['inquiry_files', 'inquiry_media', 'inquiry_videos']
  return kind === 'file' || kind === 'voice' ? ['chat_files'] : ['chat_media', 'chat_videos']
}
// A room's media sits in a folder named after the room. A channel's discussion room can answer to two
// names — the server keeps `channels/{id}.discussionChatId`, which is `channel_discuss_{channelId}` for
// a room it made itself but the older id for a room that already existed (functions
// onChannelCreatedEnsureDiscussion) — and iOS uploads under whichever name the message itself carries
// (MorsePendingMediaUploadManager: `chat_media/\(message.chatId)`). So the folder must match one of the
// names this room is known by, not only the one the dialog was read under.
function storagePath(raw: string, chatId: string | readonly string[], kind: AttachmentKind, scope: MediaScope = 'chat'): string | null {
  try {
    let path: string
    if (raw.startsWith(`gs://${storageBucket}/`)) path = raw.slice(storageBucket.length + 6)
    else {
      const url = new URL(raw)
      if (url.protocol !== 'https:' || url.hostname !== 'firebasestorage.googleapis.com' || url.port || url.username || url.password) return null
      const prefix = `/v0/b/${storageBucket}/o/`
      if (!url.pathname.startsWith(prefix)) return null
      path = decodeURIComponent(url.pathname.slice(prefix.length))
    }
    // B195: a sticker sent as a reference is drawn from the server's own copy, which belongs to no room
    // (sticker_files/{sha256}.{kind}; storage.rules: any signed-in account reads, only the server writes).
    if (kind === 'sticker' && /^sticker_files\/[a-f0-9]{64}\.(png|gif|mp4)$/.test(path)) return path
    const parts = path.split('/')
    const roots = storageRoots(scope, kind), names = typeof chatId === 'string' ? [chatId] : chatId
    // This module is reached from the delivery worker (channel-post-creation-table), and a worker thread
    // cannot require electron — anything that does kills it the moment it starts. So nothing here may
    // reach the diagnostics, which write through app.getPath('logs'). See workerSafeModules.
    if (parts.length !== 3 || !roots.includes(parts[0]!) || !names.includes(parts[1]!) ||
        parts.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f\x7f\\]/.test(part)) || /\.e2e$/i.test(path)) return null
    return path
  } catch { return null }
}

export function mediaResources(doc: FirestoreDocument, chatId: string | readonly string[], rawKind: string, encrypted: boolean, scope: MediaScope = 'chat'): MediaResource[] {
  // onChannelPostCreated mirrors a channel post into its discussion room with the post's picture in thumbnailUrl,
  // under the channel's own folder. iOS draws that picture in the card (MorseChatUIKitNativeChannelPostRow).
  if (!encrypted && rawKind === 'channelPost') {
    const channelId = value(doc, 'channelId'), postId = value(doc, 'channelPostId'), raw = value(doc, 'thumbnailUrl')
    const path = channelId && postId && raw && raw.length <= 10000 ? channelPostCardPath(raw, channelId) : null
    return path ? [{ path, grantPostId: postId, summary: { index: 0, kind: 'image', name: labels.image, available: true, blind: false } }] : []
  }
  if (encrypted || !Object.hasOwn(labels, rawKind)) return []
  const kind = rawKind as AttachmentKind
  const media = value(doc, 'mediaUrl'), text = value(doc, 'text')
  const array = doc.fields.mediaKeys?.arrayValue as { values?: { stringValue?: unknown }[] } | undefined
  const keys = kind === 'image' && Array.isArray(array?.values) ? array.values.slice(0, 1000).map(item => typeof item?.stringValue === 'string' ? item.stringValue : '') : []
  // Keep album positions, including unavailable entries. Do not silently shift
  // an invalid first object onto another photograph.
  const preferred = kind === 'video' ? [text, media] : [media, text, keys[0] ?? '']
  const candidates = keys.length > 1 ? keys : [preferred.find(raw => storagePath(raw, chatId, kind, scope)) ?? '']
  return candidates.map((raw, index) => ({
    path: raw.length <= 10000 ? storagePath(raw, chatId, kind, scope) : null,
    summary: { index, kind, name: kind === 'file' ? safeFileName(value(doc, 'fileName') || (/^(https?:|gs:)/.test(text) ? '' : text)) : `${labels[kind]}${candidates.length > 1 ? ` ${index + 1}` : ''}`,
      available: raw.length <= 10000 && storagePath(raw, chatId, kind, scope) !== null, blind: value(doc, 'thumbnailUrl') === '__blind__',
      // B360: a photo's or a sticker's size too, when the message carries one (a sticker reference's comes from the
      // server's registry) — automatic download weighs it before asking (tdesktop data_auto_download.cpp:406-424). One
      // fileSize names one object, so a message of several photos gives none.
      ...((kind === 'file' || ((kind === 'image' || kind === 'sticker') && candidates.length === 1)) && fileSize(doc) ? { size: fileSize(doc) } : {}) },
    ...(kind === 'image' ? { photo: photoFacts(doc, index, candidates.length > 1) } : {}),
    // B371 §7-1: an ordinary chat or inquiry video may play while it downloads — not a round one (nor a channel's, a
    // story's, a secret one, which never reach here as a chat video).
    ...(kind === 'video' && raw.length <= 10000 && /^(chat_videos|inquiry_videos)\//.test(storagePath(raw, chatId, kind, scope) ?? '') &&
      doc.fields.isCircleVideo?.booleanValue !== true && value(doc, 'thumbnailUrl') !== '__blind__' ? { streamable: true as const } : {}),
  }))
}
// B364: the original's size as the sender wrote it (attachment-staging.ts:139 · :146 and the other apps the same).
function number(field: unknown): number | null {
  const raw = field as { integerValue?: unknown; doubleValue?: unknown } | undefined
  const n = Number(typeof raw?.integerValue === 'string' ? raw.integerValue : raw?.doubleValue)
  return Number.isFinite(n) && n > 0 && n < 100000 ? n : null
}
function listed(field: unknown, index: number): number | null {
  const values = (field as { arrayValue?: { values?: unknown[] } } | undefined)?.arrayValue?.values
  return Array.isArray(values) ? number(values[index]) : null
}
function photoFacts(doc: FirestoreDocument, index: number, several: boolean): { longEdge: number | null; createdAt: number | null } {
  const width = several ? listed(doc.fields.imageWidthsPx, index) : number(doc.fields.mediaWidthPx)
  const height = several ? listed(doc.fields.imageHeightsPx, index) : number(doc.fields.mediaHeightPx)
  let createdAt: number | null = null
  try { const at = timestamp((doc.fields.createdAt as { timestampValue?: unknown } | undefined)?.timestampValue, ''); createdAt = at.seconds * 1000 + Math.floor(at.nanoseconds / 1e6) } catch { createdAt = null }
  return { longEdge: width !== null && height !== null ? Math.max(width, height) : null, createdAt: createdAt && createdAt > 0 ? createdAt : null }
}
export function mediaCaption(doc: FirestoreDocument, kind: string): string {
  return value(doc, kind === 'image' ? 'imageCaption' : kind === 'video' ? 'videoCaption' : '').slice(0, 3000)
}
