import type Database from 'better-sqlite3-multiple-ciphers'
import { createHash } from 'node:crypto'
import { forwardRequest, type ForwardRequest } from '../../shared/forward'
import { identifier, outgoingText } from '../../shared/validation'
import type { TextSendWire, ForwardWireSource, SendWire } from '../../shared/model'
import type { PreparedForwardMedia } from './forward-media-protocol'
import { forwardedFields, forwardMediaDigest, forwardMediaMeta, forwardMediaUploads } from './forward-media-table'
import { sharedObjectForm } from '../media/storage-place'
import { mediaMetadata, type MediaMetadata } from '../../shared/media-metadata'
import type { MediaSendWire } from '../../shared/model'
import { storageNow } from './storage-clock'
import { feedForwardJobs, forwardOriginalsFit, insertForwardJob, jobTopic } from './forward-job-table'
import { forwardWireSource } from '../../shared/channel-inquiries'
import type { PostCard } from '../../shared/post-card'
import type { ForwardComment } from './forward-comment'

export type ForwardCommand =
  | { kind: 'forward-known'; request: ForwardRequest }
  // Decide-86b F4: `topics` — each forum target's topic, beside the request so a retry stays the same request.
  | { kind: 'enqueue-forward'; request: ForwardRequest; text: string; isSilent: boolean; event?: import('../../shared/event-date').EventFields; postCard?: PostCard; topics?: Readonly<Record<string, string>>; comment?: ForwardComment }
  | { kind: 'enqueue-forward-media'; request: ForwardRequest; media: PreparedForwardMedia; topics?: Readonly<Record<string, string>>; comment?: ForwardComment }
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
// #993 (accounts/channel-post-share.ts planPostShare): what each chat gets of the post — its copies, and its words after them when they are too long for a
// caption, its words alone, or its card. A chat with none gets the link, where `link` says it can open it. The card is only for this device's own
// bubble until the server's message is here (outbox.ts takes it off as it sends).
export interface ChannelPostSend { copies?: ChannelCopy[]; words?: string; card?: PostCard }
export interface ChannelPostSends { source: { channelId: string; postId: string }; sends: Record<string, ChannelPostSend>; link: boolean }
export type ShareTextCommand = { kind: 'share-text-known'; request: ShareTextRequest } | { kind: 'enqueue-share-text'; request: ShareTextRequest; text: string; newChatAutoDelete?: number; channelCopies?: ChannelCopies; channelText?: ChannelText; copiesOnly?: true; channelPost?: ChannelPostSends; comment?: ForwardComment }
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
    const content = command.kind === 'enqueue-forward-media' ? forwardMediaDigest(command.media) : hash({ text: command.text, isSilent: command.isSilent, ...(command.event ? { event: command.event } : {}) })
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
        request.targets.map(target => ({ chatId: target.chatId, messageIds: [target.messageId], ...jobTopic(command.topics, target.chatId) })), uploads ? [{ item: 0, bytes: media.parts.map(part => part.bytes) }] : [])
      return
    }
    // Backlog #53 step 2: the copies go as a forward job (forward-job-table.ts), chat by chat as the queue has room. Each is
    // the new text message the server contract carries — no source-author identity, source reply, reactions or source
    // attachment URL — the header fields the forward's own (forwardedFields).
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
    const card = command.postCard, forwarded = forwardedFields(card ? { source: request.source } : request) as { isForwarded?: true; forwardSource?: ForwardWireSource }
    const items = [{ text: command.text, isSilent: command.isSilent, ...(command.event ? { event: command.event } : {}), ...(forwarded.isForwarded && forwarded.forwardSource ? { forwarded: { isForwarded: true as const, forwardSource: forwarded.forwardSource, ...(card ? { postCard: card } : {}) } } : {}) }]
    db.prepare('INSERT INTO forward_jobs(operation_id,content,targets,next,created_at) VALUES(?,?,?,0,?)')
      .run(request.id, JSON.stringify({ kind: 'texts', items, origin: [forwardWireSource(request.source)] }), JSON.stringify(request.targets.map(target => ({ chatId: target.chatId, messageIds: [target.messageId], ...jobTopic(command.topics, target.chatId) }))), storageNow())
    feedForwardJobs(db, uid)
    // No compose draft or reply selection belongs to this independent batch.
  })()
}
// One chat's messages of a post, in order. A 1:1 the server made for them (prepareMorseChatMedia) is named as its first message names it.
function channelPostWires(uid: string, target: { chatId: string; messageId: string }, source: ChannelPostSends['source'], send: ChannelPostSend, text: string, first: object): SendWire[] {
  const { copies, words, card } = send, wires: SendWire[] = copies ? channelCopyWires(uid, target, source, copies) : []
  if (card ? copies || words !== undefined || card.channelId !== source.channelId || card.postId !== source.postId : !copies && words === undefined) throw new Error('Invalid channel post')
  if (words !== undefined && (typeof words !== 'string' || !words || outgoingText(words) !== words)) throw new Error('Invalid channel post')
  if (card || words !== undefined) wires.push({ id: channelCopyId(target.messageId, wires.length), chatId: target.chatId, senderId: uid, type: 'text', text: words ?? text, isSilent: false, isEncrypted: false, protocolVersion: 3,
    isForwarded: true, forwardSource: { kind: 'channel', roomId: source.channelId, messageId: source.postId }, ...(card ? { postCard: card } : {}) })
  return wires.map(wire => ({ ...wire, ...first }))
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
    const copies = command.channelCopies, words = command.channelText, post = command.channelPost
    if (post && (copies || words || !shareId.test(post.source.channelId) || !shareId.test(post.source.postId) || Object.keys(post.sends).some(chatId => !request.targets.some(target => target.chatId === chatId)) ||
        (!post.link && request.targets.some(target => !Object.hasOwn(post.sends, target.chatId))))) throw new Error('Invalid channel post')
    if (words !== undefined && (copies || !words || !words.source || !shareId.test(words.source.channelId) || !shareId.test(words.source.postId) ||
        typeof words.text !== 'string' || !words.text || outgoingText(words.text) !== words.text)) throw new Error('Invalid channel text')
    // A 1:1 not made yet: whom it is with, and this device's auto-delete for a new chat.
    const firstOf = (target: ShareTextRequest['targets'][number]): Partial<Pick<TextSendWire, 'peerUid' | 'chatType' | 'autoDeleteSeconds' | 'autoDeleteMyOnly'>> => {
      if (target.peerUid === undefined) return {}
      if (typeof target.peerUid !== 'string' || !target.peerUid || target.peerUid === uid) throw new Error('Invalid share card')
      const seconds = command.newChatAutoDelete ?? 0
      if (!Number.isSafeInteger(seconds) || seconds < 0) throw new Error('Invalid share card')
      return { peerUid: target.peerUid, chatType: 'direct', ...(seconds > 0 ? { autoDeleteSeconds: seconds, autoDeleteMyOnly: false } : {}) }
    }
    const wiresOf = new Map<string, SendWire[]>(request.targets.flatMap(target => {
      const send = post && Object.hasOwn(post.sends, target.chatId) ? post.sends[target.chatId] : undefined
      if (send) return [[target.chatId, channelPostWires(uid, target, post!.source, send, command.text, firstOf(target))] as const]
      const own = copies?.copies[target.chatId]
      if (!own) return []
      if (target.peerUid !== undefined) throw new Error('Invalid channel copies')
      return [[target.chatId, channelCopyWires(uid, target, copies!.source, own)] as const]
    }))
    if (copies && Object.keys(copies.copies).some(chatId => !request.targets.some(target => target.chatId === chatId))) throw new Error('Invalid channel copies')
    // Backlog #37 ①-가: a subscribers-only post's link opens for subscribers only — no chat of it is given the card.
    if (command.copiesOnly && !words && request.targets.some(target => !wiresOf.has(target.chatId))) throw new Error('Invalid channel copies')
    const content = hash(post ? { shareText: command.text, channelPost: post } : copies ? { shareText: command.text, channelCopies: copies } : words ? { shareText: command.text, channelText: words } : { shareText: command.text })
    if (old) { if (old.content_digest !== content) throw conflict(); return }
    for (const target of request.targets) for (const id of wiresOf.get(target.chatId)?.map(wire => wire.id) ?? [target.messageId]) if (db.prepare('SELECT 1 FROM intents WHERE id=?').get(id)) throw conflict()
    // Backlog #53 step 4-a: each chat's wires are made here as before — its card, or the post's copies there — and go as a
    // forward job (forward-job-table.ts), chat by chat as the queue has room.
    const jobTargets: { chatId: string; messageIds: string[]; wires: SendWire[] }[] = []
    for (const target of request.targets) {
      const media = wiresOf.get(target.chatId)
      if (media) { jobTargets.push({ chatId: target.chatId, messageIds: media.map(wire => wire.id), wires: media }); continue }
      const wire: TextSendWire = { id: target.messageId, chatId: target.chatId, senderId: uid, type: 'text', text: words ? words.text : command.text, isSilent: false, isEncrypted: false, protocolVersion: 3,
        ...(words ? { isForwarded: true as const, forwardSource: { kind: 'channel' as const, roomId: words.source.channelId, messageId: words.source.postId } } : {}), ...firstOf(target) }
      jobTargets.push({ chatId: target.chatId, messageIds: [wire.id], wires: [wire] })
    }
    // #355: the words written in the box, as each chat's first message — the one that makes a 1:1 not made yet — in the same job as what follows them.
    const comment = command.comment
    if (comment) {
      if (outgoingText(comment.text) !== comment.text || typeof comment.isSilent !== 'boolean') throw new Error('Invalid forward comment')
      const used = new Set(jobTargets.flatMap(target => target.messageIds))
      for (const [index, target] of jobTargets.entries()) {
        const id = identifier(comment.messageIds[target.chatId])
        if (used.has(id) || db.prepare('SELECT 1 FROM intents WHERE id=?').get(id)) throw new Error('Invalid forward comment')
        used.add(id); target.messageIds.unshift(id)
        target.wires.unshift({ id, chatId: target.chatId, senderId: uid, type: 'text', text: comment.text, isSilent: comment.isSilent, isEncrypted: false, protocolVersion: 3, ...firstOf(request.targets[index]!) })
      }
    }
    db.prepare('INSERT INTO forward_receipts(operation_id,request_digest,content_digest) VALUES(?,?,?)').run(request.id, digest, content)
    // C ⓔ: a post's copies or words name the post, read again as the job goes; a card alone (a public post's link) none.
    const origin = copies?.source ?? words?.source ?? (post && Object.keys(post.sends).length ? post.source : undefined)
    db.prepare('INSERT INTO forward_jobs(operation_id,content,targets,next,created_at) VALUES(?,?,?,0,?)').run(request.id,
      JSON.stringify({ kind: 'wires', ...(origin ? { origin: [{ kind: 'channel', roomId: origin.channelId, messageId: origin.postId }] } : {}) }), JSON.stringify(jobTargets), storageNow())
    feedForwardJobs(db, uid)
  })()
}
