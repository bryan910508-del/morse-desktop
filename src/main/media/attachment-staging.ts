import type { VideoCrop } from '../../shared/video-crop'
import { leaveOutToSend } from './capture-metadata'
import { nativeImage } from 'electron'
import { randomUUID, createHash } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename } from 'node:path'
import { maxAlbumPhotos, maxPhotoSelection, type AttachmentDraft, type AttachmentFile, type AttachmentMode, type AttachmentPickMode, type AttachmentDropMode, type VideoFacts } from '../../shared/uploads'
import { rangeResponse } from './range-response'
import { outgoingPhotoPlaceholder } from './outgoing-placeholder'
import { backgroundImageInfo } from '../../shared/background-photo-bytes'
import type { MediaSendWire } from '../../shared/model'
import type { UploadDescriptor } from '../storage/upload-protocol'
import { safeFileName } from './media-document'
import { mediaType } from './media-type'
import { fileThumbnail } from './file-thumb'
import { tr } from '../../shared/i18n'
import { maxVideoSourceBytes, maxVideoUploadBytes, type VideoSendPreset } from '../../shared/photo-quality'

// iOS compresses a picked video before it goes out (VideoRecorderView.exportCompressedMP4). The main process sets the
// compressor where the Mac media helper is available; without one a video is sent as it is, under 50 MB.
export type VideoCompression = { status: 'ok'; bytes: Buffer } | { status: 'too-long' | 'failed' | 'unavailable' }
// Editor::VideoEditor: the part of the picked file to send and its quality, always cut again from the file itself.
// overlay: iOS VideoMarkupEditorView's drawing as a PNG at the video's upright size, laid over the whole part.
// crop (#1040): what is left of the picture; the drawing is then made for that part.
export interface VideoEdit { start: number; end: number; preset: VideoSendPreset; overlay?: Uint8Array; crop?: VideoCrop }
export type VideoCompressor = (path: string, edit?: VideoEdit) => Promise<VideoCompression>
let videoCompressor: VideoCompressor | null = null
export function setVideoCompressor(value: VideoCompressor | null): void { videoCompressor = value }
// Backlog #478 (가): what this app cannot send as a photo or a video goes as a file, quietly — tdesktop keeps a file a document
// when it is not one it can make a photo of (PrepareDetails, storage_media_prepare.cpp:463-490), nothing refused or said.
const fileType = { kind: 'file' as const, contentType: 'application/octet-stream', extension: 'bin' }
// What the staged copy goes as. #563 · #622: it says no place, a video neither its moment nor its device; the picked file is only read.
function sentAs(bytes: Buffer, mode: AttachmentMode): ReturnType<typeof mediaType> | typeof fileType {
  let type: ReturnType<typeof mediaType> | typeof fileType = fileType
  if (mode !== 'file') { try { type = mediaType(bytes) } catch { /* a file, #478 */ } }
  leaveOutToSend(bytes, type.kind)
  return type
}
// What a picked file is by its first bytes (the kind detection reads no more): a picture, a video, or neither.
async function pickedKind(path: string): Promise<'image' | 'video' | null> {
  const source = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const header = Buffer.alloc(16)
    if ((await source.read(header, 0, 16, 0)).bytesRead !== 16) return null
    const kind = mediaType(header).kind
    return kind === 'image' || kind === 'video' ? kind : null
  } catch { return null } finally { await source.close() }
}
// P2 gaps-11 #18: a photo past the album's ten, held as its path (tdesktop PreparedList::filesToProcess, storage_media_prepare.cpp
// :404-410) — its type read from its first bytes now, its picture read when the box asks and for its send on its turn (load).
interface HeldFile { path: string; size: number; mtimeMs: number }
async function heldPhotoType(path: string, held: HeldFile): Promise<{ contentType: string; extension: string }> {
  const source = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const now = await source.stat(), header = Buffer.alloc(64)
    if (!now.isFile() || now.size !== held.size || now.mtimeMs !== held.mtimeMs) throw new Error(tr('선택한 파일이 변경되었습니다. 다시 선택해 주세요.'))
    const read = (await source.read(header, 0, header.length, 0)).bytesRead
    const type = mediaType(header.subarray(0, read))
    if (type.kind !== 'image') throw new Error(tr('사진 묶음에는 사진만 선택해 주세요.'))
    return { contentType: type.contentType, extension: type.extension }
  } finally { await source.close() }
}
// Read for one answer and not kept; a file changed since the pick gives no picture.
function heldResponse(held: HeldFile, contentType: string): Response {
  const body = new ReadableStream<Uint8Array>({ async start(controller) {
    let source: Awaited<ReturnType<typeof open>> | null = null
    const buffer = Buffer.alloc(held.size)
    try {
      source = await open(held.path, constants.O_RDONLY | constants.O_NONBLOCK)
      const before = await source.stat()
      if (!before.isFile() || before.size !== held.size || before.mtimeMs !== held.mtimeMs) throw new Error('changed')
      let count = 0
      while (count < held.size) { const read = await source.read(buffer, count, held.size - count, count); if (!read.bytesRead) break; count += read.bytesRead }
      const after = await source.stat()
      if (count !== held.size || after.size !== held.size || after.mtimeMs !== held.mtimeMs) throw new Error('changed')
      controller.enqueue(new Uint8Array(buffer)); controller.close()
    } catch (error) { controller.error(error) } finally { buffer.fill(0); await source?.close() }
  } })
  return new Response(body, { headers: { 'Content-Type': contentType, 'Content-Length': String(held.size), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
}

// source: a video prepared by the compressor keeps where it came from, and the first prepared copy is what the
// editor plays, so a second edit still starts from the whole video.
interface VideoSource { path: string; size: number; mtimeMs: number; original: Buffer; contentType: string }
// edits: how many times the box's photo editor replaced this picture (B323) — its address names the newest.
// original: B518 — a picture as it was picked, kept from its first replacement (an edit, the quality's re-encode) so the
// editor opens its modifications again over it and «원래대로» brings it back.
// later: one of several picked files, held as its path until its turn (review 11-21 00:1x, tdesktop PreparedFile.path → FileLoadTask).
interface StagedPart { item: AttachmentFile; upload: UploadDescriptor; bytes: Buffer; extension: string; source?: VideoSource; edits?: number;
  original?: { bytes: Buffer; extension: string; contentType: string }; later?: HeldFile
  // P2 gaps-11 #18: a held photo an edit replaced — the file it came from, for the editor and «원래대로».
  heldOriginal?: HeldFile & { extension: string; contentType: string }
  // #539: a file's own small JPEG (file-thumb.ts), made from its path when it is read; none for a kind without one.
  thumb?: string }
interface StagedAttachment { draft: AttachmentDraft; parts: StagedPart[] }
export interface TakenAttachment { kind: AttachmentFile['kind']; name: string; size: number; contentType: string; extension: string; bytes: Buffer; thumb?: string }
export class AttachmentStaging {
  // A chat's selection is served on __draft-media; an inquiry keeps its own route, so neither can
  // answer for the other's selection.
  constructor(private readonly previewRoute = '__draft-media') {}
  private generation = 0
  private pending = false
  private selected: StagedAttachment | null = null
  // #539: how a file's thumbnail is made — the system's picture of it; a test puts its own.
  fileThumbnail: (path: string) => Promise<string> = path => fileThumbnail(path)
  private editing = false
  hasWork(chatId: string): boolean { return this.pending || this.selected?.draft.chatId === chatId }
  drop(chatId: string, paths: string[], mode: AttachmentDropMode, allowed: () => boolean): Promise<AttachmentDraft | null> {
    if (this.pending || this.selected) throw new Error(tr('현재 첨부를 보내거나 선택을 취소한 뒤 다시 놓아 주세요.'))
    // Review 11-20 23:1x (D1): several files, as tdesktop's drop reads every url into one list (history_widget.cpp:8133).
    return this.pick(chatId, mode === 'file' ? 'file' : 'media', allowed, async () => paths)
  }
  // The selection let go by the person (or the chat, the account).
  discard(id?: string, all = false): void { this.clear(id, all) }
  // B280 ③: the selection whose send was pressed is that send's until it is queued or refused — a chat changed or a
  // connection paused meanwhile does not let it go, as tdesktop's confirmed send no longer depends on the chat shown
  // (Api::SendAction(_history), history_widget.cpp:5748-5750). The send lets it go itself, by its id.
  private sending: string | null = null
  pressed(id: string): () => void { this.sending = id; return () => { if (this.sending === id) this.sending = null } }
  // The chat of the selection whose send was pressed, while it is still selected.
  pressedChat(): string | null { return this.sending !== null && this.selected?.draft.id === this.sending ? this.selected.draft.chatId : null }
  // Without an id: whatever is selected, except a pressed send (`all`: that too — the account closing or locking).
  clear(id?: string, all = false): void {
    if (id && this.selected?.draft.id !== id) return
    if (!id && !all && this.sending !== null && this.selected?.draft.id === this.sending) return
    this.generation++
    for (const part of this.selected?.parts ?? []) this.wipe(part)
    this.selected = null
  }
  private wipe(part: StagedPart): void {
    if (part.source && part.source.original !== part.bytes) part.source.original.fill(0)
    if (part.original && part.original.bytes !== part.bytes) part.original.bytes.fill(0)
    part.bytes.fill(0)
  }
  // Whether this selection is still staged — a mixed one keeps what is left between its messages.
  holds(id: string): boolean { return this.selected?.draft.id === id }
  // B518: the message id of one of a selection's messages. A selection that is one message is sent under its own id; a mixed
  // one is several (sendGroups), each under an id made from the selection and the message's first item, so a send asked
  // again after it went unanswered names the same message and the queue's receipt finds it (attachment-known).
  // The mixed selections are remembered past their last message, which clears the selection: a send asked again after that
  // one went unanswered still names it.
  private readonly mixed = new Set<string>()
  messageId(id: string, itemIds: string[]): string {
    if (!this.mixed.has(id) || !itemIds.length) return id
    const hex = createHash('sha256').update(`${id}:${itemIds[0]}`).digest('hex')
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${(8 + (parseInt(hex[16]!, 16) & 3)).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
  }
  // B518: these items are queued as a message; a mixed selection keeps the rest for its next message and is let go with its
  // last (iOS: «앞 메시지를 받아들인 뒤 다음을 넣는다»).
  sent(id: string, itemIds: string[]): void {
    const selected = this.selected
    if (selected?.draft.id !== id) return
    const done = new Set(itemIds), left = selected.parts.filter(part => !done.has(part.item.id))
    if (!left.length || (selected.draft.kind !== 'media' && selected.draft.kind !== 'file')) { this.clear(id, true); return }
    for (const part of selected.parts) if (done.has(part.item.id)) this.wipe(part)
    selected.parts = left
    selected.draft = { ...selected.draft, size: left.reduce((sum, part) => sum + part.item.size, 0), items: selected.draft.items.filter(item => !done.has(item.id)) }
  }
  // A held file's turn: read it now (review 11-21 00:1x). Read again each turn — a send refused before it was queued zeroed
  // what it read — and a file changed since the pick is said, not sent.
  async load(id: string, itemIds: string[]): Promise<void> {
    const attachment = this.selected
    if (attachment?.draft.id !== id) throw new Error(tr('첨부 선택이 해제되었습니다. 파일을 다시 선택해 주세요.'))
    const generation = this.generation
    for (const itemId of itemIds) {
      const part = attachment.parts.find(each => each.item.id === itemId)
      if (!part?.later) continue
      part.bytes.fill(0); part.bytes = Buffer.alloc(0)
      const { path, size, mtimeMs } = part.later
      const changed = (): Error => new Error(tr('선택한 파일이 변경되었습니다. 다시 선택해 주세요.'))
      let source: Awaited<ReturnType<typeof open>>
      try { source = await open(path, constants.O_RDONLY | constants.O_NONBLOCK) } catch { throw changed() }
      const buffer = Buffer.alloc(size + 1)
      try {
        const before = await source.stat()
        if (!before.isFile() || before.size !== size || before.mtimeMs !== mtimeMs) throw changed()
        let count = 0
        while (count < buffer.length) {
          if (generation !== this.generation || this.selected !== attachment) throw new Error(tr('첨부 선택이 취소되었습니다.'))
          const read = await source.read(buffer, count, buffer.length - count, count)
          if (!read.bytesRead) break
          count += read.bytesRead
        }
        const after = await source.stat()
        if (count !== size || after.size !== size || after.mtimeMs !== mtimeMs) throw changed()
        const bytes = buffer.subarray(0, count)
        leaveOutToSend(bytes, part.item.kind) // #652: as one file alone (sentAs); its size stays
        part.bytes = bytes
        part.upload = { ...part.upload, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64') }
      } catch (error) { buffer.fill(0); throw error }
      finally { await source.close() }
      // #539: its picture is made on its turn too, from the file just read.
      const thumb = part.item.kind === 'file' ? await this.fileThumbnail(path) : ''
      if (generation !== this.generation || this.selected !== attachment) throw new Error(tr('첨부 선택이 취소되었습니다.'))
      if (thumb) part.thumb = thumb
      else delete part.thumb
    }
  }
  prepare(uid: string, chatId: string, id: string, caption: string, itemIds: string[], video: VideoFacts | null = null, circular = false, messageId = id, silent = false) {
    const attachment = this.selected
    if (attachment?.draft.id !== id || attachment.draft.chatId !== chatId) throw new Error(tr('첨부 선택이 해제되었습니다. 파일을 다시 선택해 주세요.'))
    if (!itemIds.length || itemIds.length > maxAlbumPhotos || new Set(itemIds).size !== itemIds.length) throw new Error(tr('사진 순서를 다시 확인해 주세요.'))
    const selected = itemIds.map(itemId => {
      const part = attachment.parts.find(part => part.item.id === itemId)
      if (!part) throw new Error(tr('첨부 선택이 변경되었습니다.'))
      // A held file is read on its turn (load); never sent unread.
      if (part.later && !part.upload.sha256) throw new Error(tr('첨부를 준비하지 못했습니다.'))
      return part
    })
    const first = selected[0]!
    // #653: a file's message has no place for words. They are not left out quietly: the box opens again with them.
    if (caption && first.item.kind === 'file') throw new Error(tr('첨부를 준비하지 못했습니다.'))
    if (selected.length > 1 && selected.some(part => part.item.kind !== 'image')) throw new Error(tr('사진만 묶어 보낼 수 있습니다.'))
    // iOS records a photo's pixel size with the message, and the bubble on either side uses it to
    // keep the picture's shape. A format this reader cannot measure simply travels without it.
    const sizes = first.item.kind === 'image' ? selected.map(part => {
      try { const info = backgroundImageInfo(new Uint8Array(part.bytes)); return { width: info.width, height: info.height } } catch { return null }
    }) : []
    const measured = sizes.length && sizes.every(Boolean) ? sizes as { width: number; height: number }[] : []
    // The placeholder the photo travels with, made by the ladder iOS and Android both walk
    // (outgoing-placeholder.ts). It follows the LONG side, so a tall photo is not shrunk twice over,
    // and a picture that cannot be read simply travels without one.
    const placeholderOf = (bytes: Buffer): string => outgoingPhotoPlaceholder((side, quality) => {
      const image = nativeImage.createFromBuffer(bytes)
      const { width, height } = image.getSize()
      if (!width || !height) return null
      const fit = width >= height ? { width: Math.max(1, Math.min(width, side)) } : { height: Math.max(1, Math.min(height, side)) }
      return image.resize({ ...fit, quality: 'good' }).toJPEG(quality)
    })
    // B310ⓑ: an album carries one for each photo the same way (thumbDatas), the first being thumbData itself.
    const thumbs = first.item.kind !== 'image' ? [] : selected.map(part => placeholderOf(part.bytes))
    const placeholder = thumbs[0] ?? ''
    const wire: MediaSendWire = { id: messageId, chatId, senderId: uid, type: first.item.kind,
      text: first.item.kind === 'file' ? first.item.name : '', mediaUrl: '', isSilent: silent, isEncrypted: false, protocolVersion: 3,
      ...(measured.length ? { mediaWidthPx: measured[0]!.width, mediaHeightPx: measured[0]!.height } : {}),
      ...(placeholder ? { thumbData: placeholder } : {}),
      // As iOS: the display size, the length in whole seconds, and the 160px placeholder.
      ...(first.item.kind === 'video' && video ? { videoWidthPx: video.width, videoHeightPx: video.height, videoDuration: Math.round(video.duration),
        ...(video.thumb ? { thumbData: video.thumb } : {}) } : {}),
      // A video message, which every client draws as a circle; its size must be a square.
      ...(first.item.kind === 'video' && circular && video && video.width === video.height ? { isCircleVideo: true as const } : {}),
      ...(measured.length > 1 ? { imageWidthsPx: measured.map(size => size.width), imageHeightsPx: measured.map(size => size.height) } : {}),
      ...(thumbs.length > 1 && thumbs.some(Boolean) ? { thumbDatas: thumbs } : {}),
      // #539: a file goes with its picture where it has one (thumbData, as iOS 1.0.34 and Android send it).
      ...(first.item.kind === 'file' ? { fileName: first.item.name, fileSize: first.item.size, ...(first.thumb ? { thumbData: first.thumb } : {}) } :
        caption ? first.item.kind === 'image' ? { imageCaption: caption } : { videoCaption: caption } : {}) }
    // Freeze a copy before the async storage boundary. Closing a view may clear
    // the staging buffers while the worker is committing the explicit send.
    // B518: each part is the message's — its id, as the queue checks it (upload-table.ts), and its path.
    const parts = selected.map((part, index) => ({ upload: { ...part.upload, id: messageId,
      path: `${part.item.kind === 'file' ? 'chat_files' : part.item.kind === 'video' ? 'chat_videos' : 'chat_media'}/${chatId}/${messageId}${selected.length > 1 ? `_${index}` : ''}.${part.extension}` }, bytes: Buffer.from(part.bytes) }))
    return { wire, parts }
  }
  // iOS sends a photo at its chosen quality (PhotoSendQuality): the window re-encodes the staged picture, turned
  // upright, and hands back a JPEG that takes the original's place before the send.
  replaceImage(chatId: string, id: string, itemId: string, raw: Uint8Array): AttachmentDraft {
    const selected = this.selected
    const part = selected && selected.draft.chatId === chatId && selected.draft.id === id ? selected.parts.find(value => value.item.id === itemId) : undefined
    if (!selected || !part || part.item.kind !== 'image') throw new Error(tr('첨부 선택이 해제되었습니다. 파일을 다시 선택해 주세요.'))
    const bytes = Buffer.from(raw)
    try {
      const type = mediaType(bytes)
      if (type.contentType !== 'image/jpeg' || !bytes.length || bytes.length >= 10 * 1024 * 1024) throw new Error(tr('준비한 사진을 확인하지 못했습니다.'))
      // P2 gaps-11 #18: a held photo's edit takes its place — the file stays its original, and its turn reads it no more.
      if (part.later) { part.heldOriginal = { ...part.later, extension: part.extension, contentType: part.upload.contentType }; delete part.later; part.bytes.fill(0) }
      // B518: the picture as picked stays for the next edit and for «원래대로».
      else if (part.heldOriginal) part.bytes.fill(0)
      else if (!part.original) part.original = { bytes: part.bytes, extension: part.extension, contentType: part.upload.contentType }
      else if (part.bytes !== part.original.bytes) part.bytes.fill(0)
      return this.replaced(selected, part, bytes, 'jpg', 'image/jpeg')
    } catch (error) { bytes.fill(0); throw error }
  }
  // B518 «원래대로»: the picture as it was picked takes the item's place again.
  restoreImage(chatId: string, id: string, itemId: string): AttachmentDraft {
    const selected = this.selected
    const part = selected && selected.draft.chatId === chatId && selected.draft.id === id ? selected.parts.find(value => value.item.id === itemId) : undefined
    if (!selected || !part || part.item.kind !== 'image') throw new Error(tr('첨부 선택이 해제되었습니다. 파일을 다시 선택해 주세요.'))
    // P2 gaps-11 #18: a held photo goes back to its file, read again on its turn.
    const held = part.heldOriginal
    if (held) {
      part.bytes.fill(0); delete part.heldOriginal
      part.later = { path: held.path, size: held.size, mtimeMs: held.mtimeMs }
      this.replaced(selected, part, Buffer.alloc(0), held.extension, held.contentType)
      part.item.size = held.size; part.upload = { ...part.upload, size: held.size, sha256: '', md5: '' }
      selected.draft = { ...selected.draft, size: selected.parts.reduce((sum, value) => sum + value.item.size, 0),
        items: selected.draft.items.map(item => item.id === part.item.id ? { ...item, size: held.size } : item) }
      return selected.draft
    }
    const original = part.original
    if (!original || part.bytes === original.bytes) return selected.draft
    part.bytes.fill(0)
    return this.replaced(selected, part, original.bytes, original.extension, original.contentType)
  }
  // B323 (tdesktop SendFilesBox: the edited image takes the item's place and its preview is drawn from it): the box and
  // its editor read the edited picture from here, at an address of its own so the window's image cache cannot hand
  // back the one it replaced. The window keeps no copy of its own — the page allows no blob: images.
  private replaced(selected: StagedAttachment, part: StagedPart, bytes: Buffer, extension: string, contentType: string): AttachmentDraft {
    const itemId = part.item.id, id = selected.draft.id
    part.bytes = bytes; part.extension = extension; part.item.size = bytes.length
    part.upload = { ...part.upload, size: bytes.length, contentType, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64') }
    part.edits = (part.edits ?? 0) + 1
    const previewUrl = `morse://app/${this.previewRoute}/${id}/${itemId}/e${part.edits}`
    selected.draft = { ...selected.draft, size: selected.parts.reduce((sum, value) => sum + value.item.size, 0),
      items: selected.draft.items.map(item => item.id === itemId ? { ...item, size: bytes.length, previewUrl } : item) }
    return selected.draft
  }
  // Editor::VideoEditor → the chosen part of the picked file, at the chosen quality, replaces what is staged. The file
  // must still be the one that was picked.
  async editVideo(chatId: string, id: string, itemId: string, edit: VideoEdit, allowed: () => boolean): Promise<AttachmentDraft> {
    const selected = this.selected, generation = this.generation
    const part = selected && selected.draft.chatId === chatId && selected.draft.id === id ? selected.parts.find(value => value.item.id === itemId) : undefined
    const source = part?.source
    if (!selected || !part || part.item.kind !== 'video' || !source || !videoCompressor) throw new Error(tr('첨부 선택이 해제되었습니다. 파일을 다시 선택해 주세요.'))
    if (this.editing) throw new Error(tr('동영상을 준비하는 중입니다.'))
    this.editing = true
    try {
      const now = await stat(source.path).catch(() => null)
      if (!now?.isFile() || now.size !== source.size || now.mtimeMs !== source.mtimeMs) throw new Error(tr('원본 동영상이 바뀌었거나 옮겨졌습니다. 동영상을 다시 선택해 주세요.'))
      const result = await videoCompressor(source.path, edit)
      if (generation !== this.generation || this.selected !== selected || !allowed()) {
        if (result.status === 'ok') result.bytes.fill(0)
        throw new Error(tr('첨부 선택이 취소되었습니다.'))
      }
      if (result.status !== 'ok') throw new Error(result.status === 'too-long' ? tr('11분 이하의 동영상을 선택해 주세요.') : tr('동영상을 편집하지 못했습니다.'))
      const bytes = result.bytes
      if (bytes.length >= maxVideoUploadBytes) { bytes.fill(0); throw new Error(tr('편집한 동영상이 50 MB를 넘습니다. 더 짧게 자르거나 화질을 낮춰 주세요.')) }
      if (part.bytes !== source.original) part.bytes.fill(0)
      part.bytes = bytes; part.extension = 'mp4'; part.item.size = bytes.length
      part.upload = { ...part.upload, size: bytes.length, contentType: 'video/mp4', sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64') }
      // B323-c: the edited video at an address of its own, as an edited photo's (replaceImage), so the box reads its
      // frame and length from it past the window's media cache, without a blob: copy the page refuses.
      part.edits = (part.edits ?? 0) + 1
      const previewUrl = `morse://app/${this.previewRoute}/${id}/${itemId}/e${part.edits}`
      selected.draft = { ...selected.draft, size: selected.parts.reduce((sum, value) => sum + value.item.size, 0),
        items: selected.draft.items.map(item => item.id === itemId ? { ...item, size: bytes.length, previewUrl } : item) }
      return selected.draft
    } finally { this.editing = false }
  }
  // A picture copied from a page or another app has no file on disk to point at: HistoryWidget::canSendFiles accepts
  // what the clipboard itself holds (data->hasImage()) and sends it through the same box a dropped file uses. The bytes
  // become the selection here, the way a recorded video message does.
  receive(chatId: string, items: { name: string; bytes: Uint8Array }[], allowed: () => boolean): AttachmentDraft {
    if (this.pending || this.selected) throw new Error(tr('현재 첨부를 보내거나 선택을 취소한 뒤 다시 붙여넣어 주세요.'))
    if (!items.length || items.length > maxPhotoSelection) throw new Error(tr('사진은 최대 {0}장까지 선택해 주세요.', [maxPhotoSelection]))
    if (!allowed()) throw new Error(tr('대화와 연결을 확인해 주세요.'))
    this.clear()
    const id = randomUUID(), parts: StagedPart[] = []
    let retained = false
    try {
      for (const entry of items) {
        const bytes = Buffer.from(entry.bytes)
        try {
          // #478 (가): anything that is not a picture or a video this app sends as one is a file.
          const type = sentAs(bytes, 'media')
          if (items.length > 1 && type.kind === 'video') throw new Error(tr('사진만 묶어 보낼 수 있습니다.'))
          if (type.kind === 'image' && bytes.length >= 10 * 1024 * 1024) throw new Error(tr('사진은 10 MB 미만으로 첨부해 주세요.'))
          if (type.kind === 'video' && bytes.length >= maxVideoUploadBytes) throw new Error(tr('50 MB 미만의 동영상을 붙여넣어 주세요.'))
          if (type.kind === 'file' && bytes.length >= 50 * 1024 * 1024) throw new Error(tr('50 MB 미만의 일반 파일을 선택해 주세요.'))
          const item: AttachmentFile = { id: randomUUID(), name: safeFileName(entry.name || (type.kind === 'file' ? tr('파일') : `${tr('사진')}.${type.extension}`)), kind: type.kind, size: bytes.length }
          parts.push({ item, bytes, extension: type.extension, upload: { ...item, id, chatId, contentType: type.contentType, path: '',
            sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } })
        } catch (error) { bytes.fill(0); throw error }
      }
      // #478 (가): photos pasted with a file are a mixed selection (B518) — the photos an album, the file its own message.
      const mixed = parts.length > 1 && parts.some(part => part.item.kind === 'file')
      // P2 gaps-11 #18: past ten, albums of ten — several messages, each its own id.
      const several = parts.length > maxAlbumPhotos
      const draft: AttachmentDraft = { id, chatId, name: mixed ? tr('항목 {0}개', [parts.length]) : parts.length > 1 ? tr('사진 {0}장', [parts.length]) : parts[0]!.item.name,
        kind: mixed || several ? 'media' : parts[0]!.item.kind, size: parts.reduce((sum, part) => sum + part.item.size, 0),
        items: parts.map(part => ({ ...part.item, ...(part.item.kind === 'file' ? {} : { previewUrl: `morse://app/${this.previewRoute}/${id}/${part.item.id}` }) })) }
      this.selected = { draft, parts }; retained = true
      if (mixed || several) this.remember(id)
      return draft
    } finally { if (!retained) for (const part of parts) part.bytes.fill(0) }
  }
  private remember(id: string): void { this.mixed.add(id); if (this.mixed.size > 32) this.mixed.delete(this.mixed.values().next().value!) }
  // P2 gaps-6 #5: a paste past one message, as tdesktop's sendTextAsFile (history_widget.cpp:1611-1627) — PrepareTextAsFile
  // makes it one «message.txt» (UTF-8) in the files box. It goes as any picked file does (octet-stream, its name kept).
  receiveText(chatId: string, text: string, allowed: () => boolean): AttachmentDraft {
    if (this.pending || this.selected) throw new Error(tr('현재 첨부를 보내거나 선택을 취소한 뒤 다시 붙여넣어 주세요.'))
    if (!allowed()) throw new Error(tr('대화와 연결을 확인해 주세요.'))
    const bytes = Buffer.from(text, 'utf8')
    if (!bytes.length || bytes.length >= 50 * 1024 * 1024) { bytes.fill(0); throw new Error(tr('50 MB 미만의 일반 파일을 선택해 주세요.')) }
    this.clear()
    const id = randomUUID(), item: AttachmentFile = { id: randomUUID(), name: 'message.txt', kind: 'file', size: bytes.length }
    const part: StagedPart = { item, bytes, extension: 'bin', upload: { ...item, id, chatId, contentType: 'application/octet-stream', path: '',
      sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } }
    const draft: AttachmentDraft = { id, chatId, name: item.name, kind: 'file', size: item.size, items: [{ ...item }] }
    this.selected = { draft, parts: [part] }
    return draft
  }
  // A video message recorded in the window arrives as bytes, not a path: it becomes the selection itself.
  adopt(chatId: string, raw: Uint8Array, name: string): AttachmentDraft {
    if (this.pending || this.selected) throw new Error(tr('현재 첨부를 보내거나 선택을 취소한 뒤 다시 녹화해 주세요.'))
    const bytes = Buffer.from(raw)
    let retained = false
    try {
      const type = mediaType(bytes)
      if (type.kind !== 'video' || !bytes.length || bytes.length >= 50 * 1024 * 1024) throw new Error(tr('녹화한 영상 메시지의 형식이나 크기를 확인해 주세요.'))
      this.clear()
      const id = randomUUID(), item: AttachmentFile = { id: randomUUID(), name: safeFileName(name), kind: 'video', size: bytes.length }
      const part: StagedPart = { item, bytes, extension: type.extension, upload: { ...item, id, chatId, contentType: type.contentType, path: '',
        sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null } }
      const draft: AttachmentDraft = { id, chatId, name: item.name, kind: 'video', size: item.size, items: [{ ...item }] }
      this.selected = { draft, parts: [part] }; retained = true
      return draft
    } finally { if (!retained) bytes.fill(0) }
  }
  // One staged file, copied before an asynchronous send: closing the view may clear the selection.
  take(chatId: string, id: string, itemId: string): TakenAttachment | null {
    const selected = this.selected
    const part = selected && selected.draft.chatId === chatId && selected.draft.id === id ? selected.parts.find(value => value.item.id === itemId) : undefined
    return part ? { kind: part.item.kind, name: part.item.name, size: part.item.size, contentType: part.upload.contentType, extension: part.extension, bytes: Buffer.from(part.bytes),
      ...(part.thumb ? { thumb: part.thumb } : {}) } : null
  }
  response(chatId: string, path: string, request: Request): Response {
    const keys = path.split('/'), [id, itemId] = keys
    const selected = this.selected
    // A picture or a video is read at its first address or at the one its newest edit gave it (B323); an older edit's is gone.
    const part = selected && selected.draft.chatId === chatId && selected.draft.id === id && (keys.length === 2 || /^e\d{1,4}$/.test(keys[2] ?? ''))
      ? selected.parts.find(part => part.item.id === itemId && (part.item.kind === 'image' || part.item.kind === 'video') &&
        (keys.length === 2 || (keys.length === 3 && keys[2] === `e${part.edits ?? 0}`))) : undefined
    if (part?.item.kind === 'video') return rangeResponse(part.bytes, part.upload.contentType, request)
    if (part?.later && !part.bytes.length && request.method === 'GET') return heldResponse(part.later, part.upload.contentType)
    const originalPart = selected && selected.draft.chatId === chatId && selected.draft.id === id && keys.length === 3 && keys[2] === 'original'
      ? selected.parts.find(part => part.item.id === itemId && (part.item.kind === 'video' ? part.source : part.item.kind === 'image')) : undefined
    if (originalPart?.source) return rangeResponse(originalPart.source.original, originalPart.source.contentType, request)
    // B518: a picture's edits start from it as picked (the staged bytes until the first replacement).
    if (originalPart && request.method === 'GET') {
      const held = originalPart.heldOriginal ?? (originalPart.later && !originalPart.bytes.length ? originalPart.later : undefined)
      if (held) return heldResponse(held, originalPart.heldOriginal?.contentType ?? originalPart.upload.contentType)
      const original = originalPart.original?.bytes ?? originalPart.bytes, contentType = originalPart.original?.contentType ?? originalPart.upload.contentType
      return new Response(new Uint8Array(original), { headers: { 'Content-Type': contentType, 'Content-Length': String(original.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
    }
    if (request.method !== 'GET' || !part) return new Response(null, { status: 403 })
    return new Response(new Uint8Array(part.bytes), { headers: { 'Content-Type': part.upload.contentType,
      'Content-Length': String(part.bytes.length), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
  }
  pick(chatId: string, mode: AttachmentPickMode, allowed: () => boolean, choose: () => Promise<string[] | null>): Promise<AttachmentDraft | null> {
    if (this.pending) return Promise.reject(new Error(tr('파일을 선택 중입니다.')))
    return this.stage(chatId, mode, allowed, choose)
  }
  private async stage(chatId: string, requested: AttachmentPickMode, allowed: () => boolean, choose: () => Promise<string[] | null>): Promise<AttachmentDraft | null> {
    let mode: AttachmentMode = requested === 'any' ? 'media' : requested
    if (this.pending) throw new Error(tr('파일을 선택 중입니다.'))
    this.clear(); this.pending = true
    const generation = this.generation, id = randomUUID(), parts: StagedPart[] = []
    let bytes: Buffer | null = null, retained = false, mixed = false
    try {
      if (!allowed()) throw new Error(tr('대화와 연결을 확인해 주세요.'))
      const paths = await choose()
      if (!paths?.length) return null
      // P2 gaps-6 #6: one window of every file (⌘/Ctrl+O, tdesktop chooseAttach) — photos and videos alone go as photos (the
      // album's rules below, its ten too), anything else among them and all of them go as files (storage_media_prepare.cpp).
      if (requested === 'any') {
        const kinds = await Promise.all(paths.map(pickedKind))
        if (generation !== this.generation || !allowed()) throw new Error(tr('첨부 선택이 취소되었습니다.'))
        mode = kinds.every(kind => kind !== null) ? 'media' : 'file'
      }
      // «사진 또는 동영상» picks up to ten (tdesktop chooseAttach PhotoVideoFilesFilter, history_widget.cpp:6462-6464):
      // photos alone are one album; B518 — with a video among them, all of them are one selection in one box (tdesktop
      // SendFilesBox shows every file it was given), sent in their order (sendGroups). Each video is prepared in turn.
      // P2 gaps-11 #18: photos alone up to a hundred, as albums of ten; with a video among them, ten as before.
      if (mode === 'media' && paths.length > 1) {
        if (paths.length > maxPhotoSelection) throw new Error(tr('사진은 최대 {0}장까지 선택해 주세요.', [maxPhotoSelection]))
        const kinds = await Promise.all(paths.map(pickedKind))
        if (generation !== this.generation || !allowed()) throw new Error(tr('첨부 선택이 취소되었습니다.'))
        // #478 (가): one that is neither goes along as a file of its own (below), the rest as they are.
        if (paths.length > (kinds.every(kind => kind === 'image') ? maxPhotoSelection : maxAlbumPhotos)) throw new Error(tr('사진과 동영상은 최대 {0}개까지 선택해 주세요.', [maxAlbumPhotos]))
        if (kinds.every(kind => kind === 'image')) mode = 'album'
        else mixed = true
      }
      // Review 11-20 23:1x (D1): «파일» takes several with no cap, as tdesktop's GetOpenPaths of ReadFiles (core/file_utilities.cpp
      // :400-401; past an album the rest wait, storage_media_prepare.cpp:404-410) — each its own message, in their order.
      if (mode !== 'file' && paths.length > (mode === 'album' ? maxPhotoSelection : mixed ? maxAlbumPhotos : 1)) throw new Error(tr('사진은 최대 {0}장까지 선택해 주세요.', [mode === 'album' ? maxPhotoSelection : maxAlbumPhotos]))
      // Review 11-21 00:1x: several files are held as their paths, each read on its turn (load) — tdesktop keeps a picked file
      // as its path and reads it when it goes (PreparedFile.path → FileLoadTask; PrepareMediaList stats only,
      // storage_media_prepare.cpp:360-410). One file is read now, as before.
      const later = mode === 'file' && paths.length > 1
      for (const [index, path] of paths.entries()) {
        if (generation !== this.generation || !allowed()) throw new Error(tr('계정 또는 대화가 변경되었습니다.'))
        const info = await stat(path)
        if (!info.isFile()) throw new Error(tr('폴더가 아닌 일반 파일을 선택해 주세요.'))
        // P2 gaps-11 #18 (storage_media_prepare.cpp:404-410): past the first album the photos wait as their paths.
        if (mode === 'album' && index >= maxAlbumPhotos) {
          if (info.size <= 0 || info.size >= 10 * 1024 * 1024) throw new Error(tr('사진은 각각 10 MB 미만으로 첨부해 주세요.'))
          const held: HeldFile = { path, size: info.size, mtimeMs: info.mtimeMs }, type = await heldPhotoType(path, held)
          if (generation !== this.generation || !allowed()) throw new Error(tr('첨부 선택이 취소되었습니다.'))
          const item: AttachmentFile = { id: randomUUID(), name: safeFileName(basename(path)), kind: 'image', size: info.size }
          parts.push({ item, bytes: Buffer.alloc(0), extension: type.extension, later: held,
            upload: { ...item, id, chatId, contentType: type.contentType, path: '', sha256: '', md5: '', session: null } })
          continue
        }
        if (later) {
          if (info.size >= 50 * 1024 * 1024) throw new Error(tr('50 MB 미만의 일반 파일을 선택해 주세요.'))
          const item: AttachmentFile = { id: randomUUID(), name: safeFileName(basename(path)), kind: 'file', size: info.size }
          parts.push({ item, bytes: Buffer.alloc(0), extension: 'bin', later: { path, size: info.size, mtimeMs: info.mtimeMs },
            upload: { ...item, id, chatId, contentType: 'application/octet-stream', path: '', sha256: '', md5: '', session: null } })
          continue
        }
        if (generation !== this.generation || !allowed()) throw new Error(tr('첨부 선택이 취소되었습니다.'))
        // The second stat checks the opened handle. Nonblocking open prevents
        // a regular file replaced by a FIFO from hanging the preparation.
        const source = await open(path, constants.O_RDONLY | constants.O_NONBLOCK)
        let compressed: Buffer | null = null, prepared: { size: number; mtimeMs: number } | null = null
        try {
          const before = await source.stat()
          const header = Buffer.alloc(16)
          // B375: what the file is, read whether or not this platform can make a video smaller — Windows has no helper to,
          // and a video over the limit is told as a video there, not as «일반 파일».
          const sniffed = mode === 'media' && before.isFile() ? (await source.read(header, 0, 16, 0)).bytesRead : 0
          let video = false
          try { video = sniffed === 16 && mediaType(header).kind === 'video' } catch { /* Not a picture or a video the app sends as one. */ }
          if (video && !videoCompressor && before.size >= maxVideoUploadBytes) throw new Error(tr('50 MB 미만의 동영상을 선택해 주세요.'))
          if (video && videoCompressor) {
            if (before.size >= maxVideoSourceBytes) throw new Error(tr('600 MB 미만의 동영상을 선택해 주세요.'))
            const result = await videoCompressor(path)
            if (generation !== this.generation || !allowed()) { if (result.status === 'ok') result.bytes.fill(0); throw new Error(tr('첨부 선택이 취소되었습니다.')) }
            const now = await source.stat()
            if (now.size !== before.size || now.mtimeMs !== before.mtimeMs) { if (result.status === 'ok') result.bytes.fill(0); throw new Error(tr('선택한 파일이 변경되었습니다. 다시 선택해 주세요.')) }
            if (result.status === 'too-long') throw new Error(tr('11분 이하의 동영상을 선택해 주세요.'))
            prepared = { size: before.size, mtimeMs: before.mtimeMs }
            // The compressed copy goes out unless the original is already smaller and fits.
            if (result.status === 'ok' && result.bytes.length < maxVideoUploadBytes && (result.bytes.length < before.size || before.size >= maxVideoUploadBytes)) compressed = result.bytes
            else if (result.status === 'ok') result.bytes.fill(0)
            if (!compressed && before.size >= maxVideoUploadBytes) throw new Error(result.status === 'ok' ? tr('압축한 동영상도 50 MB를 넘습니다. 더 짧은 동영상을 선택해 주세요.') : tr('동영상을 압축하지 못했습니다. 50 MB 미만의 동영상을 선택해 주세요.'))
          }
          const limit = (mode === 'album' ? 10 : 50) * 1024 * 1024
          if (!before.isFile() || (!compressed && before.size >= limit)) throw new Error(mode === 'album' ? tr('사진은 각각 10 MB 미만으로 첨부해 주세요.') : tr('50 MB 미만의 일반 파일을 선택해 주세요.'))
          if (compressed) { bytes = compressed; compressed = null }
          else {
            const buffer = Buffer.alloc(before.size + 1)
            bytes = buffer
            let count = 0
            while (count < buffer.length) {
              if (generation !== this.generation || !allowed()) throw new Error(tr('첨부 선택이 취소되었습니다.'))
              const part = await source.read(buffer, count, buffer.length - count, count)
              if (!part.bytesRead) break
              count += part.bytesRead
            }
            const after = await source.stat()
            if (count !== before.size || after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error(tr('선택한 파일이 변경되었습니다. 다시 선택해 주세요.'))
            bytes = buffer.subarray(0, count)
          }
        } finally { compressed?.fill(0); await source.close() }
        const type = sentAs(bytes, mode)
        if (mode === 'album' && type.kind !== 'image') throw new Error(tr('사진 묶음에는 사진만 선택해 주세요.'))
        if (type.kind === 'image' && bytes.length >= 10 * 1024 * 1024) throw new Error(tr('사진은 10 MB 미만으로 첨부해 주세요.'))
        const item: AttachmentFile = { id: randomUUID(), name: safeFileName(basename(path)), kind: type.kind, size: bytes.length }
        // #539: a file picked «파일로» is pictured from its path now, as one held for later is on its turn (load).
        const thumb = type.kind === 'file' ? await this.fileThumbnail(path) : ''
        parts.push({ item, bytes, extension: type.extension, ...(thumb ? { thumb } : {}), upload: { ...item, id, chatId, contentType: type.contentType, path: '',
          sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null },
          ...(prepared && type.kind === 'video' ? { source: { path, ...prepared, original: bytes, contentType: type.contentType } } : {}) })
        bytes = null
      }
      if (generation !== this.generation || !allowed()) throw new Error(tr('첨부 선택이 취소되었습니다.'))
      const several = mode === 'album' && parts.length > maxAlbumPhotos
      const draft: AttachmentDraft = { id, chatId, name: mixed ? parts.some(part => part.item.kind === 'file') ? tr('항목 {0}개', [parts.length]) : tr('사진·동영상 {0}개', [parts.length]) : parts.length > 1 ? mode === 'file' ? tr('파일 {0}개', [parts.length]) : tr('사진 {0}장', [parts.length]) : parts[0]!.item.name,
        kind: mixed || several ? 'media' : parts[0]!.item.kind, size: parts.reduce((sum, part) => sum + part.item.size, 0),
        items: parts.map(part => ({ ...part.item, ...(part.item.kind === 'image' || part.item.kind === 'video' ? { previewUrl: `morse://app/${this.previewRoute}/${id}/${part.item.id}` } : {}),
          ...(part.source || part.item.kind === 'image' ? { originalUrl: `morse://app/${this.previewRoute}/${id}/${part.item.id}/original` } : {}) })) }
      this.selected = { draft, parts }; retained = true
      // Several files are several messages too (D1), named and kept as a mixed selection is — and photos past ten (gaps-11 #18).
      if (mixed || several || (mode === 'file' && parts.length > 1)) this.remember(id)
      return draft
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error) throw new Error(tr('파일을 읽지 못했습니다. 접근 권한과 파일 위치를 확인한 뒤 다시 선택해 주세요.'))
      throw error
    } finally {
      bytes?.fill(0)
      if (!retained) for (const part of parts) part.bytes.fill(0)
      this.pending = false
    }
  }
}
