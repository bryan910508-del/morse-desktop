import type Database from 'better-sqlite3-multiple-ciphers'
import { createHash } from 'node:crypto'
import { forwardRequest, type ForwardRequest } from '../../shared/forward'
import { outgoingText } from '../../shared/validation'
import type { TextSendWire, ForwardWireSource, SendWire } from '../../shared/model'
import type { PreparedForwardMedia } from './forward-media-protocol'
import { forwardedFields, forwardMediaDigest, forwardMediaMeta, forwardMediaUploads } from './forward-media-table'
import { sharedObjectForm } from '../media/storage-place'
import { mediaMetadata, type MediaMetadata } from '../../shared/media-metadata'
import type { MediaSendWire } from '../../shared/model'
import { storageNow } from './storage-clock'
import { feedForwardJobs, forwardOriginalsFit, insertForwardJob } from './forward-job-table'
import { forwardWireSource } from '../../shared/channel-inquiries'

export type ForwardCommand =
  | { kind: 'forward-known'; request: ForwardRequest }
  | { kind: 'enqueue-forward'; request: ForwardRequest; text: string; isSilent: boolean }
  | { kind: 'enqueue-forward-media'; request: ForwardRequest; media: PreparedForwardMedia }
// Review 11-24 19:2x (B585 (다), step 1): a channel post's share card into chats — each chat's own text, with no forward
// header (iOS sendChannelPlaintext writes a plain text message), kept once per operation as a forward is.
// Step 1b: a target with peerUid is a 1:1 this account opened that the server has not made yet — this card makes it, as a
// first message does (outbox enqueue: peerUid, chatType 'direct', the device's auto-delete default for a new chat).
export interface ShareTextRequest { id: string; targets: { chatId: string; messageId: string; peerUid?: string }[] }
// Step 2 (B585 (다), contracts/B585-channel-forward.md §3): the chats the server shared the post with get its copies instead —
// in the post's order, the first under the chat's own id and the next under ids made from it (the same again on a retry),
// each isForwarded with forwardSource {kind 'channel', roomId: the channel, messageId: the post}.
// One message of a post's copies (§3 «대화 사본 꼴»), as main makes it (accounts/forward-media-share.ts channelPostCopies).
// Review 11-24 19:4x ②: no thumbnail address on a copy (thumbData only); fileSize optional.
export interface ChannelCopy { kind: 'image' | 'video'; urls: string[]; caption: string; metadata: MediaMetadata; fileSize?: number }
export interface ChannelCopies { source: { channelId: string; postId: string }; copies: Record<string, ChannelCopy[]> }
// Backlog #37 ③: a post of words alone — every chat, a 1:1 not made yet too, gets its words as a forwarded text message headed
// by the post instead of the card (accounts/forward-media-share.ts channelPostWords; Android ChannelPostForward.textCopy).
export interface ChannelText { source: { channelId: string; postId: string }; text: string }
export type ShareTextCommand = { kind: 'share-text-known'; request: ShareTextRequest } | { kind: 'enqueue-share-text'; request: ShareTextRequest; text: string; newChatAutoDelete?: number; channelCopies?: ChannelCopies; channelText?: ChannelText; copiesOnly?: true }
const copyAddress = (raw: unknown): raw is string => sharedObjectForm(raw, ['chat_media', 'chat_videos'])
const shareId = /^[A-Za-z0-9_-]{1,160}$/
// The id of the index-th copy in a chat: the chat's own for the first, else one made from it (a UUID's shape).
export function channelCopyId(messageId: string, index: number): string {
  if (!index) return messageId
  const hex = createHash('sha256').update(`${messageId}:${index}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}
function channelCopyWires(uid: string, target: { chatId: string; messageId: string }, source: ChannelCopies['source'], copies: ChannelCopy[]): MediaSendWire[] {
  if (!shareId.test(source.channelId) || !shareId.test(source.postId) || !Array.isArray(copies) || !copies.length || copies.length > 20) throw new Error('Invalid channel copies')
  return copies.map((copy, index) => {
    if ((copy.kind !== 'image' && copy.kind !== 'video') || !Array.isArray(copy.urls) || !copy.urls.length || copy.urls.length > (copy.kind === 'image' ? 10 : 1) ||
        !copy.urls.every(copyAddress) || typeof copy.caption !== 'string' || copy.caption.length > 3000 || (index > 0 && copy.caption) ||
        'thumbnailUrl' in copy || (copy.kind === 'video' ? copy.fileSize !== undefined && (!Number.isSafeInteger(copy.fileSize) || copy.fileSize <= 0) : copy.fileSize !== undefined)) throw new Error('Invalid channel copies')
    const metadata = mediaMetadata(copy.metadata, copy.kind, copy.urls.length)
    if (copy.urls.length < 2) delete metadata.thumbDatas
    const url = copy.urls[0]!, caption = copy.caption ? copy.kind === 'image' ? { imageCaption: copy.caption } : { videoCaption: copy.caption } : {}
    return { id: channelCopyId(target.messageId, index), chatId: target.chatId, senderId: uid, type: copy.kind, text: url, mediaUrl: url,
      ...(copy.urls.length > 1 ? { mediaKeys: [...copy.urls] } : {}), isSilent: false, isEncrypted: false, protocolVersion: 3,
      isForwarded: true, forwardSource: { kind: 'channel', roomId: source.channelId, messageId: source.postId }, ...metadata,
      ...(copy.fileSize !== undefined ? { fileSize: copy.fileSize } : {}), ...caption }
  })
}
const hash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const conflict = (): Error => Object.assign(new Error('Forward identity conflict'), { deliveryCode: 'conflict' })

export function executeForward(db: Database.Database, uid: string, command: ForwardCommand): unknown {
  const request = forwardRequest(command.request), digest = hash({ uid, request })
  return db.transaction(() => {
    const old = db.prepare('SELECT request_digest,content_digest FROM forward_receipts WHERE operation_id=?').get(request.id) as
      { request_digest: string; content_digest: string } | undefined
    if (old && old.request_digest !== digest) throw conflict()
    if (command.kind === 'forward-known') return Boolean(old)
    if (command.kind === 'enqueue-forward') {
      outgoingText(command.text)
      if (typeof command.isSilent !== 'boolean') throw new Error('Invalid forward source')
    }
    const content = command.kind === 'enqueue-forward-media' ? forwardMediaDigest(command.media) : hash({ text: command.text, isSilent: command.isSilent })
    if (old) { if (old.content_digest !== content) throw conflict(); return }
    for (const target of request.targets) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(target.messageId)) throw conflict()
    // Backlog #53 step 4-b: a medium goes as a forward job too. Its bytes are kept once (forward_job_parts) when some chat's
    // copy uploads them, and copied into that chat's own upload at its turn (forward-job-table.ts feedForwardJobs).
    if (command.kind === 'enqueue-forward-media') {
      const media = command.media, uploads = forwardMediaUploads(media, request.targets.map(target => target.chatId))
      if (uploads && !media.parts.length) throw new Error('Forward media bytes missing')
      forwardOriginalsFit(db, uploads ? media.parts.reduce((sum, part) => sum + part.bytes.length, 0) : 0)
      db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
      insertForwardJob(db, uid, request.id, { kind: 'media', items: [{ kind: 'media', media: forwardMediaMeta(media), source: request.source, ...(request.drop ? { drop: request.drop } : {}) }] },
        request.targets.map(target => ({ chatId: target.chatId, messageIds: [target.messageId] })), uploads ? [{ item: 0, bytes: media.parts.map(part => part.bytes) }] : [])
      return
    }
    // Backlog #53 step 2: the copies go as a forward job (forward-job-table.ts), chat by chat as the queue has room. Each is
    // the new text message the server contract carries — no source-author identity, source reply, reactions or source
    // attachment URL — the header fields the forward's own (forwardedFields).
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
    const forwarded = forwardedFields(request) as { isForwarded?: true; forwardSource?: ForwardWireSource }
    const items = [{ text: command.text, isSilent: command.isSilent, ...(forwarded.isForwarded && forwarded.forwardSource ? { forwarded: { isForwarded: true as const, forwardSource: forwarded.forwardSource } } : {}) }]
    db.prepare('INSERT INTO forward_jobs(operation_id,content,targets,next,created_at) VALUES(?,?,?,0,?)')
      .run(request.id, JSON.stringify({ kind: 'texts', items, origin: [forwardWireSource(request.source)] }), JSON.stringify(request.targets.map(target => ({ chatId: target.chatId, messageIds: [target.messageId] }))), storageNow())
    feedForwardJobs(db, uid)
    // No compose draft or reply selection belongs to this independent batch.
  })()
}
export function executeShareText(db: Database.Database, uid: string, command: ShareTextCommand): unknown {
  const request = command.request
  if (!request || typeof request.id !== 'string' || !request.id || !Array.isArray(request.targets) || !request.targets.length) throw new Error('Invalid share card')
  const digest = hash({ uid, shareText: request })
  return db.transaction(() => {
    const old = db.prepare('SELECT request_digest,content_digest FROM forward_receipts WHERE operation_id=?').get(request.id) as
      { request_digest: string; content_digest: string } | undefined
    if (old && old.request_digest !== digest) throw conflict()
    if (command.kind === 'share-text-known') return Boolean(old)
    outgoingText(command.text)
    const copies = command.channelCopies, words = command.channelText
    if (words !== undefined && (copies || !words || !words.source || !shareId.test(words.source.channelId) || !shareId.test(words.source.postId) ||
        typeof words.text !== 'string' || !words.text || outgoingText(words.text) !== words.text)) throw new Error('Invalid channel text')
    const wiresOf = new Map(request.targets.flatMap(target => {
      const own = copies?.copies[target.chatId]
      if (!own) return []
      if (target.peerUid !== undefined) throw new Error('Invalid channel copies')
      return [[target.chatId, channelCopyWires(uid, target, copies!.source, own)] as const]
    }))
    if (copies && Object.keys(copies.copies).some(chatId => !request.targets.some(target => target.chatId === chatId))) throw new Error('Invalid channel copies')
    // Backlog #37 ①-가: a subscribers-only post's link opens for subscribers only — no chat of it is given the card.
    if (command.copiesOnly && !words && request.targets.some(target => !wiresOf.has(target.chatId))) throw new Error('Invalid channel copies')
    const content = hash(copies ? { shareText: command.text, channelCopies: copies } : words ? { shareText: command.text, channelText: words } : { shareText: command.text })
    if (old) { if (old.content_digest !== content) throw conflict(); return }
    for (const target of request.targets) for (const id of wiresOf.get(target.chatId)?.map(wire => wire.id) ?? [target.messageId]) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(id)) throw conflict()
    // Backlog #53 step 4-a: each chat's wires are made here as before — its card, or the post's copies there — and go as a
    // forward job (forward-job-table.ts), chat by chat as the queue has room.
    const jobTargets: { chatId: string; messageIds: string[]; wires: SendWire[] }[] = []
    for (const target of request.targets) {
      const media = wiresOf.get(target.chatId)
      if (media) { jobTargets.push({ chatId: target.chatId, messageIds: media.map(wire => wire.id), wires: media }); continue }
      const wire: TextSendWire = { id: target.messageId, chatId: target.chatId, senderId: uid, type: 'text', text: words ? words.text : command.text, isSilent: false, isEncrypted: false, protocolVersion: 3,
        ...(words ? { isForwarded: true as const, forwardSource: { kind: 'channel' as const, roomId: words.source.channelId, messageId: words.source.postId } } : {}) }
      if (target.peerUid !== undefined) {
        if (typeof target.peerUid !== 'string' || !target.peerUid || target.peerUid === uid) throw new Error('Invalid share card')
        wire.peerUid = target.peerUid; wire.chatType = 'direct'
        const seconds = command.newChatAutoDelete ?? 0
        if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error('Invalid share card')
        if (seconds > 0) { wire.autoDeleteSeconds = seconds; wire.autoDeleteMyOnly = false }
      }
      jobTargets.push({ chatId: target.chatId, messageIds: [wire.id], wires: [wire] })
    }
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
    // C ⓔ: a post's copies or words name the post, read again as the job goes; a card alone (a public post's link) none.
    const post = copies?.source ?? words?.source
    db.prepare('INSERT INTO forward_jobs(operation_id,content,targets,next,created_at) VALUES(?,?,?,0,?)').run(request.id,
      JSON.stringify({ kind: 'wires', ...(post ? { origin: [{ kind: 'channel', roomId: post.channelId, messageId: post.postId }] } : {}) }), JSON.stringify(jobTargets), storageNow())
    feedForwardJobs(db, uid)
  })()
}
