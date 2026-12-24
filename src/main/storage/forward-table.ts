import type Database from 'better-sqlite3-multiple-ciphers'
import { createHash } from 'node:crypto'
import { forwardRequest, type ForwardRequest } from '../../shared/forward'
import { outgoingText } from '../../shared/validation'
import type { TextSendWire } from '../../shared/model'
import { maxForwardCopies } from '../../shared/forward-batch'
import { copiesQueued } from './queued-counts'
import { textDigest } from '../messaging/text-identity'
import type { PreparedForwardMedia } from './forward-media-protocol'
import { forwardedFields, forwardMediaDigest, insertForwardMedia } from './forward-media-table'
import { sharedObjectForm } from '../media/storage-place'
import { mediaMetadata, type MediaMetadata } from '../../shared/media-metadata'
import type { MediaSendWire } from '../../shared/model'
import { storageNow } from './storage-clock'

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
    if (copiesQueued(db) + request.targets.length > maxForwardCopies) throw Object.assign(new Error('Forward capacity'), { deliveryCode: 'capacity' })
    for (const target of request.targets) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(target.messageId)) throw conflict()
    if (command.kind === 'enqueue-forward-media') {
      insertForwardMedia(db, uid, request, command.media)
      db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
      return
    }
    const insert = db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state,forward_operation_id) VALUES(?,?,?,?,?,'queued',?)")
    const createdAt = storageNow()
    for (const target of request.targets) {
      // The existing server contract carries a new text message, with no
      // source-author identity, source reply, reactions or source attachment URL.
      const wire: TextSendWire = { id: target.messageId, chatId: target.chatId, senderId: uid, type: 'text', text: command.text,
        isSilent: command.isSilent, isEncrypted: false, protocolVersion: 3, ...forwardedFields(request) }
      insert.run(wire.id, wire.chatId, JSON.stringify(wire), textDigest(wire), createdAt, request.id)
    }
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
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
    const rows = request.targets.reduce((sum, target) => sum + (wiresOf.get(target.chatId)?.length ?? 1), 0)
    if (copiesQueued(db) + rows > maxForwardCopies) throw Object.assign(new Error('Forward capacity'), { deliveryCode: 'capacity' })
    for (const target of request.targets) for (const id of wiresOf.get(target.chatId)?.map(wire => wire.id) ?? [target.messageId]) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(id)) throw conflict()
    const insert = db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state,forward_operation_id) VALUES(?,?,?,?,?,'queued',?)")
    const createdAt = storageNow()
    for (const target of request.targets) {
      const media = wiresOf.get(target.chatId)
      if (media) { for (const wire of media) insert.run(wire.id, wire.chatId, JSON.stringify(wire), textDigest(wire), createdAt, request.id); continue }
      const wire: TextSendWire = { id: target.messageId, chatId: target.chatId, senderId: uid, type: 'text', text: words ? words.text : command.text, isSilent: false, isEncrypted: false, protocolVersion: 3,
        ...(words ? { isForwarded: true as const, forwardSource: { kind: 'channel' as const, roomId: words.source.channelId, messageId: words.source.postId } } : {}) }
      if (target.peerUid !== undefined) {
        if (typeof target.peerUid !== 'string' || !target.peerUid || target.peerUid === uid) throw new Error('Invalid share card')
        wire.peerUid = target.peerUid; wire.chatType = 'direct'
        const seconds = command.newChatAutoDelete ?? 0
        if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error('Invalid share card')
        if (seconds > 0) { wire.autoDeleteSeconds = seconds; wire.autoDeleteMyOnly = false }
      }
      insert.run(wire.id, wire.chatId, JSON.stringify(wire), textDigest(wire), createdAt, request.id)
    }
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
  })()
}
