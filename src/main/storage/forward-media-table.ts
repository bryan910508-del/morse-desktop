import { createHash } from 'node:crypto'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { ForwardRequest } from '../../shared/forward'
import { maxAlbumPhotos } from '../../shared/uploads'
import { maxCaptionLength } from '../../shared/media-limits'
import type { MediaSendWire } from '../../shared/model'
import type { UploadDescriptor } from './upload-protocol'
import type { PreparedForwardMedia } from './forward-media-protocol'
import { safeFileName } from '../media/media-document'
import { forwardMediaFormat, forwardMediaRoot } from '../media/forward-media-format'
import { mediaMetadata } from '../../shared/media-metadata'
import { textDigest } from '../messaging/text-identity'
import { stickerReferenceWire } from './sticker-reference-table'
import { forwardWireSource } from '../../shared/channel-inquiries'
import { storageNow } from './storage-clock'
import { sharedObjectForm } from '../media/storage-place'

const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
// F-forward: a copy says it was forwarded, and from what, unless the person dropped the names (tdesktop NoSenderNames —
// the server then writes no «Forwarded from» header, B263); then it goes as the person's own message.
export const forwardedFields = (request: Pick<ForwardRequest, 'source' | 'drop'>): { isForwarded?: true; forwardSource?: ReturnType<typeof forwardWireSource> } =>
  request.drop ? {} : { isForwarded: true, forwardSource: forwardWireSource(request.source) }
