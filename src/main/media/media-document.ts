import type { AttachmentKind, AttachmentSummary } from '../../shared/media'
import { maxCaptionLength } from '../../shared/media-limits'
import { timestamp, type FirestoreDocument } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
import { channelPostCardPath } from './channel-post-media-document'
import { locate, locateGs, pathIn, placeOf, storageBucket } from './storage-place'

export { storageBucket } from './storage-place'
// path: the object's place (storage-place.ts) — which bucket it is in goes with it.
export interface MediaResource { summary: AttachmentSummary; path: string | null
  // A channel post's picture is read through authorizeMorseMediaRead, which needs the post it belongs to.
  grantPostId?: string
  // B364: what picks a server copy for a photo (photo-sizes.ts) — the original's long side when the message says it,
  // and when the message was made.
  photo?: { longEdge: number | null; createdAt: number | null }
  // B371: an ordinary chat or inquiry video, which the viewer may play while it downloads (ranged-video.ts).
  streamable?: true
  // #631: a round video, which plays by itself while it is on screen (round-loops.ts).
  round?: true
  // B585 (A): the object lives in another room's folder (a forward shared the original's object): it is read by a signed
  // URL asked for with the message that carries it (chat-media-grant.ts).
  shared?: { chatId: string; messageId: string }
  // #1182: `shared` though the object is this room's own: a message this account alone had back (firestore-values.ts roomMedia).
  ownRoom?: true
  // #1182: its room was had back a moment ago: a refusal, or «no such file», says only that the server is still opening it.
  settling?: true }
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
    const place = locate(raw, 'allowed')
    if (!place) return null
    const { bucket, path } = place
    // B195: a sticker sent as a reference is drawn from the server's own copy, which belongs to no room
    // (sticker_files/{sha256}.{kind}; storage.rules: any signed-in account reads, only the server writes).
    if (kind === 'sticker' && bucket === storageBucket && /^sticker_files\/[a-f0-9]{64}\.(png|gif|mp4)$/.test(path)) return path
    const parts = path.split('/')
    const roots = storageRoots(scope, kind), names = typeof chatId === 'string' ? [chatId] : chatId
    // This module is reached from the delivery worker (channel-post-creation-table), and a worker thread
    // cannot require electron — anything that does kills it the moment it starts. So nothing here may
    // reach the diagnostics, which write through app.getPath('logs'). See workerSafeModules.
    // #151: a forward's copy (chat_*/fwd_<22>/…) is under no room's folder — never read as this room's.
    if (parts.length !== 3 || !roots.includes(parts[0]!) || !names.includes(parts[1]!) || parts[1]!.startsWith('fwd_') ||
        parts.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f\x7f\\]/.test(part)) || /\.e2e$/i.test(path)) return null
    return placeOf(place)
  } catch { return null }
}

// B585 (A): a forward the server shared names the original's object as gs://<bucket>/chat_*/<its room>/<file> (iOS server
// report 2026-11-18-b585-server.md §1). A chat message may carry one of another room's; only the gs:// form — a bearer
// address of another room stays unread, and an inquiry's media are outside B585.
function sharedChatPath(raw: string, kind: AttachmentKind, scope: MediaScope): string | null {
  if (scope !== 'chat' || kind === 'sticker') return null
  const place = locateGs(raw)
  if (!place) return null
  const path = place.path, parts = path.split('/')
  // #151: the server's copy for a forward sits under the root, chat_*/fwd_<22>/<22>[.ext] (no room in its path); its
  // second part is that folder, never a room.
  return parts.length === 3 && (!parts[1]!.startsWith('fwd_') || /^fwd_[A-Za-z0-9_-]{22}$/.test(parts[1]!)) && storageRoots('chat', kind).includes(parts[0]!) &&
    !parts.some(part => !part || part === '.' || part === '..' || /[\x00-\x1f\x7f\\]/.test(part)) && !/\.e2e$/i.test(path) ? placeOf(place) : null
}
function messageOf(doc: FirestoreDocument): { chatId: string; messageId: string } | null {
  const match = /\/chats\/([A-Za-z0-9_-]{1,160})\/messages\/([A-Za-z0-9_-]{1,160})$/.exec(doc.name)
  return match ? { chatId: match[1]!, messageId: match[2]! } : null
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
  const carrier = messageOf(doc)
  const located = (raw: string): { path: string | null; shared: boolean } => {
    if (raw.length > 10000) return { path: null, shared: false }
    const own = storagePath(raw, chatId, kind, scope)
    if (own) return { path: own, shared: false }
    const shared = carrier ? sharedChatPath(raw, kind, scope) : null
    return { path: shared, shared: Boolean(shared) }
  }
  const preferred = kind === 'video' ? [text, media] : [media, text, keys[0] ?? '']
  const candidates = keys.length > 1 ? keys : [preferred.find(raw => located(raw).path) ?? '']
  return candidates.map((raw, index) => ({
    path: located(raw).path,
    ...(located(raw).shared ? { shared: carrier! } : {}),
    summary: { index, kind, name: kind === 'file' ? safeFileName(value(doc, 'fileName') || (/^(https?:|gs:)/.test(text) ? '' : text)) : `${labels[kind]}${candidates.length > 1 ? ` ${index + 1}` : ''}`,
      available: located(raw).path !== null, blind: value(doc, 'thumbnailUrl') === '__blind__',
      // B360: a photo's or a sticker's size too, when the message carries one (a sticker reference's comes from the
      // server's registry) — automatic download weighs it before asking (tdesktop data_auto_download.cpp:406-424). One
      // fileSize names one object, so a message of several photos gives none.
      // #163 (day security pass 12-02): a single video's too, so the automatic download can weigh it (and the download is
      // still stopped at the limit whatever it says).
      ...((kind === 'file' || ((kind === 'image' || kind === 'sticker' || kind === 'video') && candidates.length === 1)) && fileSize(doc) ? { size: fileSize(doc) } : {}) },
    ...(kind === 'image' ? { photo: photoFacts(doc, index, candidates.length > 1) } : {}),
    // B371 §7-1: a chat or inquiry video may play while it downloads (not a channel's, a story's, a secret one, which never
    // reach here as a chat video); #631: a round one too.
    ...(kind === 'video' && /^(chat_videos|inquiry_videos)\//.test(pathIn(located(raw).path ?? '')) && value(doc, 'thumbnailUrl') !== '__blind__'
      ? { streamable: true as const, ...(doc.fields.isCircleVideo?.booleanValue === true ? { round: true as const } : {}) } : {}),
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
  const input = doc.fields[kind === 'image' ? 'imageCaption' : kind === 'video' ? 'videoCaption' : '']?.stringValue
  // #718: as long as a message's own text (firestore-values stringField); one still longer is cut between characters.
  if (typeof input !== 'string') return ''
  return (input.length <= maxCaptionLength ? input : input.slice(0, maxCaptionLength).replace(/[\ud800-\udbff]$/, '')).trim()
}
