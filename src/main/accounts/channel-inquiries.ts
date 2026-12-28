import { messageKindLabel } from '../../shared/message-kinds'
import type { MyHistoryClear } from './hidden-chats'
import { createHash, randomUUID } from 'node:crypto'
import type { ChannelInquiriesSnapshot, InquiryAttachmentMode, InquiryAttachmentRequest, InquiryAutoDeleteRequest, InquiryVoiceRequest, InquiryListRequest, InquiryListSnapshot, InquiryMessageItem, InquiryMessageKind, InquiryPhotoRequest, InquiryReactionRequest, InquiryRole, InquirySummary,
  InquiryScheduleRequest, InquiryTargetRequest, InquiryTextRequest, InquiryThreadRequest, InquiryThreadSnapshot, InquiryReadView } from '../../shared/channel-inquiries'
import { inquiryChatMessage, inquiryPreviewText, inquiryQueueChatId, inquiryText, maxInquiryPhotoBytes } from '../../shared/channel-inquiries'
import { millisDown, type HistoryClearRequest } from '../../shared/history-clears'
import type { InquiryRoomNow } from './history-clears'
import type { ForwardMediaSource } from '../media/forward-media'
import type { PreparedForwardMedia } from '../storage/forward-media-protocol'
import { maxScheduleAheadMs } from '../../shared/deferred-send'
import { compareReadCursor, readCovers, readCursor, type ReadCursor } from '../../shared/read-receipts'
import { DeferredMessages, deferredCollections, deferredFields, type DeferredWireValue } from './deferred-messages'
import { ExpiredMessages, nextExpiry } from './expired-messages'
import type { MediaRequest } from '../../shared/media'
import { comparePosition, positionAt, positionMilliseconds, wholeMilliseconds, type MessagePosition, type ReplyPreview } from '../../shared/model'
import { mediaResources, type MediaResource } from '../media/media-document'
import { messageMediaMetadata } from '../media/message-media-metadata'
import { DocumentWriteFailure, FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { autoDeleteLineText, autoDeleteNoticeFields, boolField, documents, documentVersion, inquiryBanPath, mapField, messageEvent, messageForward, messageReactions, numberField, pageQuery, pageSize, pinnedMessageIds, positionValue, ReadFailure, stringField, timestamp, type FirestoreDocument, type HeldRoom, type ReadDialog, type WireObject } from '../network/firestore-values'
import { serverNow } from '../network/server-clock'
import { eventShown, eventWire, shownWords, type EventFields } from '../../shared/event-date'
import { autoDeleteNoticeText, autoDeleteWirePrefix } from '../../shared/auto-delete-notice'
import { FloodWaited, MessageMutationFailure } from '../network/contracts'
import { editMessageText } from '../network/message-edit-api'
import { setMessageReaction } from '../network/message-reaction-api'
import { autoDeleteSecondsValue } from '../../shared/chat-auto-delete'
import { freePinLimit } from '../../shared/pinned-messages'
import { inquiryAttachmentExtension, inquiryAttachmentPath, maxInquiryAttachmentBytes } from '../network/inquiry-photo-upload-api'
import type { InquirySendRequest } from './inquiry-sends'
import { AttachmentStaging } from '../media/attachment-staging'
import { forwardMediaFormat } from '../media/forward-media-format'
import { forwardedCopy } from '../../shared/forward'
import { mediaType } from '../media/media-type'
import { maxVoiceCaptureBytes } from '../../shared/voice-capture'
import { stickerSidePx } from '../../shared/stickers'
import type { AttachmentDraft, VideoFacts } from '../../shared/uploads'
import { callMorseFunction } from '../network/morse-callable'
import type { PeoplePhotoResolver } from './channel-people-photos'
import type { ContactCreateFields } from '../network/participant-contact-write'
import { ReactionUpdates } from './reaction-updates'
import { InquiryHistory, inquiryLiveLimit, inquiryRowPosition, type KeptInquiry } from './inquiry-history'
import { keptHistoryLimit } from './kept-histories'
import { AheadQueue, latestPage } from './rooms-ahead'
import { MessageSearch, type SearchSpace } from './message-search'
import type { SearchSnapshot } from '../../shared/search'
import { tr } from '../../shared/i18n'
import { entryPassingFailure, inquiryReadAgain, inquiryReadCut, liveOrBack, retryDelay } from './entry-wait'
import { reachability } from '../network/reachability'
import { recordHistoryStep } from '../platform/history-diagnostics'

interface Inquiry extends InquirySummary { role: InquiryRole; cutoff: number | null; autoDeleteSeconds: number; autoDeleteMyOnly: boolean; outboxRead: ReadCursor | null; readTill: ReadCursor | null }
interface ListState { request: InquiryListRequest; stop: (() => void) | null; value: InquiryListSnapshot }
// The listened documents stay so an explicit photo selection can be resolved against the same row.
interface ThreadState { request: InquiryThreadRequest; stop: (() => void) | null; roomStop: (() => void) | null; banStop?: () => void; inquiry: Inquiry | null
  // #479: the room document as last known (its read, then its watch), kept with the live page as the room closes.
  roomDoc?: FirestoreDocument
  // Self-review 18 F2 (review 21:2x): the read the server took from here, and the one on its way, by place (createdAt, id) —
  // tdesktop's inboxReadBefore and sentReadTill (history.cpp:3816-3827, data_histories.cpp:286-289, :740). A place, not a
  // row: the row may leave the window (a deletion, a search's read around it) and still nothing at or before it is sent.
  marked: ReadCursor | null; sending: ReadCursor | null
  // Review 10:5x D-1: the message a read decided in front while the read before it was on its way — sent once that one ends.
  decided?: ReadCursor
  // B618: what the room's window last said it shows (null until it says).
  view: InquiryReadView | null
  // What the room keeps about the person on the other side: their photo address (ChannelPeoplePhotos
  // resolves it) and whether the account is gone.
  peer: { photo: string; deleted: boolean }
  // The room's own messages. #626: `heldRows` are those kept for this account alone, drawn among them; no read goes by one. `here`: pinned for everyone on
  // this device alone, `roomPins` what the room document has.
  heldRows?: Map<string, FirestoreDocument>; here?: string[]; roomPins?: string[]
  rows: Map<string, FirestoreDocument>; value: InquiryThreadSnapshot; expiryTimer?: ReturnType<typeof setTimeout>; expired?: ExpiredMessages
  reactionUpdates: ReactionUpdates
  // Plan 2026-11-15-inquiry-older-pages: the room's messages as a window over it (inquiry-history.ts).
  history?: InquiryHistory
  // S2: where the room opens was looked at on its first page (whether its first unread is outside the window).
  entryChecked?: true
  // Review 08:1x: the read around the first unread that waits for the room to be live again (entryHeld 'network').
  // Self-review 10 F2: aborted when the person moves or lets the hold go, so a read already under way is not put in.
  entryRetry?: AbortController
  // Review 11:1x ②: the bound of the first wait for the page around the first unread (inquiryEntryHoldMs).
  entryTimer?: ReturnType<typeof setTimeout>
  // Review 14:4x: the room's own search (a chat's search, over this room's messages).
  search?: MessageSearch
  // Review 18:1x ③: opened from the list's copy of the room because the room's own read met no network — its read position
  // is not known until the room's watch answers (enterLate); or, with no copy, the wait for the network to open it again.
  lateRoom?: true
  reopen?: () => void
  // Review 19:0x ①: how many opens in a row met no network (the wait before the next doubles), and the open that came due
  // while the window was behind — it goes when the window is in front again (activity).
  reopenAttempt?: number
  reopenWake?: () => void
  // Self-review 16 F6 (review 21:5x ①): the room's starts, counted — only the latest one goes on (a lock and an unlock
  // while one waited for the room's document started a second).
  starts?: number }

const kinds: readonly string[] = ['text', 'image', 'video', 'voice', 'file', 'sticker', 'location', 'event']
function time(fields: Record<string, WireObject>, key: string): number | null {
  const raw = fields[key]?.timestampValue
  if (!raw) return null
  try { return positionMilliseconds(timestamp(raw, '')) } catch { return null }
}
// ChannelInquiryChatView inquiryLastReadAtByRole / markMorseInquiryRead: the room document keeps lastReadAt and
// lastReadMessageId per uid, as a chat does; what this account sent is read up to where the other side has come.
function inquiryOutboxRead(f: Record<string, WireObject>, peer: string): ReadCursor | null {
  if (!peer) return null
  const raw = mapField(f, 'lastReadAt')[peer]?.timestampValue
  if (!raw) return null
  try {
    const id = stringField(mapField(f, 'lastReadMessageId'), peer, 160)
    const cursor = readCursor(timestamp(raw, id))
    return cursor.at > 0 ? cursor : null
  } catch { return null }
}
// The person the room keeps for the side this account is talking to. Only an owner has one: a subscriber's
// side of the room is the channel, whose picture is a channel photo, not a person's.
function inquiryPeerRecord(doc: FirestoreDocument, uid: string): { photo: string; deleted: boolean } {
  const f = doc.fields
  if (stringField(f, 'channelOwnerId', 160) !== uid) return { photo: '', deleted: false }
  const deleted = boolField(f, 'subscriberAccountDeleted')
  return { photo: deleted ? '' : stringField(f, 'subscriberPhotoURL', 10000), deleted }
}
// `mine`: B327 — this account's own boundary for the room (users/{uid}/historyClears), in milliseconds. The room's is
// historyRevokedAt; the later of the two is the one a message is held against.
// When the room was made: every room has it (firestore.rules channelInquiries create), and a room made again under the same id has its own.
export function inquiryMadeAt(doc: FirestoreDocument): { seconds: number; nanoseconds: number } {
  const at = timestamp(doc.fields.createdAt?.timestampValue, '')
  if (at.seconds <= 0) throw new ReadFailure('data')
  return { seconds: at.seconds, nanoseconds: at.nanoseconds }
}
// #867: the room's last message when its deletion is pressed — the line of its document, or a later one the open room already shows. A room whose line was
// emptied keeps that line's time without an id: the message is looked for then (history-clears.ts deleteInquiry).
export function inquiryLast(doc: FirestoreDocument, shown: readonly Pick<InquiryMessageItem, 'id' | 'createdAt'>[]): Pick<HistoryClearRequest, 'upTo' | 'last'> {
  const raw = doc.fields.lastMessageAt?.timestampValue, line = raw ? timestamp(raw, '') : null, id = stringField(doc.fields, 'lastMessageId', 160)
  const lineAt = line && line.seconds > 0 ? millisDown(line) : null
  const newest = shown.reduce<{ id: string; at: number } | null>((last, item) => item.createdAt !== null && (!last || item.createdAt > last.at) ? { id: item.id, at: Math.floor(item.createdAt) } : last, null)
  if (newest && (lineAt === null || newest.at > lineAt)) return { upTo: { messageId: newest.id, createdAtMillis: newest.at } }
  if (!line || lineAt === null) return { upTo: null }
  return id ? { upTo: { messageId: id, createdAtMillis: lineAt } } : { upTo: null, last: { seconds: line.seconds, nanoseconds: line.nanoseconds } }
}
// The room as its deletion reads it, and the look for what came after its boundary: a message whose own time is up but which the server has not swept yet is
// not one. A page full of those tells nothing, so the room stays.
export function inquiryRoomNow(doc: FirestoreDocument): InquiryRoomNow {
  if (!doc.updateTime) throw new ReadFailure('data')
  const raw = doc.fields.historyRevokedAt?.timestampValue, cleared = raw ? timestamp(raw, '') : null
  return { made: inquiryMadeAt(doc), clearedTo: cleared ? { seconds: cleared.seconds, nanoseconds: cleared.nanoseconds } : null, version: doc.updateTime }
}
const laterPage = 20
export function inquiryLaterQuery(clearedTo: { seconds: number; nanoseconds: number } | null): WireObject {
  return { from: [{ collectionId: 'messages' }], ...(clearedTo ? { where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN', value: positionValue({ ...clearedTo, id: '' }) } } } : {}),
    orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: { value: laterPage } }
}
export function inquiryHasLater(docs: readonly FirestoreDocument[], now: number): boolean {
  return docs.length >= laterPage || docs.some(doc => { const ends = time(doc.fields, 'deleteAt'); return ends === null || ends > now })
}
export function decodeInquiry(doc: FirestoreDocument, uid: string, mine: number | null = null): Inquiry {
  const prefix = `${documents}/channelInquiries/`, id = doc.name.slice(prefix.length), f = doc.fields
  if (!doc.name.startsWith(prefix) || id.includes('/')) throw new ReadFailure('data')
  const ownerId = stringField(f, 'channelOwnerId', 160), subscriberId = stringField(f, 'subscriberId', 160)
  const role: InquiryRole | null = ownerId === uid ? 'owner' : subscriberId === uid ? 'subscriber' : null
  if (!role) throw new ReadFailure('permission')
  const channelName = boolField(f, 'channelDeleted') ? tr('알 수 없는 채널') : stringField(f, 'channelName', 512) || tr('채널')
  const subscriberName = boolField(f, 'subscriberAccountDeleted') ? tr('탈퇴한 계정') : stringField(f, 'subscriberName', 512) || tr('구독자')
  return { id, role, peerUid: role === 'owner' ? subscriberId : '', channelId: stringField(f, 'channelId', 160), channelName, peerName: role === 'owner' ? subscriberName : channelName,
    // B163 ①: a room whose newest line is its auto-delete notice reads as that line.
    lastMessage: autoDeleteLineText(f) ?? inquiryPreviewText(stringField(f, 'lastMessage', 100000).slice(0, 300)), lastMessageAt: time(f, 'lastMessageAt'),
    unread: Math.max(0, Math.trunc(numberField(f, role === 'owner' ? 'unreadForOwner' : 'unreadForSubscriber'))), cutoff: laterMillis(time(f, 'historyRevokedAt'), mine),
    // The room's own auto-delete policy; the server stamps every accepted message with its deleteAt.
    autoDeleteSeconds: autoDeleteSecondsValue(Math.trunc(numberField(f, 'autoDeleteSeconds'))), autoDeleteMyOnly: boolField(f, 'autoDeleteMyOnly'),
    outboxRead: inquiryOutboxRead(f, role === 'owner' ? subscriberId : ownerId),
    // Review 16:1x: where this account has read to in the room — the room opens at the first unread after it.
    readTill: inquiryOutboxRead(f, uid) }
}
const laterMillis = (a: number | null, b: number | null): number | null => a === null ? b : b === null ? a : Math.max(a, b)
// B222: a picture's or a video's caption, the same on the three apps (contracts/B222-inquiry-video-caption.md §1,
// iOS MorseInquiryMessageMapper.videoCaption c444f691). Telegram keeps a caption as the message's text, and an edit
// on any app rewrites `text` only, so `text` comes first — unless it is the media itself: Android sends the uploaded
// address there (FirestoreInquiryRoom.kt:58-66). Then, or with no text, the mirror field iOS-before and Android read.
const inquiryMediaFolders = new Set(['inquiry_files', 'inquiry_media', 'inquiry_videos'])
export function inquiryMediaAddress(text: string, mediaUrl: string, inquiryId: string): boolean {
  if (!mediaUrl || text === mediaUrl || text.toLowerCase().startsWith('gs://')) return true
  try { if (new URL(text).hostname.toLowerCase() === 'firebasestorage.googleapis.com') return true } catch { /* not an address */ }
  const parts = text.split('/')
  return parts.length === 3 && inquiryMediaFolders.has(parts[0]!) && parts[1] === inquiryId && parts[2] !== ''
}
function inquiryMediaCaption(f: Record<string, WireObject>, kind: 'image' | 'video', inquiryId: string): string {
  const text = stringField(f, 'text', 100000).trim(), mediaUrl = stringField(f, 'mediaUrl', 4096).trim()
  if (text && !inquiryMediaAddress(text, mediaUrl, inquiryId)) return text
  return stringField(f, kind === 'image' ? 'imageCaption' : 'videoCaption', 100000).trim()
}
export function decodeInquiryMessage(doc: FirestoreDocument, inquiry: Pick<Inquiry, 'id' | 'cutoff'>, uid: string): InquiryMessageItem | null {
  const prefix = `${documents}/channelInquiries/${inquiry.id}/messages/`, id = doc.name.slice(prefix.length), f = doc.fields
  if (!doc.name.startsWith(prefix) || id.includes('/')) throw new ReadFailure('data')
  if (boolField(f, 'isDeleted') || f.deletedAt?.timestampValue) return null
  const createdAt = time(f, 'createdAt')
  if (inquiry.cutoff !== null && createdAt !== null && createdAt <= inquiry.cutoff) return null
  // The server stamps every message of a room with an auto-delete policy; a message past its time is not shown.
  const expires = time(f, 'deleteAt')
  if (expires !== null && expires <= serverNow()) return null
  // onInquiryAutoDeletePolicyUpdated writes the policy notice as a system message, as it does in a chat.
  const stored = stringField(f, 'text', 100000)
  if (boolField(f, 'isSystem') || stored.startsWith(autoDeleteWirePrefix)) {
    return { id, own: false, senderType: stringField(f, 'senderType', 32) === 'owner' ? 'owner' : 'subscriber', kind: 'text', system: true,
      text: autoDeleteNoticeText(autoDeleteNoticeFields(f), stored) || tr('시스템 메시지'), label: '', createdAt, edited: false, version: documentVersion(doc) }
  }
  const raw = stringField(f, 'type', 32) || 'text', kind = (kinds.includes(raw) ? raw : 'text') as InquiryMessageKind
  const caption = kind === 'image' || kind === 'video' ? inquiryMediaCaption(f, kind, inquiry.id) : stringField(f, 'imageCaption', 100000) || stringField(f, 'videoCaption', 100000)
  const label = kind === 'text' ? '' : kind === 'file' ? stringField(f, 'fileName', 512) || tr('파일') : kind === 'location' ? stringField(f, 'locationName', 512) || tr('위치')
    // P2 gaps-77 E2 (iOS MorseInquiryMessageMapper.swift:34-36): an event shows its date, as a chat's event message does.
    : kind === 'event' ? ((title: string, start: number | null) => title && start !== null ? eventShown({ title, at: start }) : title || tr('일정'))(stringField(f, 'eventTitle', 512), time(f, 'eventDate')) : messageKindLabel(kind, boolField(f, 'isCircleVideo'))
  const attachments = mediaResources(doc, inquiry.id, kind, false, 'inquiry').map(resource => resource.summary)
  const circular = boolField(f, 'isCircleVideo'), metadata = attachments.length ? messageMediaMetadata(doc, kind, attachments.length, circular) : null
  const replyToId = stringField(f, 'replyToId', 160).trim()
  const reactions = messageReactions(doc, uid)
  return { id, own: stringField(f, 'senderId', 160) === uid, senderType: stringField(f, 'senderType', 32) === 'owner' ? 'owner' : 'subscriber', kind,
    ...(replyToId && replyToId !== id ? { replyToId } : {}),
    ...(kind === 'text' || kind === 'event' ? messageEvent(f) : {}), // #963
    text: kind === 'text' ? stringField(f, 'text', 30000) : caption, label, createdAt, edited: boolField(f, 'isEdited'),
    version: documentVersion(doc), ...(attachments.length ? { attachments } : {}),
    ...(metadata && Object.keys(metadata).length ? { mediaMetadata: metadata } : {}), ...(circular && kind === 'video' ? { circular: true as const } : {}),
    ...(reactions.length ? { reactions } : {}), ...messageForward(f, stringField(f, 'senderType', 32) === 'owner' ? stringField(f, 'senderId', 160) : '') }
}

// HistoryMessageReply: the answered message as the bubble quotes it. A room holds its latest messages, so the
// original is looked for among them; one that is no longer there says so, exactly as a chat's quote does.
export function attachInquiryReplies(items: InquiryMessageItem[], peerName: string): InquiryMessageItem[] {
  if (!items.some(item => item.replyToId)) return items
  const byId = new Map(items.map(item => [item.id, item]))
  return items.map(item => {
    if (!item.replyToId) return item
    const original = byId.get(item.replyToId)
    const reply: ReplyPreview = !original || original.system ? { state: 'unavailable' }
      : { state: 'ready', senderName: original.own ? tr('나') : peerName || tr('상대방'), kind: original.kind, text: shownWords(original) || original.label }
    return { ...item, reply }
  })
}

// What a video or file message says besides its URL, as ChannelInquiryService.sendMessage sends it:
// a video's caption in text with its whole seconds, a file's name in text and fileName with its size.
// A video also carries its display size and thumbnail, which the server keeps (canonicalMessage).
// #539: a file also its picture (thumbData), which the server allows in an inquiry room as in a chat (contracts/539-file-thumb.md).
export function inquiryAttachmentFields(kind: 'video' | 'file', name: string, size: number, caption: string, video: VideoFacts | null, thumb = ''): Record<string, unknown> {
  if (kind === 'file') return { type: 'file', text: name, fileName: name, fileSize: size, ...(thumb ? { thumbData: thumb } : {}) }
  return { type: 'video', text: caption, ...(caption ? { videoCaption: caption } : {}),
    ...(video ? { videoDuration: Math.round(video.duration), videoWidthPx: video.width, videoHeightPx: video.height, ...(video.thumb ? { thumbData: video.thumb } : {}) } : {}) }
}

// A voice message as iOS sends it: no text, whole seconds with at least one, and the levels as recorded.
export function inquiryVoiceFields(url: string, duration: number, waveform: number[]): Record<string, unknown> {
  return { type: 'voice', mediaUrl: url, voiceDuration: Math.max(1, Math.round(duration)), voiceWaveform: waveform.map(level => Math.round(level * 1000) / 1000) }
}

// The queue document of a scheduled inquiry message: what a chat queues, naming the room. The server reads the
// text through the same canonicalMessage, so nothing else of the shape differs (talky-scheduled-online-messages).
export function inquiryQueueFields(request: InquiryScheduleRequest, uid: string): Record<string, DeferredWireValue> {
  const chatId = inquiryQueueChatId(request.inquiryId)
  return { ...deferredFields({ chatId, messageId: request.messageId, kind: 'scheduled', text: request.text, scheduledAt: request.scheduledAt, silent: request.silent === true, reply: null }, uid, request.text, ''),
    inquiryId: { stringValue: request.inquiryId } }
}

// ChannelInquiryService on Desktop: the owner's list for one channel and one open room, both live.
// The newest message of a room the server has, whoever sent it and whether or not this side deleted it for itself.
// Review 18:1x (가): a room reads as a thread or monoforum does in Telegram Android (ChatActivity :16184-16186 @f2908b14 —
// a message past the read position is read whether it is outgoing or not), so a room read at its end after this side's
// own message is read to it. A message still on its way or failed is not the server's yet and is never the target.
export function newestRow(rows: Iterable<FirestoreDocument>): { id: string } | null {
  let best: { id: string; at: number } | null = null
  for (const doc of rows) {
    const raw = doc.fields.createdAt?.timestampValue
    let at = Number.MAX_SAFE_INTEGER
    if (raw) { try { at = wholeMilliseconds(timestamp(raw, '')) } catch { continue } }
    const id = doc.name.slice(doc.name.lastIndexOf('/') + 1)
    if (!best || at > best.at || (at === best.at && id > best.id)) best = { id, at }
  }
  return best
}
// B618 (reports/desktop/2026-11-13-b615-crosscheck.md F2): the message an open room is read to — the lowest message its
// window shows, or the newest at the room's end; never before the window has said, never one already read or older.
// tdesktop reads only what is shown (readTill the lowest visible; at the bottom, till the last). Review 18:1x (가): this
// side's own messages count too (newestRow).
// Plan 2026-11-15-inquiry-older-pages S2: nor one this account's read position in the room (`readTill`, the room document's)
// already covers — the row last marked here may be outside the window, and the window may stand far up the room.
// Self-review 18 F2: nor one at or before the read sent here (`marked`), compared by place, so a read only goes forward
// whether or not that row is still in the window (data_histories.cpp:286-289 `sentReadTill >= tillId`). The answer is the
// place read to.
export function inquiryReadTarget(rows: Iterable<FirestoreDocument>, _uid: string, view: InquiryReadView | null, marked: ReadCursor | null, readTill: ReadCursor | null = null): ReadCursor | null {
  if (!view) return null
  const list = [...rows]
  const order = (doc: FirestoreDocument): { id: string; at: number } | null => {
    const raw = doc.fields.createdAt?.timestampValue
    let at = Number.MAX_SAFE_INTEGER
    if (raw) { try { at = wholeMilliseconds(timestamp(raw, '')) } catch { return null } }
    return { id: doc.name.slice(doc.name.lastIndexOf('/') + 1), at }
  }
  let target: { id: string; at: number } | null = null
  if (view.atBottom) { const newest = newestRow(list); target = newest ? list.map(order).find(item => item?.id === newest.id) ?? null : null }
  else if (view.seenId) {
    const doc = list.find(row => row.name.slice(row.name.lastIndexOf('/') + 1) === view.seenId)
    if (doc) target = order(doc)
  }
  if (!target || readCovers(marked, target) || readCovers(readTill, target)) return null
  return { at: target.at, id: target.id }
}
// Review 18:1x (마): a room this account never read (the server answered with no read position of its own) while it counts
// unread messages is read from its beginning — its first unread is the other side's first message, under the bar, as a
// chat with no read position opens (B602) and as iOS and Android open a room.
const nothingRead: ReadCursor = readCursor(positionAt(0, ''))
// Self-review 13 #8: the first unread on a page that reaches the room's end, as the window decides it on open
// (inquiry-entry.ts inquiryFirstUnread): the first message from the other side after the read position (none: all of
// them), and no higher than the count allows.
function firstUnreadOnPage(items: readonly InquiryMessageItem[], readTill: ReadCursor | null, unread: number): string | null {
  if (unread <= 0) return null
  const others = items.filter(item => !item.own && !item.system && item.createdAt !== null)
  const after = others.findIndex(item => !readTill || !readCovers(readTill, readCursor(positionAt(item.createdAt!, item.id))))
  if (after < 0) return null
  return others[Math.max(after, others.length - unread)]!.id
}
// Review 11:1x ②: a chat's unreadHoldMs (history-widget.tsx:88) — how long a room waits with nothing drawn for the page
// around its first unread before it shows its end.
export const inquiryEntryHoldMs = 15000
// What a read around the first unread that put nothing in holds the room as: the network's (read again once live), a
// refusal's (said, not read again — review 10:5x D-2), or nothing said (not found, let go).
function heldFor(how: 'network' | 'failed' | 'read' | 'none' | 'left' | 'found'): 'network' | 'failed' | 'other' {
  return how === 'network' ? 'network' : how === 'failed' ? 'failed' : 'other'
}

// Review 12:3x: a send's «무음 전송» goes to the room's own send as isSilent (sendMorseInquiryMessage takes it, as iOS
// ChannelInquiryChatView sends onSilent); the receiving side rings without sound (D2).
const silentField = (request: { silent?: true }): { isSilent?: true } => request.silent ? { isSilent: true } : {}
const forwardNoun = (media: PreparedForwardMedia): string => media.kind === 'video' ? tr('동영상') : media.kind === 'voice' ? tr('음성 메시지') : media.kind === 'file' ? tr('파일') : tr('사진')
// What an inquiry room never takes, known before anything goes there: the words written with a forward do not go when the forward cannot (#355).
export function refuseInquiryForward(media: PreparedForwardMedia): void {
  if (media.kind === 'sticker') throw new Error(tr('스티커는 문의방으로 전달할 수 없습니다.'))
  if (media.parts.some(part => !part.bytes.byteLength || part.bytes.byteLength >= maxInquiryAttachmentBytes)) throw new Error(tr('50 MB 미만의 {0}만 보낼 수 있습니다.', [forwardNoun(media)]))
}
export class ChannelInquiries {
  // The video or file picked for the open room, held here until it is sent or put down.
  private readonly attachments = new AttachmentStaging('__inquiry-draft')
  // Photos of the people listed; which one may be drawn is their own rule's, not this record's copy (listedPeoplePhotos, #632).
  people: PeoplePhotoResolver | null = null
  private photos = new Map<string, string>()
  // B327: this account's own boundaries for inquiry rooms, in milliseconds, and whether a room left the list.
  private mine = new Map<string, { cutoff: number; removeRow: boolean }>()
  private reader: FirestoreReader | null = null
  private list: ListState | null = null
  private searchRevision = 0
  private thread: ThreadState | null = null
  // #479: each room's live page, token and room document as it closed (KeptInquiry), while the account is in the window —
  // the chat rooms' KeptHistories (B87): never on disk; the lock, the account leaving the window and a close forget them.
  private readonly keptRooms = new Map<string, KeptInquiry>()
  private locked = false
  private closed = false
  // The room's own queue of «예약 전송», watched like a chat's while the room is open.
  private readonly scheduled: DeferredMessages
  constructor(private readonly uid: string, private readonly auth: ReadCredentials, private readonly allowed: () => void,
    private readonly author: () => { authorName: string; authorPhotoURL: string | null }, private readonly foreground: () => boolean, private readonly changed: () => void,
    // The device's queue a message is handed to (inquiry-sends.ts), and what a deleted room leaves in it.
    private readonly enqueue: (request: InquirySendRequest) => Promise<void>, private readonly forgetRoom: (inquiryId: string) => Promise<void>,
    // «나에게만 삭제»: a message this device hides, kept on the server for the other side.
    private readonly hiddenHere: (inquiryId: string, messageId: string) => boolean = () => false,
    // «대화 기록 모두 삭제»: the device queue that sends it with its fixed boundary until answered (history-clears.ts, A4).
    private readonly clearHistory: (request: HistoryClearRequest) => Promise<'done' | 'unconfirmed'> = async () => 'unconfirmed',
    // Self-review 4 S3: the window really left, not a menu over it (index.ts windowInFront); unknown, not one to read in.
    private readonly windowAway: () => boolean = () => !foreground(),
    // Review 18:1x ③: the list's copy of a room (inquiry-rows.ts), when the room's own read meets no network.
    private readonly listedRoom: (inquiryId: string) => FirestoreDocument | null = () => null,
    // #414: whether this account's edits go as one command.
    private readonly editCommand: () => Promise<boolean | null> = async () => false) {
    this.scheduled = new DeferredMessages(uid, auth.signal, () => this.changed())
  }

  // #626: what the server keeps of an inquiry for this account alone (held-messages.ts), and the pins for everyone kept on this device.
  held: ((inquiryId: string) => Pick<HeldRoom, 'list' | 'get'>) | null = null
  pinsHere: { read: (inquiryId: string) => Promise<string[]>; set: (inquiryId: string, messageId: string, on: boolean) => Promise<void> } | null = null
  heldChanged(inquiryId: string): void {
    const state = this.thread
    if (!state || state.request.inquiryId !== inquiryId) return
    state.value = { ...state.value, pinnedIds: this.pinnedOf(state) }
    state.history?.changedNow(); state.search?.heldChanged()
  }
  private pinnedOf(state: ThreadState, roomPins = state.roomPins ?? []): string[] {
    state.roomPins = roomPins
    const held = this.held?.(state.request.inquiryId)
    return [...roomPins, ...(state.here ?? []).filter(id => !roomPins.includes(id) && held?.get(id))]
  }
  // Those within the window: no older than its oldest while there are older ones, no newer than its newest while it does not reach the end. One the room
  // has meanwhile under the same id is the room's (§11 ㉤②).
  private heldWithin(state: ThreadState, history: InquiryHistory): Map<string, FirestoreDocument> {
    const { hasMore, newerAvailable, before, after } = history.window
    return new Map((this.held?.(state.request.inquiryId).list() ?? []).filter(doc => {
      if (history.rows.has(doc.name)) return false
      const at = inquiryRowPosition(doc)
      return !(hasMore && before && comparePosition(at, before) < 0) && !(newerAvailable && after && comparePosition(at, after) > 0)
    }).map(doc => [doc.name, doc]))
  }
  private docOf(state: ThreadState, messageId: string): FirestoreDocument | undefined {
    const name = `${documents}/channelInquiries/${state.request.inquiryId}/messages/${messageId}`
    return state.rows.get(name) ?? state.heldRows?.get(name)
  }
  // The room is read to a message the server has: what the window shows last being one of these, to the room's own before it.
  private ownView(state: ThreadState, view: InquiryReadView | null): InquiryReadView | null {
    const seen = view?.seenId && !view.atBottom ? state.heldRows?.get(`${documents}/channelInquiries/${state.request.inquiryId}/messages/${view.seenId}`) : undefined
    if (!view || !seen) return view
    const at = inquiryRowPosition(seen); let last: MessagePosition | null = null
    for (const doc of state.rows.values()) { const own = inquiryRowPosition(doc); if (comparePosition(own, at) < 0 && (!last || comparePosition(own, last) > 0)) last = own }
    return { ...view, seenId: last?.id ?? null }
  }

  // B343b: a message of the inquiry room that is open, for the menu's «번역» (none from a room not open).
  openMessage(inquiryId: string, messageId: string): InquiryMessageItem | null {
    const thread = this.thread
    if (!thread || thread.request.inquiryId !== inquiryId) return null
    return thread.value.items.find(item => item.id === messageId) ?? null
  }
  get snapshot(): ChannelInquiriesSnapshot | null {
    if (!this.list && !this.thread) return null
    return { list: this.list ? { ...this.list.value, items: this.list.value.items.map(item => ({ ...item, photo: this.people?.(item.peerUid, this.photos.get(item.id) ?? null) ?? null })) } : null,
      thread: this.thread ? { ...this.thread.value, items: this.thread.value.items.map(item => ({ ...item })),
        photo: this.people?.(this.thread.value.peerUid, this.thread.peer.photo || null) ?? null,
        scheduled: this.scheduled.snapshot(inquiryQueueChatId(this.thread.request.inquiryId))?.items ?? [] } : null }
  }
  // «연락처에 추가» from the room that is open: the person's name is the room's own copy, the one this account
  // is already looking at. A room carries no Morse ID, and its copy of their picture may be one they hide (#632):
  // the contact is saved without either and takes both from their profile once they can be read.
  contactSource(inquiryId: string, uid: string): ContactCreateFields {
    const state = this.thread, inquiry = state?.inquiry
    if (this.closed || this.locked || !state || state.request.inquiryId !== inquiryId || !inquiry || inquiry.id !== inquiryId ||
      inquiry.role !== 'owner' || state.peer.deleted || !inquiry.peerUid || inquiry.peerUid !== uid || uid === this.uid ||
      !inquiry.peerName.trim()) throw new Error(tr('현재 문의방에서 상대를 확인할 수 없습니다.'))
    return { uid, userId: '', displayName: inquiry.peerName.trim(), photoURL: '' }
  }
  private get source(): FirestoreReader {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    this.reader ??= new FirestoreReader(this.auth)
    return this.reader
  }
  private signal(): AbortSignal { return AbortSignal.any([this.auth.signal, AbortSignal.timeout(35000)]) }

  // ChannelInquiryService.getOrCreateInquiry: the subscriber creates the room with the channel's current owner.
  async openSubscriber(channelId: string): Promise<string> {
    this.allowed()
    const id = `${channelId}_${this.uid}`, path = `${documents}/channelInquiries/${id}`, reader = this.source
    const existing = await reader.getDocument(path, this.signal()).catch(() => { throw new Error(tr('문의를 불러오지 못했습니다. 연결을 확인해 주세요.')) })
    if (existing) { decodeInquiry(existing, this.uid); return id }
    const channel = await reader.getDocument(`${documents}/channels/${channelId}`, this.signal()).catch(() => null)
    const ownerId = channel ? stringField(channel.fields, 'ownerId', 160) : ''
    if (!channel || !ownerId) throw new Error(tr('채널 정보를 확인하지 못했습니다.'))
    if (ownerId === this.uid) throw new Error(tr('내 채널에는 문의할 수 없습니다.'))
    const me = this.author(), fields: Record<string, WireObject> = {
      channelId: { stringValue: channelId }, channelName: { stringValue: stringField(channel.fields, 'name', 512) }, channelOwnerId: { stringValue: ownerId },
      subscriberId: { stringValue: this.uid }, subscriberName: { stringValue: me.authorName }, unreadForOwner: { integerValue: '0' }, unreadForSubscriber: { integerValue: '0' }
    }
    const channelPhoto = stringField(channel.fields, 'photoURL', 10000)
    if (channelPhoto) fields.channelPhotoURL = { stringValue: channelPhoto }
    if (me.authorPhotoURL) fields.subscriberPhotoURL = { stringValue: me.authorPhotoURL }
    try { await reader.createChannelInquiry(id, fields, this.signal()) }
    catch (error) {
      // Another device of this account may have created the same room first.
      const again = await reader.getDocument(path, this.signal()).catch(() => null)
      if (!again) throw new Error(error instanceof DocumentWriteFailure && !error.uncertain ? tr('구독 중인 채널에서만 문의할 수 있습니다.') : tr('문의를 만들지 못했습니다. 연결을 확인해 주세요.'))
    }
    return id
  }

  openList(request: InquiryListRequest): void {
    this.closeList()
    const state: ListState = { request, stop: null, value: { ...request, status: 'loading', items: [], message: '' } }
    this.list = state
    this.startList(state)
    this.changed()
  }
  // #479: the chat list's InquiryRows already listens to every room this account owns for the session (inquiry-rows.ts resume);
  // the channel's list is drawn from those at once and follows them, as tdesktop's list screens use the rows Data::Session holds
  // (Dialogs::MainList, data_session.h) and fetch nothing again. Null until the rows first answer. Unwired, the list listens itself.
  ownerRooms: (() => Iterable<FirestoreDocument> | null) | null = null
  ownerRoomsChanged(): void {
    const state = this.list
    if (!state || !this.ownerRooms || this.locked || this.closed) return
    const rooms = this.ownerRooms()
    if (rooms) { this.showList(state, rooms); this.changed() }
  }
  private startList(state: ListState): void {
    if (this.locked || this.closed) return
    try { this.allowed() } catch { state.value = { ...state.value, status: 'error', message: tr('연결을 확인한 뒤 다시 열어 주세요.') }; return }
    if (this.ownerRooms) { const rooms = this.ownerRooms(); if (rooms) this.showList(state, rooms); return }
    // loadInquirySummariesForOwner: the owner's rooms by latest message; this channel is kept here.
    state.stop = this.source.watch({ query: { parent: documents, structuredQuery: { from: [{ collectionId: 'channelInquiries' }],
      where: { fieldFilter: { field: { fieldPath: 'channelOwnerId' }, op: 'EQUAL', value: { stringValue: this.uid } } },
      orderBy: [{ field: { fieldPath: 'lastMessageAt' }, direction: 'DESCENDING' }, { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }], limit: { value: 500 } } } }, this.auth.signal, {
      snapshot: rows => {
        if (this.list !== state) return
        this.showList(state, rows.values())
        this.changed()
      },
      // The channel's rooms stay listed while their watch reconnects.
      reconnecting: () => {},
      state: status => {
        if (this.list !== state || status === 'ready') return
        state.value = { ...state.value, status, message: status === 'error' ? tr('문의 목록을 불러오지 못했습니다.') : '' }
        this.changed()
      }
    }, 500, 8 * 1024 * 1024)
  }
  // The owner's rooms of this channel, newest first, with this account's own boundaries and the subscribers' photos.
  private showList(state: ListState, rooms: Iterable<FirestoreDocument>): void {
    const items: InquirySummary[] = [], photos = new Map<string, string>()
    for (const doc of rooms) {
      try {
        const { role, cutoff: _cutoff, ...summary } = decodeInquiry(doc, this.uid)
        const clear = this.mine.get(summary.id)
        if (clear && (summary.lastMessageAt === null || summary.lastMessageAt <= clear.cutoff)) {
          if (clear.removeRow) continue
          summary.lastMessage = ''
          summary.cleared = true
        }
        if (role === 'owner' && summary.channelId === state.request.channelId) {
          items.push(summary)
          const photo = boolField(doc.fields, 'subscriberAccountDeleted') ? '' : stringField(doc.fields, 'subscriberPhotoURL', 10000)
          if (photo) photos.set(summary.id, photo)
        }
      } catch { /* An unreadable room is left out of the list. */ }
    }
    items.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
    state.value = { ...state.value, status: 'ready', items, message: '' }
    this.photos = photos
  }
  closeList(requestId?: string): void {
    if (!this.list || (requestId && this.list.request.requestId !== requestId)) return
    this.list.stop?.(); this.list = null
    this.changed()
  }
  // SR14 #3: the account left the window, whose own close is refused now for an account no longer active.
  leaveWindow(): void { this.closeThread(); this.closeList() }

  openThread(request: InquiryThreadRequest): void {
    this.closeThread()
    this.ahead.forget(request.inquiryId)
    const state: ThreadState = { request, stop: null, roomStop: null, inquiry: null, marked: null, sending: null, view: null, rows: new Map(), reactionUpdates: new ReactionUpdates(),
      peer: { photo: '', deleted: false },
      value: { ...request, channelId: '', role: 'subscriber', title: '', channelName: '', peerUid: '', status: 'loading', items: [], message: '', pinnedIds: [], autoDeleteSeconds: 0, autoDeleteMyOnly: false, scheduled: [], outboxRead: null, unread: 0, readTill: null, hasMore: false, newerAvailable: false } }
    this.thread = state
    this.changed()
    void this.pinsHere?.read(request.inquiryId).then(here => {
      if (this.thread !== state || !here.length) return
      state.here = here; state.value = { ...state.value, pinnedIds: this.pinnedOf(state) }; this.changed()
    }).catch(() => { /* Those of the room document are shown. */ })
    void this.startThread(state)
  }
  private async startThread(state: ThreadState): Promise<void> {
    if (this.locked || this.closed) return
    // Self-review 13 #2: a start (an unlock, the network back) is the one the room waits for — no second one later.
    state.reopen?.(); state.reopen = undefined
    const start = state.starts = (state.starts ?? 0) + 1
    const current = (): boolean => this.thread === state && state.starts === start
    let readSignal: AbortSignal | null = null
    try {
      this.allowed()
      const reader = this.source
      let doc: FirestoreDocument | null, late = false, fromCopy = false
      // #479: a room held as it closed starts at once on what it kept — its page drawn, its messages listen resumed and its own
      // watch together, the entry decided when they answer (enterLate) — as tdesktop draws a thread it holds
      // (history_widget.cpp:3839-3842). Any other room reads its document and listens to its messages together: the list
      // shows once both are in, not one after the other (the list's copy stays the read's stand-in when it meets no network).
      const kept = this.takeKept(state.request.inquiryId)
      readSignal = this.signal()
      // What an earlier start left listening goes before this one listens (self-review 16 F6).
      state.stop?.(); state.stop = null; state.roomStop?.(); state.roomStop = null; state.banStop?.(); state.banStop = undefined; state.expired?.close()
      const history = this.roomHistory(state, reader)
      state.history = history; state.stop = () => history.close()
      if (kept) { doc = kept.room; late = true; fromCopy = true; recordHistoryStep('inquiry-unread', 'kept room') }
      else try { history.start(); doc = await reader.getDocument(`${documents}/channelInquiries/${state.request.inquiryId}`, readSignal) } catch (error) {
        // Review 18:1x ③: the room's read met no network (or its token's renewal did, B612). With the list's copy of the room
        // its messages are watched at once and its end drawn, reading held ('network') as when the read around its first
        // unread meets no network; the room's own watch then says where it is read (enterLate). With no copy the notice
        // stays and the room opens again by itself once the network is back. A refusal, or a room not there, is the notice.
        // Review 12:40 (R3 덧): only an error that may pass by itself (entry-wait.ts entryPassingFailure).
        if (!current() || this.locked || !entryPassingFailure(error)) throw error
        const listed = this.listedRoom(state.request.inquiryId)
        if (!listed) { this.reopenWhenLive(state); throw error }
        doc = listed; late = true
      }
      // Self-review 16 F6: a later start (an unlock while this one waited) is the room's; this one ends here.
      if (!current() || this.locked) return
      state.reopenAttempt = undefined
      // Self-review 14 #1: opened again after its notice — loading now that the room is there.
      if (state.value.status === 'error') state.value = { ...state.value, status: 'loading', message: '' }
      if (!doc) { state.stop?.(); state.stop = null; state.value = { ...state.value, status: 'error', message: tr('문의를 찾을 수 없습니다.') }; this.changed(); return }
      const decoded = decodeInquiry(doc, this.uid, this.mine.get(state.request.inquiryId)?.cutoff ?? null)
      // The list's copy may be behind the room: no read position and no unread count are taken from it.
      const inquiry = late ? { ...decoded, readTill: null, unread: 0 } : decoded
      state.inquiry = inquiry; state.roomDoc = doc
      state.peer = inquiryPeerRecord(doc, this.uid)
      // Self-review 13 #3: a room opened from the list's copy and started again (a lock) before its own watch answered keeps
      // waiting for that answer, now from the room's own document — its hold and entry are decided there (enterLate).
      // Review 14:1x (Android cross-check D1, contract R5): the entry is the visit's. Opened from the list's copy, only an
      // entry still being decided — none yet, or what a lock left being decided (lockEntry: 'waiting' · 'network') — is held
      // and decided late on the room's own answer. A hold the person chose ('other'), a refusal's ('failed'), an entry placed
      // or let go stay as they are: an unlock is neither a new visit nor a gap entered again.
      const decideLate = late && (!state.entryChecked || state.value.entryHeld === 'waiting' || state.value.entryHeld === 'network')
      state.lateRoom = decideLate || state.lateRoom ? true : undefined
      if (late) { state.entryChecked = true; recordHistoryStep('inquiry-unread', decideLate ? 'late room' : 'late room, entry kept') }
      state.value = { ...state.value, channelId: inquiry.channelId, role: inquiry.role, title: inquiry.peerName, channelName: inquiry.channelName, peerUid: inquiry.peerUid, pinnedIds: this.pinnedOf(state, pinnedMessageIds(doc.fields)), outboxRead: inquiry.outboxRead,
        // Self-review 20 #1: an entry kept keeps the read position and count it knew — the copy's nulls would let a view further
        // up than the server's read position be read (inquiryReadTarget's readCovers) until the room's own answer comes.
        ...(late && !decideLate ? {} : { unread: inquiry.unread, readTill: inquiry.readTill }),
        // #479: started on a copy at once, it is still being decided ('waiting'), not held by the network.
        ...(decideLate ? { entryEnd: true as const, entryHeld: fromCopy ? 'waiting' as const : 'network' as const } : {}) }
      // Self-review 16 F6: what an earlier start left listening went before this one listened (above) — its history, the
      // room's own watch and its expiry sweeper.
      // Only a scheduled queue exists for a room: an inquiry has no «온라인시 보내기».
      this.scheduled.bind(inquiryQueueChatId(state.request.inquiryId), reader, ['scheduled'])
      // checkTTLs(): the open room takes an expired message from both sides, as ChatRoomView does for a chat.
      state.expired = new ExpiredMessages(
        entry => reader.deleteInquiryMessage(state.request.inquiryId, entry.id, this.signal()),
        () => this.thread === state && !this.closed && !this.locked,
        undefined, () => { if (this.thread === state) { this.expireMessages(state); this.changed() } })
      // The room document carries what both sides change — «모두에게 고정» above all — so it is followed, not read once.
      state.roomStop = reader.watch({ documents: { documents: [doc.name] } }, this.auth.signal, {
        snapshot: rows => {
          const room = rows.get(doc.name)
          if (this.thread !== state) return
          // B493: the room was deleted (here, on another device or by the other side) — the window closes it, and only it
          // (tdesktop Application::closeChatFromWindows). What this device was still sending into it is taken by B484.
          if (!room) { if (!state.value.gone) { state.value = { ...state.value, gone: true }; this.changed() } return }
          try {
            const current = decodeInquiry(room, this.uid, this.mine.get(state.request.inquiryId)?.cutoff ?? null)
            state.inquiry = { ...current, cutoff: current.cutoff }; state.roomDoc = room
            state.peer = inquiryPeerRecord(room, this.uid)
            state.value = { ...state.value, title: current.peerName, channelName: current.channelName, peerUid: current.peerUid, pinnedIds: this.pinnedOf(state, pinnedMessageIds(room.fields)),
              autoDeleteSeconds: current.autoDeleteSeconds, autoDeleteMyOnly: current.autoDeleteMyOnly, outboxRead: current.outboxRead, unread: current.unread, readTill: current.readTill,
              // Self-review 18 F3: nothing unread any more (read on another device) — no unread to say could not be loaded.
              ...(state.value.entryHeld === 'failed' && current.unread <= 0 ? { entryHeld: 'other' as const } : {}) }
            this.changed()
            if (state.lateRoom) { state.lateRoom = undefined; this.enterLate(state) }
          } catch { /* The room stays as it was read. */ }
        },
        // A stream renewal reads the same document again; what is known stays until then.
        reconnecting: () => {},
        state: () => {}
      }, 1, 2 * 1024 * 1024, undefined, { shared: true })
      this.watchBan(state, reader)
      // The messages listen started with the room's read (above); a kept room's starts now on its kept page.
      if (kept) history.start(kept)
      else history.changedNow()
    } catch (error) {
      if (!current()) return
      // #479: the messages listen that started with the read goes with it.
      state.stop?.(); state.stop = null
      if (inquiryReadCut(readSignal)) return
      state.value = { ...state.value, status: 'error', message: tr('문의를 열지 못했습니다. 연결을 확인해 주세요.') }
      this.changed()
      if (inquiryReadAgain(error)) this.reopenWhenLive(state, retryDelay)
    }
  }
  // #626: whether the channel's owner may block from here (inquiry_block_hide), and whether this person is blocked now, wherever it was done.
  mayBlock: (() => Promise<boolean>) | null = null
  private watchBan(state: ThreadState, reader: FirestoreReader): void {
    const { role, channelId, peerUid } = state.value, start = state.starts
    if (role !== 'owner' || !channelId || !peerUid || !this.mayBlock) return
    void this.mayBlock().then(on => {
      if (!on || this.thread !== state || state.starts !== start || this.locked || this.closed) return
      const name = inquiryBanPath(channelId, peerUid)
      state.banStop?.()
      state.banStop = reader.watch({ documents: { documents: [name] } }, this.auth.signal, {
        snapshot: rows => { if (this.thread === state) this.banTold(channelId, peerUid, rows.has(name)) }, reconnecting: () => {}, state: () => {}
      }, 1, 64 * 1024, undefined, { shared: true })
    }).catch(() => { /* Not offered. */ })
  }
  // The server has it: the open room says so at once.
  banTold(channelId: string, uid: string, on: boolean): void {
    const state = this.thread
    if (!state || state.value.role !== 'owner' || state.value.channelId !== channelId || state.value.peerUid !== uid || state.value.banned === on) return
    state.value = { ...state.value, banned: on }; this.changed()
  }
  // ChannelInquiryService.listenToMessages (see the start above): the room's messages as a window; nothing is drawn until the
  // room document is known (state.inquiry), and the rows that came first are drawn then (changedNow).
  private roomHistory(state: ThreadState, reader: FirestoreReader): InquiryHistory {
    // ChannelInquiryService.listenToMessages: the latest 300 messages, and older pages read up from them
    // (inquiry-history.ts, plan 2026-11-15-inquiry-older-pages).
    const history: InquiryHistory = new InquiryHistory(reader, state.request.inquiryId, () => state.inquiry?.cutoff ?? null, this.auth.signal, {
      changed: () => {
        if (this.thread !== state || !state.inquiry) return
        const current = state.inquiry
        state.rows = new Map(history.rows)
        const held = state.heldRows = this.heldWithin(state, history)
        const items = [...state.rows.values(), ...held.values()].flatMap(row => { try {
          const own = decodeInquiryMessage(row, current, this.uid), item = own && held.has(row.name) ? { ...own, held: true as const } : own
          const updated = item && !item.system ? state.reactionUpdates.reactions(item.id, row, this.uid) : null
          return item && !this.hidden(current.id, item.id) ? [updated ? { ...item, reactions: updated } : item] : []
        } catch { return [] } })
        // B621 L4: messages of the same millisecond in the server's order (code units), as inquiryReadTarget counts them.
        // Self-review 4 D2: whole milliseconds, then the id — the read order inquiryReadTarget and the server use.
        const wholeMs = (at: number | null): number => at === null ? Number.MAX_SAFE_INTEGER : Math.floor(at)
        items.sort((a, b) => wholeMs(a.createdAt) - wholeMs(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
        state.value = { ...state.value, status: 'ready', items: attachInquiryReplies(items, state.value.title), message: '',
          hasMore: history.window.hasMore, newerAvailable: history.window.newerAvailable }
        // #479: a kept page may be behind — the entry is decided on the first live snapshot.
        if (!state.entryChecked && !history.isKept) { state.entryChecked = true; this.enterAtUnread(state, history) }
        this.expireMessages(state)
        this.changed(); this.markRead(state)
      },
      // The room's messages stay on screen while their watch reconnects, and an empty room stays open to write in.
      state: status => {
        if (this.thread !== state || status === 'ready') return
        state.value = { ...state.value, status: status === 'error' ? 'error' : state.value.items.length ? 'ready' : 'loading', message: status === 'error' ? tr('메시지를 불러오지 못했습니다.') : '' }
        this.changed()
      }
    })
    return history
  }
  closeThread(requestId?: string): void {
    if (!this.thread || (requestId && this.thread.request.requestId !== requestId)) return
    // #479: the room's live page as the server last confirmed it, its token and its room document, for its next open.
    const leaving = this.thread, page = leaving.history?.keep() ?? null
    if (page && leaving.roomDoc && !leaving.value.gone && !this.locked && !this.closed) this.keepRoom(leaving.request.inquiryId, { ...page, room: leaving.roomDoc })
    clearTimeout(this.thread.expiryTimer); clearTimeout(this.thread.entryTimer); this.thread.reopen?.(); this.thread.expired?.close(); this.thread.search?.close()
    // Review 21:4x: an unread entry's retry goes with the room, and with it its word from the network (liveOrBack).
    this.thread.entryRetry?.abort(); this.thread.entryRetry = undefined
    this.thread.stop?.(); this.thread.roomStop?.(); this.thread.banStop?.(); this.thread = null; this.attachments.clear(); this.scheduled.clear()
    this.changed()
  }
  // B618: the open room's window says what it shows; the room is read by it now and on each snapshot and focus after.
  readView(request: InquiryThreadRequest, view: InquiryReadView): void {
    const state = this.thread
    if (!state || state.request.requestId !== request.requestId || state.request.inquiryId !== request.inquiryId) return
    // Self-review 4 S4: a view handled after the window was really left (sent just before a blur) is dropped. Self-review 6
    // F1: not one sent under a menu — the window is still in front, and nothing would give that view again when it closes.
    // Review 08:1x: the person's own input while the room holds its reading — at the room's end it lets go; elsewhere the
    // room has moved. Not a view of what is shown (the room's own view says that); dropped too when the window was left.
    // Self-review 10 F1: a move away reads nothing, so it counts from a window not in front too (macOS scrolls one under
    // the pointer); letting go reads, so not from a window that was left.
    if (view.person) {
      if (!view.atBottom || state.value.newerAvailable) { this.moved(state); return }
      if (this.windowAway()) return
      state.view = { seenId: view.seenId, atBottom: true }; this.releaseHeld(state)
      return
    }
    if (this.windowAway()) return
    state.view = view; this.markRead(state)
  }
  // Plan 2026-11-15-inquiry-older-pages S2 (self-review 6 F3): a room whose first unread is older than its first page — the
  // page's oldest message from the other side is not read yet, and there are older ones — opens around that first unread,
  // as tdesktop's sublist opens around its inbox read till (RepliesList::buildFromData → computeInboxReadTillFull →
  // loadAround, data_replies_list.cpp:366-389). The window waits for it (no rows, nothing read), and the bar then stands at
  // the true first unread. Not found, or not read: the room opens at its end with no bar, never with it in the wrong place.
  // Review 11:1x ② (self-review 10 «처음 기다림»): the wait has the bound a chat's has — unreadHoldMs, 15 s
  // (history-widget.tsx:88 · :316): then the room shows its end, its reading held ('waiting', nothing said) while the read
  // goes on, and goes once to the first unread when it comes (entryFound), unless the person moved, let go or sent meanwhile.
  private enterAtUnread(state: ThreadState, history: InquiryHistory): void {
    const inquiry = state.inquiry
    if (!inquiry || inquiry.unread <= 0 || !this.unreadBeyondPage(state, history, inquiry)) return
    const readTill = inquiry.readTill ?? nothingRead
    state.value = { ...state.value, entryWait: true }
    const entry = new AbortController()
    state.entryRetry = entry
    state.entryTimer = setTimeout(() => {
      state.entryTimer = undefined
      if (this.thread !== state || state.entryRetry !== entry || !state.value.entryWait) return
      recordHistoryStep('inquiry-unread', 'tail')
      state.value = { ...state.value, entryWait: undefined, entryEnd: true, entryHeld: 'waiting' }
      this.changed()
    }, inquiryEntryHoldMs)
    // Nothing else is kept running by it (a closed room clears it too).
    ;(state.entryTimer as { unref?: () => void }).unref?.()
    const candidate = this.unreadCandidate(inquiry)
    void (async () => {
      const found = await this.findUnread(state, history, readTill, candidate, entry.signal)
      if (this.thread !== state || state.entryRetry !== entry) return
      clearTimeout(state.entryTimer); state.entryTimer = undefined; state.entryRetry = undefined
      recordHistoryStep('inquiry-unread', found.how)
      // Found after the end was shown: the window is a new one, as a found retry's (self-review 10 F4).
      if (found.how === 'found' && state.value.entryHeld === 'waiting') {
        state.view = null
        state.value = { ...state.value, entryHeld: undefined, entryFound: { id: found.id!, seq: (state.value.entryFound?.seq ?? 0) + 1 } }
        this.changed(); this.markRead(state)
        return
      }
      // Review 12:1x P2: the room stands at its read position (entryFound read) — at once, or after its end was shown.
      if (found.how === 'read') {
        state.view = null
        state.value = { ...state.value, entryWait: undefined, entryHeld: undefined, entryFound: { id: found.id!, seq: (state.value.entryFound?.seq ?? 0) + 1, read: true } }
        this.changed(); this.markRead(state)
        return
      }
      // Review 08:1x (reports/desktop/2026-11-16-around-fail.md §3): not read, the room opens at its end and holds its
      // reading — what it shows is not where its first unread is — as a chat's window holds it while its unread entry
      // waits (B617); the read meeting no network is tried again once the room is live (#5-D).
      // Review 10:5x D-2 (contract R3): refused for another reason ('failed': data, permission, index) — held too, and the
      // room says the unread could not be loaded; not read again, as the same refusal would come again.
      state.value = { ...state.value, entryWait: undefined, ...(found.how === 'found' ? {} : { entryEnd: true as const, entryHeld: heldFor(found.how) }) }
      if (found.how === 'network') this.retryUnread(state, history, readTill, candidate)
      this.changed(); this.markRead(state)
    })()
  }
  // Whether the room's first unread lies above its live page — the page's first message from the other side is unread
  // and there are older ones. Self-review 13 #1: with no read position (마) the count says it: the page holds the first
  // unread when its messages from the other side are at least as many as the room counts unread (the window bounds the bar
  // by the count, inquiry-entry.ts), so a room an older client wrote only the count for is not read from its beginning.
  private unreadBeyondPage(state: ThreadState, history: InquiryHistory, inquiry: Inquiry): boolean {
    if (!history.window.hasMore) return false
    const others = state.value.items.filter(item => !item.own && !item.system && item.createdAt !== null)
    if (!inquiry.readTill) return others.length < inquiry.unread
    const first = others[0]
    return Boolean(first) && !readCovers(inquiry.readTill, readCursor(positionAt(first!.createdAt!, first!.id)))
  }
  // The first unread is the other side's: a message from it, not a notice, not one this device deleted for itself.
  private unreadCandidate(inquiry: Inquiry): (doc: FirestoreDocument) => boolean {
    return doc => { try {
      const item = decodeInquiryMessage(doc, inquiry, this.uid)
      return item !== null && !item.own && !item.system && !this.hidden(inquiry.id, item.id)
    } catch { return false } }
  }
  // Review 18:1x ③: the room opened from the list's copy has its own answer now (its read position and unread count). Held
  // as the network's, it reads its first unread around as a room whose read around met no network does once live again
  // (retryUnread, entryFound); nothing unread, the hold goes. The person who moved, went down or sent meanwhile chose.
  // Self-review 16 F2: also a room whose entry a lock cut short (lockEntry), held 'network' or 'waiting'.
  private enterLate(state: ThreadState): void {
    const history = state.history, inquiry = state.inquiry
    // Self-review 16 F1: never on a history a lock closed — its nextLive answers at once, so waiting on it again and again
    // never let the main process do anything else. The room's start after the unlock brings its own, and its watch asks again.
    if (!history || history.isClosed || !inquiry || this.thread !== state || (state.value.entryHeld !== 'network' && state.value.entryHeld !== 'waiting') || state.entryRetry) return
    // The live page first: what it holds decides where the first unread is.
    if (state.value.status !== 'ready' || history.isKept) {
      if (!history.failed) void history.nextLive().then(() => { if (this.thread === state && state.history === history && !history.isClosed && !history.failed) this.enterLate(state) })
      return
    }
    recordHistoryStep('inquiry-unread', 'late answered')
    if (inquiry.unread <= 0) { this.releaseHeld(state); return }
    // Self-review 13 #1 · #8: the first unread on the live page stands under its bar as an open decides it (the read position,
    // bounded by the count); only one above the page is read around.
    if (!this.unreadBeyondPage(state, history, inquiry)) {
      const id = firstUnreadOnPage(state.value.items, inquiry.readTill, inquiry.unread)
      if (!id) { this.releaseHeld(state); return }
      state.view = null
      state.value = { ...state.value, entryHeld: undefined, entryFound: { id, seq: (state.value.entryFound?.seq ?? 0) + 1 } }
      this.changed(); this.markRead(state)
      return
    }
    this.retryUnread(state, history, inquiry.readTill ?? nothingRead, this.unreadCandidate(inquiry), true)
  }
  // Review 18:1x ③: a room with no copy to open from opens again by itself once the network is back (reachability.ts), as
  // the person closing and opening it would; a lock, a close or another room lets the wait go.
  // Review 19:0x ① (three apps alike): the network may never be said to come back — it was there and the server failed, or
  // the read ran out of time — so the room also tries again after a wait that doubles from 1 s to 60 s, while it is open and
  // its window in front (one that came due behind goes when the window is in front again), as a watch listens again after
  // its own growing wait (firestore-rpc.ts watch); the network's word still goes at once.
  private reopenWhenLive(state: ThreadState, clock: (attempt: number) => number = attempt => Math.min(60000, 1000 * 2 ** attempt)): void {
    state.reopen?.()
    const attempt = state.reopenAttempt ?? 0
    state.reopenAttempt = attempt + 1
    let due = false
    // Self-review 14 #1: the notice stays while a try is under way (startThread shows the room loading once its document
    // is there), so a room still offline does not blink to the spinner at each try. #2: the network's word starts the
    // waits again from 1 s, as tdesktop's restart forgets its retry wait (session_private.cpp restartNow).
    const go = (network = false): void => {
      stop()
      if (this.thread !== state || this.closed || this.locked || state.value.status !== 'error') return
      recordHistoryStep('inquiry-unread', network ? 'reopen network' : 'reopen')
      if (network) state.reopenAttempt = 0
      void this.startThread(state)
    }
    const unsubscribe = reachability.subscribe(() => go(true))
    const timer = setTimeout(() => { if (this.windowAway()) due = true; else go() }, clock(attempt))
    ;(timer as { unref?: () => void }).unref?.()
    const stop = (): void => {
      unsubscribe(); clearTimeout(timer)
      if (state.reopen === stop) { state.reopen = undefined; state.reopenWake = undefined }
    }
    state.reopen = stop
    state.reopenWake = () => { if (due) go() }
  }
  private async findUnread(state: ThreadState, history: InquiryHistory, readTill: ReadCursor, candidate: (doc: FirestoreDocument) => boolean, stop?: AbortSignal):
    Promise<{ how: 'found' | 'read' | 'network' | 'failed' | 'none' | 'left'; id?: string }> {
    try {
      const target = await history.unreadTarget(readTill, candidate)
      if (this.thread !== state || stop?.aborted) return { how: 'left' }
      if (!target) {
        // Self-review 13 #5: read from the beginning (마) there is no read position to stand at.
        if (readTill === nothingRead) return { how: this.thread !== state || stop?.aborted ? 'left' : 'none' }
        const at = await this.openAtRead(state, history, readTill, stop)
        return at ? { how: 'read', id: at } : { how: this.thread !== state || stop?.aborted ? 'left' : 'none' }
      }
      return await history.around(target, stop) ? { how: 'found', id: target.id } : { how: 'left' }
    } catch (error) { return { how: stop?.aborted ? 'left' : entryPassingFailure(error) ? 'network' : 'failed' } }
  }
  // Review 12:1x P2 (reports/desktop/2026-11-16-idle-wait-auth.md §5): no message from the other side in the pages read after
  // the read position — this side's own messages fill them, as the server does not move a sender's read position
  // (sendMorseInquiryMessage). tdesktop's sublist opens around its inbox read till whatever follows it (computeInboxReadTillFull
  // → loadAround, data_replies_list.cpp:366-382 · :528-545): the room is read around its read position and stands at the
  // newest row the read position covers, read down from there. Null: not moved (let go, or nothing there).
  private async openAtRead(state: ThreadState, history: InquiryHistory, readTill: ReadCursor, stop?: AbortSignal): Promise<string | null> {
    if (!await history.around(positionAt(readTill.at, readTill.id), stop) || this.thread !== state || stop?.aborted) return null
    const items = state.value.items
    const at = [...items].reverse().find(item => item.createdAt !== null && readCovers(readTill, readCursor(positionAt(item.createdAt, item.id))))
    return (at ?? items[0])?.id ?? null
  }
  // Review 08:1x (a chat's EntryWait.armUnread, entry-wait.ts:47): the next time the room's live page is current, its first
  // unread is read around once more, after the read position the room opened with (contract B610 «덧 3»), unless the person
  // has moved meanwhile (their own input, a search result) or left. Found, the room stands at it under its bar
  // (entryFound) and reads as any room does; no network again, it waits again; otherwise it stays held, saying nothing.
  private retryUnread(state: ThreadState, history: InquiryHistory, readTill: ReadCursor, candidate: (doc: FirestoreDocument) => boolean, now = false, tries = 0): void {
    const retry = new AbortController()
    state.entryRetry = retry
    // Review 18:1x ③: a late room whose live page is current already reads now. Review 21:4x (SR16 P4, R3): otherwise on
    // the next live or the network said to be back, whichever comes first (liveOrBack) — a quiet room whose listen stayed
    // up while only the read failed hears no next live. The word goes with the retry (a lock, a move, the room left).
    // Review 23:1x (R3 덧 · R10): or R10's clock — a read the server answered busy hears no word from the network.
    void (now ? Promise.resolve() : liveOrBack(history.nextLive(), retry.signal, retryDelay(tries))).then(async () => {
      if (this.thread !== state || state.entryRetry !== retry) return
      // Review 11:1x ②: the live page's watch ended in error — it is never current again. The hold stays, nothing said.
      if (history.failed) {
        state.entryRetry = undefined
        recordHistoryStep('inquiry-unread', 'again stopped')
        state.value = { ...state.value, entryHeld: 'other' }
        this.changed()
        return
      }
      const found = await this.findUnread(state, history, readTill, candidate, retry.signal)
      if (this.thread !== state || state.entryRetry !== retry) return
      recordHistoryStep('inquiry-unread', `again ${found.how}`)
      state.entryRetry = undefined
      if (found.how === 'network') { this.retryUnread(state, history, readTill, candidate, false, tries + 1); return }
      // Self-review 10 F4: the window is a new one — what the room's window last said it showed was the live page's.
      if (found.how === 'found' || found.how === 'read') state.view = null
      state.value = found.how === 'found' || found.how === 'read' ? { ...state.value, entryHeld: undefined,
        entryFound: { id: found.id!, seq: (state.value.entryFound?.seq ?? 0) + 1, ...(found.how === 'read' ? { read: true as const } : {}) } }
        : { ...state.value, entryHeld: heldFor(found.how) }
      this.changed(); this.markRead(state)
    })
  }
  // Self-review 16 F2: a lock (the app's, the screen's, sleep) closes the room's history while its entry is still being
  // decided — the read around its first unread under way, or waiting for the room to be live again. That read then answered
  // from the closed history (nothing there) and the room stayed held for good ('other'), its first unread never gone to and
  // nothing read until the person went down. The entry is decided again on the room the unlock starts, as a room opened from
  // the list's copy is once its own answer comes (enterLate): its end shown meanwhile, reading held, nothing said for a
  // wait the network did not cause. A hold the person already chose ('other') stays.
  private lockEntry(state: ThreadState): void {
    clearTimeout(state.entryTimer); state.entryTimer = undefined
    const held = state.value.entryHeld
    const deciding = Boolean(state.value.entryWait) || state.entryRetry !== undefined || held === 'waiting' || held === 'network'
    state.entryRetry?.abort(); state.entryRetry = undefined
    if (!deciding) return
    recordHistoryStep('inquiry-unread', 'locked')
    state.lateRoom = true
    state.value = { ...state.value, entryWait: undefined, entryEnd: true, entryHeld: held === 'network' ? 'network' : 'waiting' }
  }
  // Review 08:1x: the person moved in a room waiting to read its first unread again — it is not read again; the hold stays.
  private moved(state: ThreadState): void {
    // Self-review 11 F5b: a move (a search result) while the room still waits for the page around its first unread — that
    // read is let go before it can cut the result's own read around (InquiryHistory.around cancels the page under way); the
    // room ends its wait and holds its reading, as when it moved from its end.
    if (state.value.entryWait) {
      state.entryRetry?.abort(); state.entryRetry = undefined
      clearTimeout(state.entryTimer); state.entryTimer = undefined
      recordHistoryStep('inquiry-unread', 'moved')
      state.value = { ...state.value, entryWait: undefined, entryEnd: true, entryHeld: 'other' }
      this.changed()
      return
    }
    // Self-review 18 F3: a refusal's notice ('failed') goes with the move too, as the network's does; the hold stays.
    if (state.value.entryHeld !== 'network' && state.value.entryHeld !== 'waiting' && state.value.entryHeld !== 'failed') return
    state.entryRetry?.abort(); state.entryRetry = undefined
    recordHistoryStep('inquiry-unread', 'moved')
    state.value = { ...state.value, entryHeld: 'other' }
    this.changed()
  }
  // Review 08:1x (Q1): the person went down to the room's end by their own input, or sent from it — the hold goes and the
  // room reads what it shows, as it does at its end.
  private releaseHeld(state: ThreadState): void {
    if (!state.value.entryHeld) return
    state.entryRetry?.abort(); state.entryRetry = undefined
    recordHistoryStep('inquiry-unread', 'released')
    state.value = { ...state.value, entryHeld: undefined }
    this.changed(); this.markRead(state)
  }
  // Plan 2026-11-15-inquiry-older-pages S1: the page before the open room's oldest row (tdesktop RepliesList::loadBefore).
  async older(request: InquiryThreadRequest): Promise<void> {
    const state = this.requireThread(request)
    this.allowed()
    try { await state.history?.older() } catch { throw new Error(tr('이전 메시지를 불러오지 못했습니다.')) }
  }
  // Review 14:4x (the user's decision: results, not a filtered list; a result opens its message): the open room's search,
  // a chat's search (message-search.ts) over this room's messages — read from the server page by page, newest first,
  // apart from the room's window, as the server's own query of channelInquiries/{id}/messages; nothing is marked read.
  // A result opens the room at its message, around it when the window does not hold it (S2 around, tdesktop
  // ComposeSearch activation → showPeerHistory at the message).
  private searchSpace(state: ThreadState): SearchSpace {
    const parent = `${documents}/channelInquiries/${state.request.inquiryId}`
    return { parent, position: inquiryRowPosition, held: () => this.held?.(state.request.inquiryId).list() ?? [],
      page: cursor => { const cutoff = state.inquiry?.cutoff ?? null; return pageQuery(parent, cursor, 'older', cutoff === null ? null : positionAt(cutoff, ''), pageSize + 1) },
      message: doc => {
        const inquiry = state.inquiry, item = inquiry ? decodeInquiryMessage(doc, inquiry, this.uid) : null
        return item && !item.system ? inquiryChatMessage(item, state.request.inquiryId) : null
      },
      sender: message => message.senderId === 'me' ? tr('나') : state.value.title || tr('상대방') }
  }
  async searchMessages(request: InquiryThreadRequest, id: string, query: string): Promise<SearchSnapshot> {
    const state = this.requireThread(request)
    this.allowed()
    state.search?.close()
    // The room is the search's space; the chat it would otherwise describe is never read.
    const room = { summary: { id: inquiryQueueChatId(request.inquiryId) } } as unknown as ReadDialog
    const search: MessageSearch = new MessageSearch(id, room, query, this.source, snapshot => {
      if (this.thread !== state || state.search !== search) return
      state.value = { ...state.value, search: snapshot }; this.changed()
    }, () => ++this.searchRevision, null, messageId => this.hidden(request.inquiryId, messageId), this.searchSpace(state))
    state.search = search
    return search.more()
  }
  private requireSearch(request: InquiryThreadRequest, id: string): { state: ThreadState; search: MessageSearch } {
    const state = this.requireThread(request)
    if (!state.search || state.search.id !== id) throw new Error(tr('검색이 변경되었습니다. 다시 검색해 주세요.'))
    return { state, search: state.search }
  }
  async moreSearch(request: InquiryThreadRequest, id: string): Promise<SearchSnapshot> { return this.requireSearch(request, id).search.more() }
  closeSearch(request: InquiryThreadRequest, id: string): void {
    const state = this.thread
    if (!state || state.request.requestId !== request.requestId || state.request.inquiryId !== request.inquiryId || state.search?.id !== id) return
    state.search.close(); state.search = undefined
    state.value = { ...state.value, search: undefined }; this.changed()
  }
  async jumpSearch(request: InquiryThreadRequest, id: string, messageId: string): Promise<void> {
    const { state, search } = this.requireSearch(request, id)
    this.moved(state)
    const target = search.target(messageId)
    if (!target) throw new Error(tr('검색 결과가 변경되었거나 만료되었습니다. 다시 검색해 주세요.'))
    // Self-review 8 F1: while ↓ waits for the live page the rows are the window it let go — a result among them is read
    // around too, not stood at in rows that are about to go.
    if (!state.history?.isReady || !this.docOf(state, messageId)) {
      let moved: boolean | undefined
      try { moved = await state.history?.around(target) } catch { throw new Error(tr('메시지로 이동하지 못했습니다. 연결을 확인한 뒤 다시 시도해 주세요.')) }
      // Self-review 7 R5: let go by something newer (↓, another result, the room closing) — the window did not move there.
      if (!moved) return
    }
    if (this.thread !== state) return
    state.value = { ...state.value, focus: { id: messageId, seq: (state.value.focus?.seq ?? 0) + 1 } }
    this.changed()
  }
  // S2: the page after the open room's newest row, in a window that does not reach the newest (RepliesList::loadAfter).
  async newer(request: InquiryThreadRequest): Promise<void> {
    const state = this.requireThread(request)
    this.allowed()
    try { await state.history?.newer() } catch { throw new Error(tr('다음 메시지를 불러오지 못했습니다.')) }
  }
  // «최근 메시지로 이동» in a window that no longer reaches the newest: the live page again.
  // Review 08:4x (as Android's ↓): the person chose the room's end — a room holding its reading lets it go.
  latest(request: InquiryThreadRequest): void { const state = this.requireThread(request); state.history?.latest(); this.releaseHeld(state) }
  // The microphone is granted to a recording only while its room is open, as a chat's is to its chat.
  requireOpenThread(request: InquiryThreadRequest): void { this.requireThread(request); this.allowed() }
  requireOpenRoom(inquiryId: string): void { this.requireOpenThread({ requestId: this.thread?.request.requestId ?? '', inquiryId }) }
  private requireThread(request: InquiryThreadRequest): ThreadState {
    const state = this.thread
    if (!state || state.request.requestId !== request.requestId || state.request.inquiryId !== request.inquiryId || !state.inquiry || state.value.status !== 'ready') throw new Error(tr('문의를 다시 열어 주세요.'))
    return state
  }
  // A message written into the room needs only the room itself: who this account is in it. Its messages may still be
  // loading or reconnecting, and the connection may be down: what is written goes to the device queue, which sends it
  // when it can (inquiry-sends.ts), as Telegram lets a chat be written in while it connects.
  private requireRoom(request: InquiryThreadRequest): ThreadState {
    const state = this.thread
    if (!state || state.request.requestId !== request.requestId || state.request.inquiryId !== request.inquiryId || !state.inquiry || state.value.status === 'error') throw new Error(tr('문의를 다시 열어 주세요.'))
    return state
  }

  // scheduleNextTTLs(): the room comes back exactly when its next message expires, drops what has expired from the
  // screen and takes it from the server too, so both sides lose it at the same moment.
  private expireMessages(state: ThreadState): void {
    clearTimeout(state.expiryTimer); state.expiryTimer = undefined
    if (this.thread !== state || !state.inquiry || state.value.status !== 'ready') return
    const now = serverNow(), current = state.inquiry
    const items = state.value.items.filter(item => { const doc = this.docOf(state, item.id); return !doc || (time(doc.fields, 'deleteAt') ?? Number.MAX_SAFE_INTEGER) > now })
    if (items.length !== state.value.items.length) state.value = { ...state.value, items }
    state.expired?.sweep(state.rows.values())
    const next = nextExpiry([...state.rows.values(), ...(state.heldRows?.values() ?? [])], now)
    if (next !== null) state.expiryTimer = setTimeout(() => { if (this.thread === state) { this.expireMessages(state); this.changed() } }, Math.min(2147483647, Math.max(1, next - now + 1)))
  }

  // A message hidden on this device leaves the open room at once, as it leaves a chat's history.
  // B327: this account's inquiry boundaries as last received. The open room leaves out what is now at or before its
  // boundary at once (a boundary only moves forward), and the list follows with its next snapshot.
  setMine(clears: Map<string, MyHistoryClear>): void {
    this.mine = new Map([...clears].map(([id, value]) => [id, { cutoff: positionMilliseconds(value.cutoff), removeRow: value.removeRow }]))
    const state = this.thread, clear = state ? this.mine.get(state.request.inquiryId) : undefined
    if (!state?.inquiry || !clear || (state.inquiry.cutoff !== null && state.inquiry.cutoff >= clear.cutoff)) return
    state.inquiry = { ...state.inquiry, cutoff: clear.cutoff }
    // Self-review 8 F3: and its search, whose results at or before the boundary are gone too.
    state.search?.hiddenChanged()
    const items = state.value.items.filter(item => item.createdAt === null || item.createdAt > clear.cutoff)
    if (items.length !== state.value.items.length) { state.value = { ...state.value, items }; this.changed() }
  }
  refreshHidden(): void {
    const state = this.thread
    // Self-review 8 F3: the room's search hears it as a chat's does (session.ts hiddenChanged), also for a result older
    // than the window, which no item here shows.
    state?.search?.hiddenChanged()
    if (!state?.inquiry || state.value.status !== 'ready') return
    const current = state.inquiry
    const items = state.value.items.filter(item => !this.hidden(current.id, item.id))
    if (items.length === state.value.items.length) return
    state.value = { ...state.value, items }
    this.changed()
  }

  // The room being read right now, so nothing announces what is already on screen.
  get openThreadId(): string | null { return this.thread && !this.locked && !this.closed ? this.thread.request.inquiryId : null }

  // Self-review 3 M2: a window really left (blurred, hidden, minimized, screen locked) loses the view it gave — it can be
  // scrolled meanwhile — and gives it again on focus (channel-inquiry-panel.tsx); a focus reads nothing before. Self-review 4
  // S3: a menu over the window is not that — it does not blur it and nothing is scrolled under it — so the view stays.
  activity(): void {
    const state = this.thread
    if (!state) return
    if (this.windowAway()) state.view = null
    // Review 19:0x ①: an open that came due while the window was behind goes now it is in front.
    else state.reopenWake?.()
    this.markRead(state)
  }

  // MediaSession resolver: a photo of the open room, pinned to the document the renderer saw.
  mediaResource(inquiryId: string, request: MediaRequest): MediaResource | null {
    const state = this.thread
    if (this.closed || this.locked || !state?.inquiry || state.request.inquiryId !== inquiryId || state.value.status !== 'ready') return null
    const doc = this.docOf(state, request.messageId)
    const item = state.value.items.find(entry => entry.id === request.messageId)
    if (!doc || !item?.attachments?.length || documentVersion(doc) !== request.version || item.version !== request.version) return null
    return mediaResources(doc, inquiryId, item.kind, false, 'inquiry')[request.index] ?? null
  }

  versionOf(inquiryId: string, messageId: string): string | null {
    const state = this.thread
    return state?.request.inquiryId === inquiryId ? state.value.items.find(entry => entry.id === messageId)?.version ?? null : null
  }
  // A message of the open room as a forward source: what a chat message carries, and the objects it points at, so
  // the same preparation a chat forward uses downloads and re-sends them (Telegram forwards by re-sending content).
  forwardSource(inquiryId: string, messageId: string, version: string): ForwardMediaSource {
    const state = this.thread
    if (this.closed || this.locked || !state?.inquiry || state.request.inquiryId !== inquiryId || state.value.status !== 'ready') throw new Error(tr('문의를 다시 열어 주세요.'))
    const item = state.value.items.find(entry => entry.id === messageId)
    const doc = this.docOf(state, messageId)
    if (!item || !doc || item.system || item.version !== version || documentVersion(doc) !== version) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
    const parts = item.attachments?.length ? mediaResources(doc, inquiryId, item.kind, false, 'inquiry') : []
    const resources = (item.attachments ?? []).map(part => {
      const resource = parts[part.index]
      if (!resource?.path || !resource.summary.available) throw new Error(tr('파일을 불러올 수 없어요.'))
      return resource
    })
    return { message: inquiryChatMessage(item, inquiryId), resources }
  }

  // ChannelInquiryChatView uploadAndSendImage: the bytes reach storage first, then the same canonical send the text
  // path uses carries the download URL (iOS keeps it in text as well). Both are the queue's (inquiry-sends.ts): the
  // photo is handed over with the message and goes when it can, under the message's id.
  async sendPhoto(request: InquiryPhotoRequest, bytes: Uint8Array): Promise<'queued'> {
    const state = this.requireRoom(request)
    if (!bytes.byteLength || bytes.byteLength >= maxInquiryPhotoBytes) throw new Error(tr('10 MB 미만의 사진만 보낼 수 있습니다.'))
    inquiryAttachmentPath(request.inquiryId, request.messageId, 'jpg')
    await this.sendHere({ id: request.messageId, inquiryId: request.inquiryId,
      message: { senderType: state.value.role, type: 'image', ...(request.caption ? { imageCaption: request.caption } : {}), ...this.replyFields(state, request.replyToId), ...silentField(request) },
      preview: { kind: 'image', text: tr('사진') }, media: { bytes, extension: 'jpg', noun: tr('사진'), urlInText: true } })
    return 'queued'
  }
  // A sticker of this device's library, sent into a room as it is sent into a chat: the object goes to the room's
  // own folder and the message is a «sticker» of the usual 512 by 512 (ChatRoomView.sendStickerMessage).
  // B195: a sticker the server holds a copy of goes as a reference to it; sendMorseInquiryMessage checks stickerFiles and
  // fills the address (morse-release-authority canonicalMessage, as acceptMessage does in a chat).
  async sendStickerReference(request: InquiryTargetRequest, sticker: { id: string; kind: 'png' | 'gif' | 'mp4'; setId?: string }): Promise<'queued'> {
    const state = this.requireRoom(request)
    if (!/^[a-f0-9]{64}$/.test(sticker.id)) throw new Error(tr('스티커를 보내지 못했습니다.'))
    await this.sendHere({ id: request.messageId, inquiryId: request.inquiryId,
      message: { senderType: state.value.role, type: 'sticker', text: '', stickerId: sticker.id, stickerKind: sticker.kind, ...(sticker.setId ? { stickerSetId: sticker.setId } : {}), ...silentField(request) },
      preview: { kind: 'sticker', text: tr('스티커') } })
    return 'queued'
  }
  async sendSticker(request: InquiryTargetRequest, sticker: { extension: 'png' | 'gif' | 'webp' | 'mp4'; bytes: Buffer }): Promise<'queued'> {
    const state = this.requireRoom(request)
    inquiryAttachmentPath(request.inquiryId, request.messageId, sticker.extension)
    if (!sticker.bytes.byteLength || sticker.bytes.byteLength >= maxInquiryAttachmentBytes) throw new Error(tr('스티커를 보내지 못했습니다.'))
    await this.sendHere({ id: request.messageId, inquiryId: request.inquiryId,
      message: { senderType: state.value.role, type: 'sticker', text: '', mediaWidthPx: stickerSidePx, mediaHeightPx: stickerSidePx, ...silentField(request) },
      preview: { kind: 'sticker', text: tr('스티커') }, media: { bytes: sticker.bytes, extension: sticker.extension, noun: tr('스티커'), urlInText: false } })
    return 'queued'
  }
  // ChannelInquiryChatView also sends videos and files. One is picked into this room's staging; a
  // video must be one (the picker also lists photos, which go through the photo send instead).
  async pickAttachment(request: InquiryThreadRequest, mode: InquiryAttachmentMode, choose: () => Promise<string[] | null>): Promise<AttachmentDraft | null> {
    this.requireThread(request)
    this.allowed()
    const current = (): boolean => !this.closed && !this.locked && this.thread?.request.requestId === request.requestId
    const draft = await this.attachments.pick(request.inquiryId, mode === 'file' ? 'file' : 'media', current, choose)
    if (draft && mode === 'video' && draft.kind !== 'video') { this.attachments.clear(draft.id); throw new Error(tr('MP4 또는 MOV 동영상을 선택해 주세요.')) }
    return draft
  }
  discardAttachment(id: string): void { this.attachments.clear(id) }
  // The app's own lock (session.ts setLocked).
  dropAttachments(): void { this.attachments.clear() }
  attachmentPreview(path: string, request: Request): Response {
    const state = this.thread
    if (this.closed || this.locked || !state) return new Response(null, { status: 403 })
    return this.attachments.response(state.request.inquiryId, path, request)
  }
  // Stored the way iOS stores it, then sent with the fields iOS sends (ChannelInquiryService.sendMessage):
  // a video's caption in text with its length, a file's name in text and fileName with its size. A video
  // also carries its size and thumbnail, which the server keeps and Telegram clients send. The staged file is put down
  // only once the queue holds it.
  async sendAttachment(request: InquiryAttachmentRequest, video: VideoFacts | null): Promise<'queued'> {
    const state = this.requireRoom(request)
    const part = this.attachments.take(request.inquiryId, request.draftId, request.itemId)
    if (!part || (part.kind !== 'video' && part.kind !== 'file')) throw new Error(tr('첨부를 다시 선택해 주세요.'))
    const kind = part.kind, noun = kind === 'video' ? tr('동영상') : tr('파일')
    try {
      if (!part.bytes.byteLength || part.bytes.byteLength >= maxInquiryAttachmentBytes) throw new Error(tr('50 MB 미만의 {0}만 보낼 수 있습니다.', [noun]))
      const extension = kind === 'file' ? 'bin' : part.extension === 'mov' ? 'mov' : 'mp4'
      inquiryAttachmentPath(request.inquiryId, request.messageId, extension)
      await this.sendHere({ id: request.messageId, inquiryId: request.inquiryId,
        message: { senderType: state.value.role, ...inquiryAttachmentFields(kind, part.name, part.size, request.caption, video, part.thumb), ...this.replyFields(state, request.replyToId), ...silentField(request) },
        preview: { kind, text: kind === 'video' ? tr('동영상') : part.name }, media: { bytes: part.bytes, extension, noun, urlInText: false } })
      this.attachments.clear(request.draftId)
      return 'queued'
    } finally { part.bytes.fill(0) }
  }
  // ChannelInquiryChatView.uploadAndSendVideo(isCircle: true): a video message recorded here, stored as MP4 and
  // sent as a round video with its square size, whole seconds and thumbnail.
  async sendRoundVideo(request: InquiryTargetRequest & { replyToId?: string }, bytes: Uint8Array, facts: { duration: number; thumb: string }, side: number): Promise<'queued'> {
    const state = this.requireRoom(request)
    const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    const type = mediaType(source)
    if (type.kind !== 'video' || type.extension !== 'mp4' || source.length >= 50 * 1024 * 1024) throw new Error(tr('녹화한 영상 메시지의 형식이나 크기를 확인해 주세요.'))
    inquiryAttachmentPath(request.inquiryId, request.messageId, 'mp4')
    await this.sendHere({ id: request.messageId, inquiryId: request.inquiryId,
      message: { senderType: state.value.role, ...inquiryAttachmentFields('video', 'video-message.mp4', source.length, '', { duration: facts.duration, width: side, height: side, thumb: facts.thumb }), isCircleVideo: true,
        ...this.replyFields(state, request.replyToId) },
      preview: { kind: 'video', text: tr('영상 메시지') }, media: { bytes: source, extension: 'mp4', noun: tr('영상 메시지'), urlInText: false } })
    return 'queued'
  }
  // ChannelInquiryChatView.uploadAndSendVoice: the recording is stored as M4A, then sent with its whole
  // seconds and waveform and no text. The capture is put down by the caller only once the queue holds it.
  async sendVoice(request: InquiryVoiceRequest, bytes: Uint8Array): Promise<'queued'> {
    const state = this.requireRoom(request)
    const source = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    if (source.length < 16 || source.length >= maxVoiceCaptureBytes) throw new Error(tr('녹음 크기를 확인해 주세요.'))
    forwardMediaFormat('voice', source)
    inquiryAttachmentPath(request.inquiryId, request.messageId, 'm4a')
    const { mediaUrl: _url, ...voice } = inquiryVoiceFields('', request.duration, request.waveform)
    const seconds = Math.max(1, Math.round(request.duration))
    await this.sendHere({ id: request.messageId, inquiryId: request.inquiryId,
      message: { senderType: state.value.role, ...voice, ...this.replyFields(state, request.replyToId), ...silentField(request) },
      preview: { kind: 'voice', text: tr('음성 메시지 · {0}:{1}', [Math.floor(seconds / 60), String(seconds % 60).padStart(2, '0')]) },
      media: { bytes: source, extension: 'm4a', noun: tr('음성 메시지'), urlInText: false } })
    return 'queued'
  }
  // Review 08:1x (Q1, as Android and iOS): a send from the open room's composer lets its held reading go — the room goes to
  // its end with it (EndFollower.changed).
  private async sendHere(request: InquirySendRequest): Promise<void> {
    await this.enqueue(request)
    const state = this.thread
    if (state && state.request.inquiryId === request.inquiryId) { this.sentWaiting(state); this.releaseHeld(state) }
  }
  // Review 11:1x ② (self-review 7 R7): a message sent while the room waits for its first unread — the person's own input at
  // the room's end, as a chat's own input in the room ends its wait (history-widget.tsx release) — ends the wait: the room
  // shows its end and reads, and the read around is not put in.
  private sentWaiting(state: ThreadState): void {
    if (!state.value.entryWait) return
    state.entryRetry?.abort(); state.entryRetry = undefined
    clearTimeout(state.entryTimer); state.entryTimer = undefined
    recordHistoryStep('inquiry-unread', 'sent')
    state.value = { ...state.value, entryWait: undefined, entryEnd: true }
    this.changed(); this.markRead(state)
  }
  // markMorseInquiryRead: the message the window shows (B618, inquiryReadTarget), once, while the room is on screen. One this side
  // deleted for itself counts too: deleting it is past reading it, and the server counts unread messages after the
  // position it is given, so a room whose unread messages were all deleted here would otherwise keep counting them
  // (Telegram leaves deleted messages out of the unread count).
  private markRead(state: ThreadState): void {
    // S2: nothing while the room waits for the page around its first unread; a window that does not reach the newest is
    // never at the room's end.
    if (state.value?.entryWait) return
    // Review 08:1x: nor while it holds its reading, opened at its end with its first unread not read.
    if (state.value?.entryHeld) return
    const view = state.view && state.value?.newerAvailable ? { ...state.view, atBottom: false } : state.view
    const latest = inquiryReadTarget(state.rows.values(), this.uid, this.ownView(state, view), state.marked, state.value?.readTill ?? null)
    if (!latest || this.locked || this.closed || !this.foreground()) return
    // Review 10:5x D-1 (contract inquiry-read-entry-1217 R13): the window in front decides a read; one decided while the read
    // before it is on its way is sent once that one ends, wherever the window is then — as a chat's ReadSync sends a read
    // already decided (read-sync.ts, self-review 11 F3) and tdesktop's sendReadRequests send with no look at the window.
    // Self-review 18 F1: a read only goes forward — a later view further up (scrolled) does not replace one decided after it.
    // Self-review 18 F2: nor is one at or before the read on its way decided (tdesktop returns for sentReadTill >= tillId,
    // data_histories.cpp:286-289); it is behind what goes.
    if (state.sending) {
      if (!readCovers(state.decided ?? state.sending, latest)) state.decided = latest
      return
    }
    this.sendRead(state, latest)
  }
  private sendRead(state: ThreadState, target: ReadCursor): void {
    state.sending = target
    const ended = (done: boolean): void => {
      state.sending = null
      // Taken: the place read here moves forward only (History::setInboxReadTill accumulate_max, history.cpp:3816-3827).
      // Refused or not answered: nothing moves, and a later look may send it again, as tdesktop clears sentReadTill.
      if (done && (!state.marked || compareReadCursor(target, state.marked) > 0)) state.marked = target
      const decided = state.decided
      state.decided = undefined
      if (this.thread !== state) return
      // Still after what is read, still a row of the room, not covered by its read position — and the room neither locked,
      // closed nor holding its reading meanwhile.
      const next = decided && !this.locked && !this.closed && !state.value.entryWait && !state.value.entryHeld
        ? inquiryReadTarget(state.rows.values(), this.uid, { seenId: decided.id, atBottom: false }, state.marked, state.value.readTill ?? null) : null
      if (next) { this.sendRead(state, next); return }
      if (done) this.markRead(state)
    }
    void callMorseFunction(this.auth, 'markMorseInquiryRead', { inquiryId: state.request.inquiryId, messageId: target.id, expectedUid: this.uid }, AbortSignal.timeout(65000))
      .then(() => ended(true), () => ended(false))
  }

  // sendMorseInquiryMessage accepts one message per client id, so the queue sends it again under that id until the
  // server has it (inquiry-sends.ts).
  async send(request: InquiryTextRequest & { replyToId?: string }): Promise<'queued'> {
    const state = this.requireRoom(request)
    await this.sendHere({ id: request.messageId, inquiryId: request.inquiryId,
      message: { senderType: state.value.role, type: 'text', text: request.text, ...this.replyFields(state, request.replyToId), ...silentField(request) },
      preview: { kind: 'text', text: request.text } })
    return 'queued'
  }
  // The message a send answers must be one of this room, and not a notice line: what the room shows, the send says.
  private replyFields(state: ThreadState, replyToId?: string): { replyToId?: string } {
    if (!replyToId) return {}
    const original = state.value.items.find(item => item.id === replyToId)
    if (!original || original.system) throw new Error(tr('답장할 메시지를 다시 선택해 주세요.'))
    return { replyToId }
  }

  // Backlog #56 (review 11-27 13:1x ②): a reply written in the room's notification goes in through the room's own send, as
  // a forward does (deliverForward) — the room need not be open; the server decides the side from the room document.
  async noticeReply(inquiryId: string, text: string): Promise<void> {
    const words = text.trim()
    if (!words) return
    inquiryText(words)
    this.allowed()
    const doc = await this.source.getDocument(`${documents}/channelInquiries/${inquiryId}`, this.signal())
    if (!doc) throw new Error(tr('문의를 찾을 수 없습니다.'))
    // Release security pass 12-01 P3: the composer's text rule (inquiryText, above) — length and the server's markers.
    const inquiry = decodeInquiry(doc, this.uid)
    await this.enqueue({ id: randomUUID().toUpperCase(), inquiryId, message: { senderType: inquiry.role, type: 'text', text: words }, preview: { kind: 'text', text: words } })
  }
  // A message forwarded into a room, from a chat or from another room. Telegram re-sends the content, so it goes in
  // through the room's own send (sendMorseInquiryMessage) — the room does not have to be open, and the server decides
  // the sender's side from the room document, as it does for every message of a room. Each part is handed to the queue
  // under an id of its own, which it keeps however many times it has to go.
  // B263 §2-1: a forward into a room says so and names its original, as a chat's does (sendMorseInquiryMessage builds
  // the room message's forwardInfo from it).
  async deliverForward(inquiryId: string, content: { kind: 'text'; text: string; event?: EventFields } | { kind: 'media'; media: PreparedForwardMedia }, validate: () => void,
    original: import('../../shared/model').ForwardWireSource | null, copyId: (part: number) => string = () => randomUUID().toUpperCase()): Promise<void> {
    // #355: none — the comment of a forward, the person's own words.
    const forwarded = original ? { isForwarded: true as const, forwardSource: original } : {}
    this.allowed(); validate()
    const doc = await this.source.getDocument(`${documents}/channelInquiries/${inquiryId}`, this.signal())
    if (!doc) throw new Error(tr('문의를 찾을 수 없습니다.'))
    const inquiry = decodeInquiry(doc, this.uid)
    validate()
    // Review 10:5x D-3 (contract R9): a forward into the room that is open is a send — the person chose its end, as a send
    // from it does (sendHere).
    const sentHere = (): void => { const state = this.thread; if (state && state.request.inquiryId === inquiryId) { this.sentWaiting(state); this.releaseHeld(state) } }
    if (content.kind === 'text') {
      await this.enqueue({ id: copyId(0), inquiryId, message: { senderType: inquiry.role, type: 'text', text: content.text, ...eventWire(content.text, content.event), ...forwarded }, preview: { kind: 'text', text: shownWords({ kind: 'text', text: content.text, event: content.event }) } })
      sentHere()
      return
    }
    const media = content.media
    refuseInquiryForward(media)
    const noun = forwardNoun(media)
    for (const [index, part] of media.parts.entries()) {
      validate()
      const messageId = copyId(index), extension = inquiryAttachmentExtension(part.extension)
      // Only the first message of an album carries the caption, as one message carried it before.
      const caption = index === 0 ? media.caption : ''
      const voice = media.kind === 'voice' ? (({ mediaUrl: _url, ...fields }) => fields)(inquiryVoiceFields('', media.metadata.voiceDuration ?? 1, media.metadata.voiceWaveform ?? [])) : null
      const message = media.kind === 'image' ? { type: 'image', ...(caption ? { imageCaption: caption } : {}) }
        : voice ?? inquiryAttachmentFields(media.kind === 'video' ? 'video' : 'file', part.name, part.bytes.length, caption,
          media.kind === 'video' ? { duration: media.metadata.videoDuration ?? 0, width: media.metadata.videoWidthPx ?? 0, height: media.metadata.videoHeightPx ?? 0, thumb: media.metadata.thumbData ?? '' } : null,
          media.kind === 'file' ? media.metadata.thumbData ?? '' : '')
      const kind = media.kind === 'image' ? 'image' : media.kind === 'voice' ? 'voice' : media.kind === 'video' ? 'video' : 'file'
      await this.enqueue({ id: messageId, inquiryId, message: { senderType: inquiry.role, ...message, ...forwarded },
        preview: { kind, text: kind === 'file' ? part.name : noun }, media: { bytes: part.bytes, extension, noun, urlInText: media.kind === 'image' } })
      // Self-review 18 F4: each part put in is sent — an album that fails part way has still sent its first ones.
      sentHere()
    }
  }
  // «모두에게 고정» / «고정 해제»: the room document keeps the ids, as a chat does (AppState.pinMessageForAll).
  async setPinned(request: InquiryTargetRequest & { pinned: boolean }): Promise<void> {
    const state = this.requireThread(request)
    if (!state.value.items.some(item => item.id === request.messageId && !item.system)) throw new Error(tr('고정할 메시지를 다시 선택해 주세요.'))
    if (request.pinned && state.value.pinnedIds.length >= freePinLimit) throw new Error(tr('고정은 {0}개까지 할 수 있습니다. 먼저 하나를 해제해 주세요.', [freePinLimit]))
    // #626 §11 ㉤③ (as a chat's, session.ts pinMessage): the room document is read by both.
    if (this.pinsHere && (request.pinned ? this.held?.(request.inquiryId).get(request.messageId) : state.here?.includes(request.messageId))) {
      await this.pinsHere.set(request.inquiryId, request.messageId, request.pinned)
      state.here = [...(state.here ?? []).filter(id => id !== request.messageId), ...(request.pinned ? [request.messageId] : [])]
      state.value = { ...state.value, pinnedIds: this.pinnedOf(state) }; this.changed()
      if (request.pinned || !state.roomPins?.includes(request.messageId)) return
    }
    this.allowed()
    try { await this.source.setInquiryPinnedForAll(request.inquiryId, request.messageId, request.pinned, this.signal()) }
    catch (error) { throw new Error(error instanceof DocumentWriteFailure && error.uncertain ? tr('고정 결과를 확인하지 못했습니다. 잠시 후 대화를 확인해 주세요.') : tr('메시지를 고정하지 못했습니다.')) }
  }
  // The room's auto-delete policy, as a chat's. The change names its actor, which firestore.rules requires
  // (autoDeletePolicyActorOk), and the server writes the notice line and stamps the messages.
  async setAutoDelete(request: InquiryAutoDeleteRequest): Promise<void> {
    const state = this.requireThread(request)
    const inquiry = state.inquiry!
    if (inquiry.autoDeleteSeconds === request.seconds) return
    this.allowed()
    try { await this.source.setInquiryAutoDelete(this.uid, request.inquiryId, request.seconds, this.signal()) }
    catch (error) { throw new Error(error instanceof DocumentWriteFailure && error.uncertain ? tr('자동 삭제 설정 결과를 확인하지 못했습니다. 잠시 후 대화를 확인해 주세요.') : tr('자동 삭제 설정을 저장할 수 없어요. 연결을 확인해 주세요.')) }
  }
  // «예약 전송»: the server sends the text into this room at its time (talky-scheduled-online-messages).
  // The queue document names the room, and its chatId is the room's client id, as the rules require.
  async schedule(request: InquiryScheduleRequest): Promise<void> {
    this.requireThread(request)
    if (request.scheduledAt <= Date.now() || request.scheduledAt > Date.now() + maxScheduleAheadMs) throw new Error(tr('예약 시간은 지금 이후 1년 안으로 골라 주세요.'))
    this.allowed()
    try { await this.source.createDeferredMessage('scheduledMessages', request.messageId, inquiryQueueFields(request, this.uid), this.signal()) }
    catch (error) { throw new Error(error instanceof DocumentWriteFailure && error.uncertain ? tr('예약 결과를 확인하지 못했습니다. 예약된 메시지 목록을 확인해 주세요.') : tr('메시지를 예약하지 못했습니다.')) }
  }
  async cancelScheduled(request: InquiryTargetRequest): Promise<void> {
    this.requireThread(request)
    if (!this.scheduled.has(inquiryQueueChatId(request.inquiryId), 'scheduled', request.messageId)) throw new Error(tr('예약된 메시지를 다시 확인해 주세요.'))
    this.allowed()
    try { await this.source.deleteDeferredMessage(deferredCollections.scheduled, request.messageId, this.signal()) }
    catch { throw new Error(tr('예약을 취소하지 못했어요')) }
  }
  // Words of an edit whose answer was lost: the message having them by now is this edit, not another device's.
  private readonly unsureEdits = new Map<string, string[]>()
  async edit(request: InquiryTextRequest): Promise<void> {
    const state = this.requireThread(request), item = state.value.items.find(entry => entry.id === request.messageId)
    if (!item || !item.own || item.kind !== 'text' || forwardedCopy(item)) throw new Error(tr('내가 보낸 텍스트 메시지만 편집할 수 있습니다.'))
    this.allowed()
    const key = `${request.inquiryId}/${request.messageId}`, unsure = this.unsureEdits.get(key) ?? []
    // Given other words since the person began: theirs do not go over them (message-actions.ts unchanged; contracts/414-edit-command.md §0-1).
    if (request.base !== undefined && item.text !== request.base) {
      if (item.text === request.text) { this.unsureEdits.delete(key); return }
      if (!unsure.includes(item.text)) throw new Error(tr('메시지가 변경되었습니다. 최신 메시지에서 다시 선택해 주세요.'))
    }
    const held = Boolean(this.held?.(request.inquiryId).get(request.messageId)) // #626 §4-10: where it is kept, at once
    try { if (held || await this.editCommand() === false || !await this.commandEdit(request, item.text)) await this.source.editInquiryMessage(request.inquiryId, request.messageId, request.text, this.signal(), held); this.unsureEdits.delete(key) }
    catch (error) {
      if (error instanceof MessageMutationFailure && error.stale) throw new Error(tr('메시지가 변경되었습니다. 최신 메시지에서 다시 선택해 주세요.'))
      const lost = (error instanceof DocumentWriteFailure && error.uncertain) || (error instanceof MessageMutationFailure && !error.definitive)
      if (lost) this.unsureEdits.set(key, [...unsure, request.text])
      throw new Error(lost ? tr('편집 결과를 확인하지 못했습니다. 잠시 후 대화를 확인해 주세요.') : tr('메시지를 편집하지 못했습니다.'))
    }
  }
  // Under one id, so one whose answer was lost, or that was told to wait, is asked for again: twice more, then it is said.
  private async commandEdit(request: InquiryTextRequest, base: string): Promise<boolean> {
    const id = randomUUID()
    for (let left = 2; ; left--) {
      try { return await editMessageText(this.auth, this.uid, { id, inquiryId: request.inquiryId, messageId: request.messageId, text: request.text }, base, this.signal()) }
      catch (error) {
        const wait = error instanceof FloodWaited ? error.waitMs : error instanceof MessageMutationFailure && !error.definitive ? 1000 : 0
        if (!left || !wait || wait > 10_000) throw error
        await new Promise(resolve => setTimeout(resolve, wait)); this.allowed()
      }
    }
  }
  // ChannelInquiryService.toggleReaction → setMorseMessageReaction with the inquiry: the whole selection of this
  // account goes, and the message's watch brings the result back.
  async react(request: InquiryReactionRequest): Promise<void> {
    const state = this.requireThread(request), item = state.value.items.find(entry => entry.id === request.messageId)
    if (!item || item.system) throw new Error(tr('최신 메시지를 다시 선택해 주세요.'))
    this.allowed()
    await setMessageReaction(this.auth, this.uid, { id: randomUUID(), chatId: inquiryQueueChatId(request.inquiryId), messageId: request.messageId, reactions: request.reactions },
      this.signal(), request.inquiryId)
  }
  // reactionUpdated for a message of the open room: its item takes the event's reactions until the document catches up.
  reactionUpdated(inquiryId: string, messageId: string, map: Record<string, unknown>, version: number): void {
    const state = this.thread
    if (!state || this.closed || state.request.inquiryId !== inquiryId) return
    const doc = this.docOf(state, messageId)
    if (!doc || !state.reactionUpdates.remember(messageId, map, version, doc)) return
    const reactions = state.reactionUpdates.reactions(messageId, doc, this.uid)
    if (!reactions) return
    state.value = { ...state.value, items: state.value.items.map(item => item.id === messageId ? { ...item, reactions } : item) }
    this.changed()
  }
  // #866 (as #848 for a chat's, message-overlay.ts; the iPhone MorseMessageMutationJournal enqueueDeletion): one deleted for both sides leaves the open
  // room when it is pressed, whatever page comes meanwhile, and comes back when the server refuses it or did not answer.
  private readonly leaving = new Set<string>()
  private removals: Promise<void> = Promise.resolve()
  private hidden(inquiryId: string, messageId: string): boolean { return this.hiddenHere(inquiryId, messageId) || this.leaving.has(`${inquiryId}/${messageId}`) }
  async remove(request: InquiryTargetRequest): Promise<void> {
    const state = this.requireThread(request), item = state.value.items.find(entry => entry.id === request.messageId)
    if (!item || !item.own) throw new Error(tr('내가 보낸 메시지만 삭제할 수 있습니다.'))
    this.allowed()
    const key = `${request.inquiryId}/${request.messageId}`
    this.leaving.add(key); this.refreshHidden()
    // One after another, in the order they were chosen.
    const answer = this.removals.then(() => this.held?.(request.inquiryId).get(request.messageId) // #626 §4-10
      ? this.source.deleteHeld(inquiryQueueChatId(request.inquiryId), request.messageId, this.signal()) : this.source.deleteInquiryMessage(request.inquiryId, request.messageId, this.signal()))
    this.removals = answer.catch(() => {})
    try { await answer }
    catch (error) { this.leaving.delete(key); this.thread?.history?.changedNow(); throw new Error(error instanceof DocumentWriteFailure && error.uncertain ? tr('삭제 결과를 확인하지 못했습니다. 잠시 후 대화를 확인해 주세요.') : tr('메시지를 삭제하지 못했습니다.')) }
  }
  // A4: the boundary is the newest message this device has from the server when the person presses (not one still on
  // its way), and the room here drops everything up to it at once, as Telegram does up to max_id. What stays after that
  // follows the room document's own boundary (historyRevokedAt), not the answer's.
  async clear(request: InquiryThreadRequest): Promise<'done' | 'unconfirmed'> {
    const state = this.requireThread(request)
    this.allowed()
    const newest = state.value.items.filter(item => item.createdAt !== null).reduce<InquiryMessageItem | null>((last, item) => !last || item.createdAt! > last.createdAt! ? item : last, null)
    const upTo = newest ? { messageId: newest.id, createdAtMillis: Math.floor(newest.createdAt!) } : null
    if (newest && this.thread === state) {
      state.value = { ...state.value, items: state.value.items.filter(item => item.createdAt === null || item.createdAt > newest.createdAt!) }
      this.changed()
    }
    return this.clearHistory({ id: randomUUID(), kind: 'inquiry-clear', targetId: request.inquiryId, seen: null, upTo })
  }

  // iOS ChannelInquiryService.deleteInquiry: the room is one document both sides read, so removing it
  // removes the conversation for the other person as well. Its messages go through the same server call
  // «대화 기록 모두 삭제» uses — it pages through them and leaves a cleanup job behind — and then the
  // room itself. A room already gone is not an error. #840: the device queue does both (history-clears.ts deleteInquiry),
  // connected or not, until the room is gone, as a private chat's deletion goes; an answer lost used to leave the room.
  async deleteRoom(inquiryId: string): Promise<'done' | 'unconfirmed'> {
    let doc = this.listedRoom(inquiryId)
    if (!doc) {
      this.allowed()
      doc = await this.source.getDocument(`${documents}/channelInquiries/${inquiryId}`, this.signal())
        .catch(() => { throw new Error(tr('문의를 불러오지 못했습니다. 연결을 확인해 주세요.')) })
    }
    if (!doc) return 'done'
    decodeInquiry(doc, this.uid)
    // #867: what is on screen now is what goes; it may go hours later.
    const last = inquiryLast(doc, this.thread?.request.inquiryId === inquiryId ? this.thread.value.items : [])
    // What still waits here to be sent to the room goes with it at once (tdesktop History::clear drops what is being sent).
    await this.forgetRoom(inquiryId).catch(() => {})
    const result = await this.clearHistory({ id: randomUUID(), kind: 'inquiry-delete', targetId: inquiryId, seen: inquiryMadeAt(doc), ...last })
    if (result === 'done' && this.thread?.request.inquiryId === inquiryId) this.closeThread()
    return result
  }

  setLocked(locked: boolean): void {
    if (this.locked === locked) return
    this.locked = locked
    if (locked) {
      this.scheduled.clear(); this.forgetKept()
      if (this.list) { this.list.stop?.(); this.list.stop = null }
      if (this.thread) {
        const thread = this.thread
        // Self-review 16 F1 (F7): the room's own watch goes with its messages' — kept, it answered a room started again after
        // the unlock on the history the lock closed. The start after the unlock listens to it again.
        thread.stop?.(); thread.stop = null; thread.roomStop?.(); thread.roomStop = null; thread.banStop?.(); thread.banStop = undefined
        clearTimeout(thread.expiryTimer); thread.expiryTimer = undefined
        this.lockEntry(thread)
      }
      return
    }
    if (this.list) this.startList(this.list)
    if (this.thread) { this.thread.value = { ...this.thread.value, status: 'loading' }; void this.startThread(this.thread) }
  }
  close(): void {
    if (this.closed) return
    this.closed = true
    clearTimeout(this.thread?.expiryTimer); this.thread?.expired?.close(); this.thread?.reopen?.()
    this.list?.stop?.(); this.thread?.stop?.(); this.thread?.roomStop?.(); this.thread?.banStop?.(); this.list = null; this.thread = null
    this.attachments.clear(); this.scheduled.clear(); this.forgetKept()
    this.reader?.close(); this.reader = null
  }
  // #479: the account left the window — what it kept goes, as its chats' kept histories do (AccountSession.leaveWindow).
  forgetKept(): void { this.ahead.clear(); this.aheadFor.clear(); this.keptRooms.clear() }
  // #989: what comes to a room while it is closed is read as the list tells of it, onto what is kept of it (rooms-ahead.ts) — of
  // the account in the window only; no room is read by it. `aheadReader`: the one whose history stream is already open.
  inWindow: () => boolean = () => true
  aheadReader: () => FirestoreReader | null = () => null
  private readonly aheadFor = new Map<string, string>()
  private readonly ahead = new AheadQueue({ wants: inquiryId => this.wantsAhead(inquiryId) !== null, read: (inquiryId, signal) => this.readRoomAhead(inquiryId, signal) })
  // The rooms as the list has them now, newest first.
  roomsListed(rooms: readonly FirestoreDocument[]): void {
    for (const room of rooms.slice(0, 10)) this.ahead.ask(room.name.slice(room.name.lastIndexOf('/') + 1))
  }
  // The room's newest line, when what is kept of the room does not end with it.
  private wantsAhead(inquiryId: string): string | null {
    const room = this.closed || this.locked || !this.inWindow() || this.thread?.request.inquiryId === inquiryId ? null : this.listedRoom(inquiryId)
    if (!room?.fields.lastMessageAt?.timestampValue) return null
    const lastId = stringField(room.fields, 'lastMessageId', 160), at = timestamp(room.fields.lastMessageAt.timestampValue, lastId), line = `${at.seconds}.${at.nanoseconds}.${lastId}`
    const kept = this.keptRooms.get(inquiryId), newest = kept?.documents[0] ? inquiryRowPosition(kept.documents[0]) : null
    if (newest && (lastId ? newest.id === lastId : comparePosition({ ...at, id: newest.id }, newest) === 0)) { this.aheadFor.delete(inquiryId); return null }
    if (this.aheadFor.get(inquiryId) === line) return null
    const unread = numberField(room.fields, stringField(room.fields, 'channelOwnerId', 160) === this.uid ? 'unreadForOwner' : 'unreadForSubscriber')
    return kept || unread > 0 ? line : null
  }
  private async readRoomAhead(inquiryId: string, signal: AbortSignal): Promise<void> {
    const line = this.wantsAhead(inquiryId)
    if (!line) return
    this.allowed()
    const parent = `${documents}/channelInquiries/${inquiryId}`, kept = this.keptRooms.get(inquiryId) ?? null
    const page = await latestPage(this.aheadReader() ?? this.source, { parent, structuredQuery: pageQuery(parent, null, 'older', null, inquiryLiveLimit) }, inquiryLiveLimit, kept, inquiryRowPosition, signal)
    if (signal.aborted) return
    this.aheadFor.set(inquiryId, line)
    const room = this.listedRoom(inquiryId)
    if (!page || !room) return
    if (!page.documents.length) { this.keptRooms.delete(inquiryId); return }
    this.keepRoom(inquiryId, { documents: page.documents, token: page.token, room })
    recordHistoryStep('inquiry-ahead', kept ? 'kept' : 'first')
  }
  private keepRoom(inquiryId: string, kept: KeptInquiry): void {
    this.keptRooms.delete(inquiryId); this.keptRooms.set(inquiryId, kept)
    while (this.keptRooms.size > keptHistoryLimit) this.keptRooms.delete(this.keptRooms.keys().next().value!)
  }
  private takeKept(inquiryId: string): KeptInquiry | null {
    const kept = this.keptRooms.get(inquiryId) ?? null
    this.keptRooms.delete(inquiryId)
    return kept
  }
}