// The pending bubble's «전달된 메시지»: a copy of a forward that says it was forwarded. One with the names hidden goes as
// the person's own message, and its bubble says so from the start (not only once the server has it).
// Review 21:1x: nor for a copy out of one's own Saved Messages, which the server writes no header for
// (morse-forward-info.js:84-85). A note there that was itself a forward does get the header it copies (:83) — the wire
// cannot tell, so that rare copy shows its header only once the server's copy is here.
export const forwardHeaderShown = (wire: { isForwarded?: unknown; forwardSource?: unknown; senderId?: unknown }, forwardOperationId: string | null): boolean => {
  const source = wire.forwardSource as { kind?: unknown; roomId?: unknown } | undefined
  return Boolean(forwardOperationId) && wire.isForwarded === true && !(source?.kind === 'chat' && source.roomId === `memo_${String(wire.senderId)}`)
}
// B585 (A): the objects a shared copy names — this bucket's chat objects only (accounts/forward-media-share.ts keeps the
// same line; this module runs in the storage worker and repeats it rather than reach the network modules).
const sharedObject = (raw: unknown): raw is string => sharedObjectForm(raw, ['chat_media', 'chat_videos', 'chat_files'])
function sharedCopy(media: PreparedForwardMedia): NonNullable<PreparedForwardMedia['shared']> | null {
  const shared = media.shared
  if (shared === undefined) return null
  if (!['image', 'video', 'file', 'voice'].includes(media.kind) || !Array.isArray(shared.urls) || !shared.urls.length || shared.urls.length > maxAlbumPhotos ||
      (media.kind !== 'image' && shared.urls.length !== 1) || !shared.urls.every(sharedObject) ||
      (media.parts.length && media.parts.length !== shared.urls.length) || !Array.isArray(shared.targets) || !shared.targets.length ||
      shared.targets.some(target => typeof target !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(target)) || new Set(shared.targets).size !== shared.targets.length ||
      typeof shared.name !== 'string' || shared.name !== safeFileName(shared.name) ||
      (shared.size !== undefined && (!Number.isSafeInteger(shared.size) || shared.size <= 0))) throw new Error('Invalid shared forward media')
  return shared
}
export function forwardMediaDigest(media: PreparedForwardMedia): string {
  const shared = sharedCopy(media)
  if (!['image', 'video', 'file', 'voice', 'sticker'].includes(media.kind) || typeof media.caption !== 'string' || media.caption.length > maxCaptionLength ||
      typeof media.isSilent !== 'boolean' || typeof media.blind !== 'boolean' || !Array.isArray(media.parts) || (!media.parts.length && !shared) ||
      media.parts.length > maxAlbumPhotos || (media.kind !== 'image' && media.parts.length > 1)) throw new Error('Invalid forwarded media')
  const parts = media.parts.map(part => {
    if (!(part.bytes instanceof Uint8Array)) throw new Error('Invalid forwarded bytes')
    const format = forwardMediaFormat(media.kind, Buffer.from(part.bytes.buffer, part.bytes.byteOffset, part.bytes.byteLength))
    if (part.bytes.length >= format.limit ||
        (!part.bytes.length && media.kind !== 'file') || typeof part.name !== 'string' || part.name !== safeFileName(part.name) ||
        part.extension !== format.extension || part.contentType !== format.contentType ||
        createHash('sha256').update(part.bytes).digest('hex') !== part.sha256 || createHash('md5').update(part.bytes).digest('base64') !== part.md5) throw new Error('Invalid forwarded original')
    return { name: part.name, contentType: part.contentType, extension: part.extension, sha256: part.sha256, md5: part.md5, size: part.bytes.length }
  })
  const metadata = mediaMetadata(media.metadata, media.kind, parts.length || shared!.urls.length)
  const sticker = media.sticker
  if (sticker !== undefined && (media.kind !== 'sticker' || typeof sticker.id !== 'string' || sticker.id !== parts[0]!.sha256 ||
      !['png', 'gif', 'mp4'].includes(sticker.kind) || (sticker.setId !== undefined && !/^[A-Za-z0-9_-]{1,160}$/.test(sticker.setId)))) throw new Error('Invalid forwarded sticker reference')
  return hash({ kind: media.kind, caption: media.caption, isSilent: media.isSilent, blind: media.blind, metadata, parts, ...(sticker ? { sticker } : {}), ...(shared ? { shared } : {}) })
}
// NoNamesAndCaptions (data_types.h:395): the picture or video goes with no caption.
function copyFields(request: Pick<ForwardRequest, 'drop'>, media: PreparedForwardMedia, shared: ReturnType<typeof sharedCopy>) {
  const caption = request.drop === 'namesAndCaptions' ? '' : media.caption
  const count = media.parts.length || shared?.urls.length || 1
  const metadata = mediaMetadata(media.metadata, media.kind, count)
  // R1 (server report 2026-11-19-scheduled-forward-apps-check.md §3): a copy with one photo carries no mediaKeys, and the
  // server compares thumbDatas with them (albumThumbs) — so thumbDatas go only beside an album's mediaKeys. Such an
  // original (one mediaKeys, one thumbDatas) is another app's; this app sends neither for one photo (attachment-staging.ts
  // thumbDatas, upload-table.ts mediaKeys: more than one only). thumbData stays.
  if (count < 2) delete metadata.thumbDatas
  const captionFields = caption ? media.kind === 'image' ? { imageCaption: caption } : media.kind === 'video' ? { videoCaption: caption } : {} : {}
  return { metadata, captionFields }
}
// A copy that goes with nothing to upload: a sticker forwarded as its reference (B246 — tdesktop forwards the document),
// or a medium shared with this room (B585 (A) — the copy names the original's objects and goes as the finished wire an
// upload would have made, upload-table.ts upload-ready; names hidden or not, the same objects). null: its bytes would go
// up. The forward queue and a scheduled forward (accounts/scheduled-forward.ts, contract «다름 5») write the same wire.
export function forwardCopyWire(uid: string, request: Pick<ForwardRequest, 'source' | 'drop'>, media: PreparedForwardMedia, target: { chatId: string; messageId: string }): MediaSendWire | null {
  if (media.sticker) return stickerReferenceWire({ id: target.messageId, chatId: target.chatId, senderId: uid, type: 'sticker', text: '', mediaUrl: '', isSilent: media.isSilent,
    isEncrypted: false, protocolVersion: 3, ...forwardedFields(request), stickerId: media.sticker.id, stickerKind: media.sticker.kind, ...(media.sticker.setId ? { stickerSetId: media.sticker.setId } : {}) }, uid)
  const shared = sharedCopy(media)
  if (!shared?.targets.includes(target.chatId)) return null
  const { metadata, captionFields } = copyFields(request, media, shared), urls = shared.urls
  return { id: target.messageId, chatId: target.chatId, senderId: uid, type: media.kind,
    text: media.kind === 'file' ? shared.name : media.kind === 'voice' ? '' : urls[0]!, mediaUrl: urls[0]!, ...(urls.length > 1 ? { mediaKeys: [...urls] } : {}),
    isSilent: media.isSilent, isEncrypted: false, protocolVersion: 3, ...forwardedFields(request),
    ...metadata, ...(media.blind ? { thumbnailUrl: '__blind__' } : {}),
    ...(media.kind === 'file' ? { fileName: shared.name, ...(shared.size ? { fileSize: shared.size } : {}) } : captionFields) }
}
// Called within the batch receipt transaction, after all byte hashes and IDs
// were validated. Duplicate destinations get independent owned upload paths.
export function insertForwardMedia(db: Database.Database, uid: string, request: ForwardRequest, media: PreparedForwardMedia): void {
  const originals = db.prepare('SELECT COALESCE(SUM(length(source)),0) AS size FROM upload_parts').get() as { size: number }
  const added = media.parts.reduce((sum, part) => sum + part.bytes.length, 0) * request.targets.length
  if (originals.size + added > 250 * 1024 * 1024) throw Object.assign(new Error('Forward media capacity'), { deliveryCode: 'capacity' })
  const insert = db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state,upload,source_digest,forward_operation_id) VALUES(?,?,?,?,?,'uploading',?,?,?)")
  // B246: a sticker reference forwarded as itself — no upload, the three fields (tdesktop forwards the document).
  if (media.sticker) {
    const reference = db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state,forward_operation_id) VALUES(?,?,?,?,?,'queued',?)")
    for (const target of request.targets) {
      const wire = forwardCopyWire(uid, request, media, target)!
      reference.run(wire.id, wire.chatId, JSON.stringify(wire), textDigest(wire), storageNow(), request.id)
    }
    return
  }
  const insertPart = db.prepare('INSERT INTO upload_parts(intent_id,part_index,descriptor,source) VALUES(?,?,?,?)')
  const createdAt = storageNow(), first = media.parts[0], shared = sharedCopy(media)
  const { metadata, captionFields } = copyFields(request, media, shared)
  const queued = db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state,forward_operation_id) VALUES(?,?,?,?,?,'queued',?)")
  for (const target of request.targets) {
    const ready = forwardCopyWire(uid, request, media, target)
    if (ready) {
      queued.run(ready.id, ready.chatId, JSON.stringify(ready), textDigest(ready), createdAt, request.id)
      continue
    }
    if (!first) throw new Error('Forward media bytes missing')
    const wire: MediaSendWire = { id: target.messageId, chatId: target.chatId, senderId: uid, type: media.kind,
      text: media.kind === 'file' ? first.name : '', mediaUrl: '', isSilent: media.isSilent, isEncrypted: false, protocolVersion: 3, ...forwardedFields(request),
      ...metadata, ...(media.blind ? { thumbnailUrl: '__blind__' } : {}),
      ...(media.kind === 'file' ? { fileName: first.name, fileSize: first.bytes.length } : captionFields) }
    const uploads = media.parts.map((part, index): UploadDescriptor => ({ id: wire.id, chatId: wire.chatId, kind: media.kind,
      name: part.name, size: part.bytes.length, contentType: part.contentType, sha256: part.sha256, md5: part.md5, session: null,
      path: `${forwardMediaRoot(media.kind, part.contentType)}/${wire.chatId}/${wire.id}${media.parts.length > 1 ? `_${index}` : ''}.${part.extension}` }))
    const sourceDigest = hash(uploads.length === 1 ? { wire, upload: uploads[0] } : { wire, uploads })
    insert.run(wire.id, wire.chatId, JSON.stringify(wire), '', createdAt, JSON.stringify(uploads[0]), sourceDigest, request.id)
    for (const [index, part] of media.parts.entries()) insertPart.run(wire.id, index, JSON.stringify(uploads[index]), Buffer.from(part.bytes.buffer, part.bytes.byteOffset, part.bytes.byteLength))
  }
}
