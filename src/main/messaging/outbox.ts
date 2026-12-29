// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { createHash, randomUUID } from 'node:crypto'
import { voiceSendRequest, type VoiceSendRequest } from '../../shared/voice-send'
import type { MediaSendWire } from '../../shared/model'
import type { LocalMedia } from '../../shared/delivery'
import { mediaOfFields, type SendingMedia } from './sending-media'
import type { VideoFacts } from '../../shared/uploads'
import type { StoryReplyDetachCommand } from '../storage/story-reply-detach-table'
import type { StoryReplyDetachReceipt } from '../../shared/story-reply-detach'
import type { StoryReplySendCommand } from '../storage/story-reply-send-table'
import { storyReplyWire } from './story-reply-wire'
import type { PendingStoryReplyDraft } from '../../shared/story-reply-draft'
import type { StoryReplySendReceipt } from '../../shared/story-reply-send'
import type { StoryReplyDraftCommand } from '../storage/story-reply-draft-table'
import type { StoryPublicationCommand } from '../storage/story-publication-table'
import type { StoryComposerPhotoCommand } from '../storage/story-composer-photos'
import type { StoryComposerDraftCommand } from '../storage/story-composer-drafts'
import type { StoryHiddenChangeCommand } from '../storage/story-hidden-change-table'
import type { StoryPrivacyMoveCommand } from '../storage/story-privacy-move-table'
import type { StoryRemovalCommand } from '../storage/story-removal-table'
import type { StoryCaptionSaveCommand } from '../storage/story-caption-save-table'
import type { StoryCaptionDraftCommand } from '../storage/story-caption-drafts'
import type { NoteTextSaveCommand } from '../storage/space-note-text-save-table'
import type { NoteEditDraftCommand } from '../storage/space-note-edit-drafts'
import type { NoteCreationCommand } from '../storage/space-note-creation-table'
import type { NoteDraftCommand } from '../storage/space-note-drafts'
import type { ChannelCreationCommand } from '../storage/channel-creation-table'
import type { CommentCreationCommand } from '../storage/channel-comment-creation-table'
import type { PostCreationCommand } from '../storage/channel-post-creation-table'
import type { PostDraftCommand } from '../storage/channel-post-drafts'
import type { CommentDraftCommand } from '../storage/channel-comment-drafts'
import type { DiscussionJoinCommand } from '../storage/channel-discussion-join-table'
import type { PendingDiscussionJoin } from '../../shared/channel-discussion-join'
import type { DiscussionLeaveWorkDismiss } from '../../shared/channel-discussion-leave-work'
import type { DiscussionLeaveWorkCommand } from '../storage/discussion-leave-work'
import type { ChannelJoinDecisionCommand } from '../storage/channel-join-decision-table'
import type { ChannelAccessCommand } from '../storage/channel-access-table'
import type { ChannelPhotoUploadCommand } from '../storage/channel-photo-upload-table'
import type { DialogSummary, MessagePoll, MessagePosition, PollSendWire, SendAcknowledgement, SendWire, TextSendWire } from '../../shared/model'
import { pollDraftWire, pollOfWire, pollRoomAllowed, type PollDraft } from '../../shared/poll-draft'
import type { AttachmentPickMode, AttachmentDropMode } from '../../shared/uploads'
import { AttachmentStaging, type VideoEdit } from '../media/attachment-staging'
import { placeOf, seoulBucket, uploadBucket } from '../media/storage-place'
import { prepareChatMedia, uploadAttachment, UploadFailure, type ChatMediaAddress, type RoomCheck } from '../network/media-upload-api'
import type { ReadAcknowledgement } from '../../shared/read-receipts'
import type { ReadReceiptCommand } from '../storage/read-receipt-protocol'
import type { MessageActionCommand } from '../storage/message-action-protocol'
import type { NotificationCommand } from '../storage/notification-protocol'
import type { LocalOutgoing, OutgoingSnapshot, PendingDirect } from '../../shared/delivery'
import type { ReplyBinding } from '../../shared/reply-draft'
import type { ForwardRequest } from '../../shared/forward'
import type { PreparedForwardMedia } from '../storage/forward-media-protocol'
import type { TextForwardBatchRequest } from '../../shared/forward-text-batch'
import type { PostCard } from '../../shared/post-card'
import type { ChannelCopies, ChannelPostSends, ChannelText, ShareTextRequest } from '../storage/forward-table'
import type { ForwardBatchRequest } from '../../shared/forward-batch'
import type { ForwardComment } from '../storage/forward-comment'
import { clearForwardBatch, type PreparedForwardItem } from '../storage/forward-batch-protocol'
import type { ReplyDraftCommand, StoredDraft } from '../storage/reply-draft-table'
import type { MessageBookmarkCommand } from '../storage/message-bookmark-table'
import { heldMessage, readHeld } from '../accounts/held-messages'
import type { EventReminderCommand } from '../storage/event-reminder-table'
import type { ContactDetailsCommand } from '../storage/contact-details-table'
import type { ContactPhotoCommand } from '../storage/contact-photo-table'
import type { GroupPhotoUploadCommand } from '../storage/group-photo-upload-table'
import type { ChatBackgroundCommand } from '../storage/chat-background-table'
import type { ProfileUploadCommand } from '../storage/profile-photo-upload-table'
import { deliveryFailed, maxQueuedMessages } from '../../shared/delivery'
import { outgoingText } from '../../shared/validation'
import { eventOfWire, eventWire, type EventFields, type EventWire } from '../../shared/event-date'
import { noteOfWire, noteWire, type NoteFields, type NoteWire } from '../../shared/note-message'
import { DeliveryCommandFailure, DeliveryRepository, LocalDataKeyUnavailable } from '../storage/delivery-client'
import { recordDeliveryStep } from '../platform/delivery-diagnostics'
import type { DeliveryCommand, DroppedMessages, StoredIntent } from '../storage/delivery-protocol'
import type { QueuedSend } from '../storage/upload-protocol'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { documents, ReadFailure, stringField, type FirestoreDocument, boolField } from '../network/firestore-values'
import { FloodWaited, MessageMutationFailure, NotEmitted, ServerRejection } from '../network/contracts'
import { forwardJobRoom, forwardSourceGone, type ForwardJobOrigins } from '../storage/forward-job-protocol'
import type { ForwardWireSource } from '../../shared/model'
import { outgoingCategory } from '../../shared/forum'
import { stickerContentType, stickerSidePx, type StickerKind } from '../../shared/stickers'
import { afterNotAccepted, definiteRejections, deliveryReason, sendRefusalFinal, retryableRejections, revokedRejection, stickerReferenceRefusals, suspendedNotice, suspendedRejection, textDigest, textDigestMatches } from './text-identity'
import type { SendSuspension } from './send-suspension'
import { draftPreviewChars } from '../../shared/chat-list-preview'
import { directChatId } from './direct-chat-id'
import { directPairPath, directRoomConflict, isPairDialog, pairCorrection, pairLookup, pairReadFailed, pairRoom, settledMoves, type PairLookup } from './direct-chat-pair'
import type { DirectMove } from '../storage/pending-direct-table'
import { secureStoreReopenHint } from '../../shared/secure-store-hint'
import { inquiryQueueChatId } from '../../shared/channel-inquiries'
import { tr } from '../../shared/i18n'
import { rejectionCode, rejectionUntil, sanctionOf, storedRejection } from '../../shared/sanctions'
import { mediaCacheFor } from '../accounts/media-cache'
import { cacheTypeOf } from '../../shared/cache-types'

// The delivery worker words a waiting attachment in Korean («사진 3장», «음성 메시지.m4a», «스티커.png»); the chat shows it in
// the app's language.
// B269: the media a queued row will be once the server has it, for its bubble to be drawn as that from the start.
export function localMediaOf(row: Pick<StoredIntent, 'parts' | 'wire'>): LocalMedia | undefined {
  return mediaOfFields(row.wire as unknown as Record<string, unknown>, (row.parts ?? []).map(part => ({ index: part.index, name: part.upload.name, size: part.upload.size })))
}
// #993: a shared post's card on a message still going is this device's own drawing; the server writes its own, and is not sent this one.
export const sentWire = (wire: SendWire): SendWire => { if (wire.type !== 'text' || !wire.postCard) return wire; const { postCard: _card, ...sent } = wire; return sent }
const cardOf = (row: Pick<StoredIntent, 'wire'>): { postCard?: PostCard } => row.wire.type === 'text' && row.wire.postCard ? { postCard: row.wire.postCard } : {}
const pollOf = (row: Pick<StoredIntent, 'wire'>): { poll?: MessagePoll } => row.wire.type === 'poll' ? { poll: pollOfWire(row.wire) } : {}
export function pendingText(row: Pick<StoredIntent, 'parts' | 'upload' | 'wire' | 'text'>): string {
  if (row.parts && row.parts.length > 1) return tr('사진 {0}장', [row.parts.length])
  // B264: a sticker is «스티커», never its upload's file name («스티커.png») — by its bytes or by reference.
  if (row.wire.type === 'sticker') return tr('스티커')
  if (row.wire.type === 'poll') return row.wire.pollQuestion
  // B585 (A): a shared copy goes with no upload — named by its kind while it waits, not by its (empty or gs://) text.
  const wire = row.wire as unknown as { type: string; mediaUrl?: unknown; mediaKeys?: unknown; fileName?: unknown; isCircleVideo?: unknown }
  if (!row.upload && typeof wire.mediaUrl === 'string' && wire.mediaUrl.startsWith('gs://')) {
    if (wire.type === 'image') return Array.isArray(wire.mediaKeys) && wire.mediaKeys.length > 1 ? tr('사진 {0}장', [wire.mediaKeys.length]) : tr('사진')
    if (wire.type === 'video') return wire.isCircleVideo === true ? tr('영상 메시지') : tr('동영상')
    if (wire.type === 'voice') return tr('음성 메시지')
    if (wire.type === 'file') return typeof wire.fileName === 'string' && wire.fileName ? wire.fileName : tr('파일')
  }
  const named = row.upload ? /^(음성 메시지)\.(\w+)$/u.exec(row.upload.name) : null
  return named ? `${tr(named[1]!)}.${named[2]}` : row.text
}

export interface AccountAuthorization extends ReadCredentials {
  storageScope: string
  // #715: this account's store under an earlier sign-in of it is still its own (storage/store-owner.ts).
  earlierScopes?: readonly string[]
  // inOrder: the server keeps the order of a room's messages sent without waiting for each other (send-fallback.ts).
  sender: { readonly ready: boolean; readonly inOrder?: boolean; send(wire: SendWire, signal: AbortSignal): Promise<SendAcknowledgement>
    markRead(chatId: string, target: MessagePosition, signal: AbortSignal): Promise<ReadAcknowledgement>
    // The socket's setReaction, while the server offers it (docs/reaction-socket-contract-2026-09-22.md).
    readonly reactions?: boolean; react?(payload: Record<string, unknown>, signal: AbortSignal): Promise<unknown>
    // #414: the socket's editMessage, the same way (network/message-edit-api.ts).
    readonly edits?: boolean; edit?(payload: Record<string, unknown>, signal: AbortSignal): Promise<unknown>
    // #179: a played voice or round video message, told once (content-read.ts).
    markContentRead?(chatId: string, messageId: string, signal: AbortSignal): Promise<import('./content-read').ContentReadAnswer> }
}
// gone (#1182): whether a refusal says that the message is not there (firestore-values.ts beforeMyLine): in a room whose boundary the server holds, one that
// never arrived is refused and not absent.
// heldKnown (#906): whether what the server keeps for this account alone is known now (held-messages.ts known).
interface ReadContext { ready: boolean; dialogs: Map<string, DialogSummary>; reader: FirestoreReader | null; heldKnown?: boolean; gone?(chatId: string, error: unknown): boolean }
// B303: how long a sent message stands in for its own document in the open room.
export const sentKeptMs = 60000
// B88 §28: how long opening a person's chat waits for their pair document before the device's list answers.
const directPairReadMs = 5000

// A message on its way goes again by itself: one that never left, one whose answer is not known yet, an upload the
// connection cut off. Only a definite refusal waits for the person.
export function resumableIntent(row: StoredIntent): boolean {
  return row.state === 'uploading' || row.state === 'queued' || row.state === 'uncertain' || waitingUpload(row)
}
// An upload the connection cut off resumes by itself: it is shown waiting, with the clock, and offers no «다시 전송».
// So does one the server was too busy for (upload-busy; #274, review 12-20 14:1x — a FLOOD_WAIT's own time first, uploadRetryAfter).
const uploadWaits = new Set(['upload-network', 'upload-busy'])
export const waitingUpload = (row: Pick<StoredIntent, 'state' | 'reason'>): boolean => row.state === 'upload-failed' && uploadWaits.has(row.reason)
// #835: an attachment the server refused by a name a text is not sent again for (a deleted account, a closed room) offers no «다시 보내기» either.
const refusedForGood = (reason: string): boolean => definiteRejections.has(rejectionCode(reason)) && !retryableRejections.has(rejectionCode(reason))
export const shownState = (row: Pick<StoredIntent, 'state' | 'reason'>): StoredIntent['state'] => waitingUpload(row) ? 'uploading' : row.state
// iOS MorseChatListRowDisplay hasFailedOutgoing / hasSendingOutgoing: a room's row marks a message of mine that did not
// go, and a clock while the newest of mine is still on its way — each as its bubble shows it (B280: an upload the
// connection cut off is the clock in both, not the clock in the chat and the failed mark in the list).
export function chatSendsOf(rows: readonly Pick<StoredIntent, 'chatId' | 'state' | 'reason' | 'createdAt'>[]): Map<string, { failed: boolean; newest: number }> {
  const result = new Map<string, { failed: boolean; newest: number }>()
  for (const row of rows) {
    const entry = result.get(row.chatId) ?? { failed: false, newest: 0 }
    if (deliveryFailed(shownState(row))) entry.failed = true
    else entry.newest = Math.max(entry.newest, row.createdAt)
    result.set(row.chatId, entry)
  }
  return result
}
// What the queue sends next: the first message that may go now. A room's messages go in the order they were written
// (Telegram R-54, tdesktop data_histories.cpp sendPreparedMessage .afterRequest(history->sendRequestId)): one waits
// while an earlier one of its room is still on its way — not sent yet, or its answer not known — and goes once that
// one is through or has definitely failed, as a failed message in Telegram stands alone. Other rooms do not wait.
// Until 0.241.0 a later message overtook an earlier one waiting out a retry (B40).
// B185 A2 (user «텔레그램처럼 글 먼저», 10-07): a message waits for an earlier one of its room that is being sent — not
// sent yet, or its answer unknown — as tdesktop's send requests wait for each other (data_histories.cpp:1155-1171
// .afterRequest). A file still going up is not being sent yet: tdesktop's text goes into that order at once and the
// file only once it is up (apiwrap.cpp sendUploadedPhoto → sendMedia), so a later text does not wait for it. Files keep
// their own order among themselves (Uploader::maybeFinishFront, storage/file_upload.cpp:1094-1106).
const goingUp = (row: Pick<StoredIntent, 'state' | 'reason'>): boolean => row.state === 'uploading' || waitingUpload(row)
// Only a message with bytes of its own to put up waits behind a file going up. One with nothing to upload — a text, a
// shared channel post, a location, a poll — goes into the send order at once, as tdesktop sends media already on the
// server without the uploader (Api::SendExistingMedia → histories.sendPreparedMessage, api_sending.cpp:182-322;
// SendExistingDocument :701-716); a poll (Polls::create → histories.sendPreparedMessage, api_polls.cpp:220-285) and a
// location (SendLocation → SendSimpleMedia, api_sending.cpp:950 → :71-153) go the same way. Each app follows its own
// Telegram app here (TI waits for those, TA does not); Desktop follows tdesktop. A sticker is put up again by Desktop
// as chat media, so it has bytes and waits.
const carriesFile = (row: Pick<StoredIntent, 'parts'>): boolean => Boolean(row.parts?.length)
// #465 (the user 12-21, «texts first» in the three apps — iOS 693acf725): a forward whose photo is put up again here keeps
// its own order, [photo, text], and that alone: its text waits for the photo until the photo has failed or had no line for
// a minute (UploadStalls). What is written meanwhile goes past the whole forward, as it goes past a photo of its own.
const sameForward = (a: StoredIntent, b: StoredIntent): boolean => Boolean(a.forwardOperationId) && a.forwardOperationId === b.forwardOperationId
// #489: a later file whose next step is to go up is not held by an earlier one going up — up to three go up side by side,
// as tdesktop's Uploader does (storage/file_upload.cpp) — but once up it is sent only after the ones before it.
const upNext = (row: StoredIntent): boolean => row.state === 'uploading' || waitingUpload(row)
export function holdsBack(earlier: StoredIntent, row: StoredIntent, stalled: (id: string) => boolean = () => false): boolean {
  if (!resumableIntent(earlier)) return false
  return goingUp(earlier) ? (carriesFile(row) && !upNext(row)) || (sameForward(earlier, row) && !stalled(earlier.id)) : true
}
// This copy waits for a photo of its own forward that is not up yet.
export function heldByItsForward(row: StoredIntent, rows: readonly StoredIntent[], stalled: (id: string) => boolean = () => false): boolean {
  return !carriesFile(row) && rows.some(earlier => earlier.chatId === row.chatId && earlier.sequence < row.sequence && sameForward(earlier, row) && goingUp(earlier) && !stalled(earlier.id))
}
// How long a photo not up yet has had no line: from when it came to wait, and anew from each byte that had not gone before — of any
// upload (#489: up to three go up at once; while any of them moves the line is there): a photo behind one that moves waits
// its turn, behind ones that do not it has no line either. Once a minute has gone by the texts stay let past it.
export const uploadStallMs = 60000
// #355: a forward's comment beside its request, never in it — the request is what a press again is known by. Its messages' ids are made
// here: the store writes them with the forward or not at all (storage/forward-comment.ts).
const forwardCommentOf = (asked: { comment?: string; silent?: true; targets: readonly { chatId: string }[] }): { comment?: ForwardComment } =>
  asked.comment === undefined ? {} : { comment: { id: randomUUID(), text: asked.comment, isSilent: asked.silent === true, messageIds: Object.fromEntries(asked.targets.map(target => [target.chatId, randomUUID()])) } }

export class UploadStalls {
  private readonly since = new Map<string, number>()
  private readonly gone = new Map<string, number>()
  private readonly passed = new Set<string>()
  waiting(ids: ReadonlySet<string>, now: number): void {
    for (const id of [...this.since.keys()]) if (!ids.has(id)) { this.since.delete(id); this.gone.delete(id); this.passed.delete(id) }
    for (const id of ids) if ((this.since.get(id) ?? Infinity) > now) this.since.set(id, now)
  }
  moved(id: string, loaded: number, now: number): void { if (loaded > (this.gone.get(id) ?? 0)) { this.gone.set(id, loaded); for (const other of this.since.keys()) this.since.set(other, now) } }
  stalled(id: string, now: number): boolean {
    if (!this.passed.has(id) && now - (this.since.get(id) ?? now) >= uploadStallMs) this.passed.add(id)
    return this.passed.has(id)
  }
  // When that minute is over, for the queue to look again; null when it is not being counted.
  at(id: string): number | null { const since = this.since.get(id); return since === undefined || this.passed.has(id) ? null : since + uploadStallMs }
}
// B185 A1: an upload runs beside the queue, not in it (tdesktop's Uploader works apart from the send requests,
// storage/file_upload.cpp, and a message joins its room's order only when its file is up — apiwrap.cpp sendUploadedPhoto).
// While uploads go up the queue passes over them, so the other rooms' messages go on, and its own room's texts too (A2).
// #489: up to three messages' files go up at once (tdesktop: several files, kMaxSessionsCount sessions); each message's
// own files, and each file's pieces, one after another. Once up, a file is sent in its room's order (holdsBack).
export const maxUploadsAtOnce = 3
export function sendableBesideUpload(row: Pick<StoredIntent, 'id' | 'state'>, uploading: ReadonlySet<string>): boolean {
  return !uploading.has(row.id) && !(row.state === 'uploading' && uploading.size >= maxUploadsAtOnce)
}
export type UploadProgress = NonNullable<LocalOutgoing['progress']>
// Release security pass 12-01 (review 20:3x C ⓔ): where a forward's original lives, and whether what is read of it says it is
// gone — deleted (for everyone: no document; a tombstone: isDeleted · deletedAt · «__deleted__:»), or no longer this
// account's to read (permission). A read that fails otherwise says nothing (the next part tries again).
export function forwardOriginPath(origin: ForwardWireSource): string {
  return origin.kind === 'channel' ? `${documents}/channels/${origin.roomId}/posts/${origin.messageId}`
    : origin.kind === 'inquiry' ? `${documents}/channelInquiries/${origin.roomId}/messages/${origin.messageId}`
    : `${documents}/chats/${origin.roomId}/messages/${origin.messageId}`
}
// `held` (#906, #626): one that is not among its room's messages may be kept for this account alone; an inquiry room by its client id.
export async function forwardOriginsGone(origins: ForwardWireSource[], read: (path: string) => Promise<FirestoreDocument | null>,
  held: (roomId: string, messageId: string) => Promise<FirestoreDocument | null> = async () => null): Promise<boolean> {
  for (const origin of origins) {
    let doc: FirestoreDocument | null
    try { doc = await read(forwardOriginPath(origin)); if (!doc && origin.kind !== 'channel') doc = await held(origin.kind === 'inquiry' ? inquiryQueueChatId(origin.roomId) : origin.roomId, origin.messageId) }
    catch (error) { if (error instanceof ReadFailure && error.code === 'permission') return true; continue }
    if (!doc || boolField(doc.fields, 'isDeleted') || doc.fields.deletedAt !== undefined || stringField(doc.fields, 'text', 100000).startsWith('__deleted__:')) return true
  }
  return false
}
// When a message's next try comes: after the time the server said to wait (review 12-04 16:3x ④, a FLOOD_WAIT from the
// upload's prepare — not counted as a failed try, as a send told to wait, FloodWaited below; tdesktop sendAt), otherwise
// 2 s doubling to 60 s.
export function uploadRetryAfter(error: unknown, now: number, previous?: { at: number; attempts: number }): { at: number; attempts: number } {
  const waitMs = error instanceof UploadFailure ? error.waitMs : 0
  if (waitMs > 0) return { at: now + waitMs, attempts: previous?.attempts ?? 0 }
  const attempts = Math.min(6, (previous?.attempts ?? 0) + 1)
  return { at: now + failedWait(attempts), attempts }
}
const failedWait = (attempts: number): number => Math.min(60000, 2000 * 2 ** (attempts - 1))
// Review 11-23 10:3x (plan-send-priority 3): of the rows due, one that is not a forward's copy goes first, so a message
// written while a large forward waits out FLOOD_WAIT takes the next slot; among the rest, the order written. A room's
// own order (holdsBack) is kept, as tdesktop chains a room's sends (afterRequest, data/data_histories.cpp:1173-1193) — but a
// text written meanwhile does not wait for a forward that itself waits, for its photo or for its turn (#465).
// onWay (#427): put on the line already, the server keeping their order — those hold nothing of their room back.
// The server suspends an account for five minutes past ninety messages in a minute (functions enforceSenderMessageRateLimit;
// reports/server/2026-12-20-402-send-limit-table.md), and a forward into many chats gets there (#434). Eighty, the last five of them for what is not a
// forward's copy.
export const sendsAMinute = 80
// A time later than now is from before the clock was set back: it holds nothing (#442 D4).
export const lastMinute = (times: number[], now: number): number[] => times.filter(at => at > now - 60000 && at <= now)
export const copiesAMinute = 75
export function nextIntent(rows: StoredIntent[], now: number, retryAt: (id: string) => number, allowed: (row: StoredIntent) => boolean,
  stalled: (id: string) => boolean = () => false, onWay: ReadonlySet<string> = new Set()): { intent: StoredIntent | null; candidates: StoredIntent[] } {
  const waits = (earlier: StoredIntent): boolean => Boolean(earlier.forwardOperationId) && earlier.state === 'queued' && (retryAt(earlier.id) > now || heldByItsForward(earlier, rows, stalled))
  const candidates = rows.filter(row => allowed(row) && resumableIntent(row) &&
    !rows.some(earlier => earlier.chatId === row.chatId && earlier.sequence < row.sequence && !onWay.has(earlier.id) && holdsBack(earlier, row, stalled) &&
      !(!carriesFile(row) && !sameForward(earlier, row) && waits(earlier))))
  const due = candidates.filter(row => retryAt(row.id) <= now)
  return { intent: due.find(row => !row.forwardOperationId) ?? due[0] ?? null, candidates }
}

// #427 (review 12-20): other rooms' messages do not wait for each other — tdesktop chains only a room's own sends
// (data_histories.cpp:1177-1193, .afterRequest(history->sendRequestId)) and hands the rest over at once. So up to this
// many rooms have one on its way; within a room it is still one at a time (nextIntent, and a room on its way is passed
// over). Four: the socket and the server's bucket are the account's, and a forward to many rooms is not to fill them.
export const roomsAtOnce = 4
// After «not now» (FLOOD_WAIT) the bucket gives one place at a time, so asking four would be told to wait three times for
// each taken: one goes at a time until two in a row are taken.
export function roomsAllowed(takenSinceWait: number): number { return takenSinceWait >= 2 ? roomsAtOnce : 1 }
// In one room (contracts/401-send-after.md): five, and ten of the account, while the server keeps their order. It takes a room's one after another, so
// more would only fill its bucket (fifteen).
export const inRoomAtOnce = 5
export const inOrderAtOnce = 10

// B54 (Telegram HistoryItem::destroy → ApiWrap::cancelLocalItem, history.cpp:694-696; Android SendMessagesHelper
// cancelSendingMessage): «전송 취소» always takes the device's row away, whatever the connection or the queue is
// doing — offline, waiting behind another message, or while its answer is awaited. An upload of this message stops.
// #551 (the user 12-22 «권장대로해라», review 21:3x; TI ChatMessageInteractiveFileNode.swift:378-379, iOS f2af11251): a
// send that has gone out (claimed, 'uncertain') may be on the server, so it is revoked there too — the revokedForAll
// marker, by which the socket server refuses a late send (acceptMessage MESSAGE_REVOKED), and the message deleted if the
// server already holds it. One that never went out leaves this device only.
// Review ④: a revoke ends after three refusals — of its write, or of its read (the room the server never made, no right to
// read it, an answer that is not a document); a lost connection or a timeout never ends it.
export function revokeGivesUp(error: unknown, attempts: number): boolean {
  const refused = (error instanceof MessageMutationFailure && error.definitive) || (error instanceof ReadFailure && (error.code === 'permission' || error.code === 'data'))
  return refused && attempts >= 3
}
export function cancelPlan(state: { uploading: boolean; state: StoredIntent['state'] }): { removeRow: true; abortUpload: boolean; revoke: boolean } {
  return { removeRow: true, abortUpload: state.uploading, revoke: state.state === 'uncertain' }
}
// What revoking a cancelled send reads and writes (FirestoreReader's own methods).
export interface CancelledSendReader {
  getDocument(path: string, signal: AbortSignal): Promise<FirestoreDocument | null>
  revokeSend(chatId: string, messageId: string, uid: string, message: FirestoreDocument | null, signal: AbortSignal): Promise<void>
  deleteMessages(chatId: string, docs: FirestoreDocument[], uid: string, tombstone: boolean, signal: AbortSignal): Promise<void>
  query: FirestoreReader['query']
  deleteHeld(chatId: string, messageId: string, signal: AbortSignal): Promise<void>
}
// #551: the marker (with the delete when the server already holds the message), or, when an earlier try left the marker,
// the delete alone; then the message is read once more, for a send the server took just before the marker went in (its
// transaction read no marker), and deleted under the marker already there. A document under the id that is not this
// account's is never touched. Any failure throws, and the outbox tries again later from the reads. #906: one the server kept for this account alone is
// taken away there, and no marker is left in the room for it.
export async function revokeCancelledSend(reader: CancelledSendReader, chatId: string, messageId: string, uid: string, signal: AbortSignal): Promise<void> {
  const room = `${documents}/chats/${chatId}`
  const own = (doc: FirestoreDocument | null): FirestoreDocument | null => doc && stringField(doc.fields, 'senderId', 160) === uid ? doc : null
  const marker = await reader.getDocument(`${room}/revokedForAll/${messageId}`, signal)
  const message = own(await reader.getDocument(`${room}/messages/${messageId}`, signal))
  if (!message) { if (await readHeld(reader, uid, chatId, messageId, signal)) { await reader.deleteHeld(chatId, messageId, signal); return } }
  if (!marker) await reader.revokeSend(chatId, messageId, uid, message, signal)
  else if (message) await reader.deleteMessages(chatId, [message], uid, false, signal)
  const late = own(await reader.getDocument(`${room}/messages/${messageId}`, signal))
  if (late) { await reader.deleteMessages(chatId, [late], uid, false, signal); return }
  if (await readHeld(reader, uid, chatId, messageId, signal)) await reader.deleteHeld(chatId, messageId, signal)
}
// B90 (Telegram adds a local message once at the bottom — History::addNewLocalMessage → addNewItem, history.cpp:884-930 —
// and a server answer changes its id in place, HistoryItem::setRealId, history_item.cpp:3165-3195; a refusal only marks
// it, sendFailed, :4384-4393): this chat's messages still on their way and those the server has just taken, in the
// order they were written. Before, the waiting rows came first and the taken ones after them, so each answer moved a
// bubble below the ones written after it and back.
export function outgoingOrder(chatId: string, rows: readonly StoredIntent[], sent: readonly StoredIntent[]): { row: StoredIntent; sent: boolean }[] {
  const waiting = rows.filter(row => row.chatId === chatId)
  const taken = sent.filter(row => row.chatId === chatId && !rows.some(other => other.id === row.id))
  return [...waiting.map(row => ({ row, sent: false })), ...taken.map(row => ({ row, sent: true }))].sort((a, b) => a.row.sequence - b.row.sequence)
}
// B303 (tdesktop Api::Updates updateMessageID, api/api_updates.cpp:1704-1711: when the answer comes and the server's
// message is already there, the local item is destroyed — one message is one item, whichever arrives first): a sent
// message is kept as a «sent» item only while the open history does not show it yet. A sticker sent by reference is
// often shown by the history before the server's answer comes back; kept then, the item stayed hidden behind the
// history's copy for a minute and came back the moment that copy was deleted or hidden.
// B303b: what the open chat's history has shown since it opened, a new snapshot adding to it — a message the history
// showed and then lost (deleted or hidden a few seconds after it was sent) still counts as shown when the late answer
// comes. Another chat starts afresh.
export function shownSince(last: { chatId: string; ids: Set<string> } | null, chatId: string, ids: Iterable<string>): { chatId: string; ids: Set<string> } {
  const next = last?.chatId === chatId ? last : { chatId, ids: new Set<string>() }
  for (const id of ids) next.ids.add(id)
  return next
}
export function keepsSent(shown: { chatId: string; ids: ReadonlySet<string> } | null, row: Pick<StoredIntent, 'chatId' | 'id'>): boolean {
  return !(shown?.chatId === row.chatId && shown.ids.has(row.id))
}
export class OutboxPump {
  private repository: DeliveryRepository | null = null
  private readonly opening: Promise<void>
  private storyCaptionDraftsKnown = new Set<string>()
  private noteEditDraftsKnown = new Set<string>()
  private storyComposerDraftsKnown = new Set<string>()
  private noteDraftsKnown = new Set<string>()
  private postDraftsKnown = new Set<string>()
  private commentDraftsKnown = new Set<string>()
  private joinChat: string | null = null
  private initialized = false
  private closed = false
  private storageFailed = false
  private storageReason: 'key' | 'storage' = 'storage'
  private generation = new AbortController()
  private task: Promise<void> | null = null
  private rerun = false
  private wake?: ReturnType<typeof setTimeout>
  private retryAt = new Map<string, { at: number; attempts: number }>()
  // The waits of those that the server gave (FLOOD_WAIT, a suspension): the connection coming back does not end them (retryNow).
  private readonly told = new Map<string, number>()
  // #551: cancelled sends being revoked on the server, each tried again after a growing wait.
  private revokeAt = new Map<string, { at: number; attempts: number }>()
  private revokeTask: Promise<void> | null = null
  private revokeAgain = false
  private revokeWake: ReturnType<typeof setTimeout> | undefined
  private readonly stalls = new UploadStalls()
  // Review 11-22 22:5x: the account's send suspension (session.ts), and the time until which the whole queue waits
  // after a SUSPENDED answer — every room, as Android's queue breaks off and resumes (MessagingController.kt:5738-5745,
  // :5629-5635 @52a09b15). It is the server's, so a lost connection (pause) does not end it.
  suspension: SendSuspension | null = null
  private holdUntil = 0
  // Review 11-23 10:3x: the account's next send slot after a FLOOD_WAIT (one bucket per account, talky); no message is
  // sent before it, the one told to wait included (retryAt). The server's, so a lost connection does not end it.
  private floodUntil = 0
  // When each send of the last minute began.
  private sentAt: number[] = []
  // Those of before a restart are read once, from the device (#442 D3).
  private sentRead = false
  // Telegram never takes a sent message off the screen: the local item stays and only takes its server id
  // (Api::Updates updateMessageID → HistoryItem::setRealId). Morse's message is written under the id it was sent
  // with, and the history may learn of it after the server's answer or before it. Until the history shows it the sent
  // item is kept here, so the bubble does not leave and come back; the history showing the id, or a minute, ends it,
  // and one the history already showed is not kept at all (B303, keepsSent).
  private sent = new Map<string, { row: StoredIntent; timer: ReturnType<typeof setTimeout> }>()
  // Every id the open chat's history has shown since it opened (B303b: a snapshot without a message deleted meanwhile
  // must not make it unseen); forgotten when the chat closes.
  private shownLast: { chatId: string; ids: Set<string> } | null = null
  // The messages on their way (or looked up), each with its room: one of a room at most (#427).
  private readonly busy = new Map<string, string>()
  private takenSinceWait = 2
  // Those of them being sent (not looked up).
  private readonly onWay = new Set<string>()
  // Wakes the drain while it waits for an answer: a message written in another room does not wait for it.
  private nudge: (() => void) | null = null
  // Rows cancelled while their send was on its way: an answer that comes back afterwards does not show them again as
  // «sent»; the server's copy, if it kept one, comes as the server's message.
  private readonly cancelled = new Set<string>()
  private views = new Set<string>()
  private known = new Set<string>()
  private revision = 0
  private pending = new Map<string, PendingDirect>()
  // Rooms this session folded into the pair's dialog: a window still showing one is sent to the dialog.
  private superseded = new Map<string, { peerUid: string; dialogId: string }>()
  private pendingRevision = 0
  private readonly staging = new AttachmentStaging()
  // #489: the uploads going up now, each with its own stop, room and progress.
  private readonly uploads = new Map<string, { abort: AbortController; chatId: string; task: Promise<void> | null; progress?: UploadProgress }>()
  // B185 A1: the upload going up beside the queue, and its message.
  // B416 B: a send's media is on its way up — what is fetched ahead waits (story-preloader.ts).
  get uploading(): boolean { return this.uploads.size > 0 }

  constructor(private readonly uid: string, directory: string, private readonly auth: AccountAuthorization,
    previousClose: Promise<void>, private readonly context: () => ReadContext,
    private readonly changed: (chatId: string, snapshot: OutgoingSnapshot) => void,
    private readonly pendingChanged: () => void,
    private readonly newChatAutoDelete: () => { seconds: number } = () => ({ seconds: 0 }),
    // Review 11-30 21:0x E (#10): how a sent attachment is named — its gs:// address while forward_media_share is on (the
    // versions that read it have spread, B585), else its token link as before.
    private readonly mediaAddress: () => Promise<ChatMediaAddress> = async () => 'token',
    // #716: this account's store was damaged and a new one was started.
    startedAnew: () => void = () => {},
    // #841: a chat that is gone took messages still waiting to go with it (its name as last listed, '' when it never was).
    private readonly droppedWithChat: (title: string, count: number) => void = () => {}) {
    this.opening = (async () => {
      await previousClose
      if (this.closed || auth.signal.aborted) return
      this.repository = new DeliveryRepository(directory, uid, auth.storageScope, undefined, auth.earlierScopes, () => { startedAnew(); if (this.initialized) void this.refreshPending().catch(() => {}) })
      await this.repository.ready()
      const pending = await this.repository.read<PendingDirect[]>({ kind: 'direct-list' })
      this.pending = new Map(pending.map(row => [row.chatId, row]))
      const participation = await this.repository.read<PendingDiscussionJoin | null>({ kind: 'discussion-join-read' })
      this.joinChat = participation?.chatId ?? null
      this.initialized = true
      if (!this.closed) { this.resume(); void this.publish(); this.pendingChanged() }
    })().catch(error => {
      // Until now the reason was dropped here, so a refused keychain and a worker that never started
      // looked the same from the outside: «앱을 다시 열어 주세요» and nothing written down.
      const key = error instanceof LocalDataKeyUnavailable
      recordDeliveryStep('open-failed', key ? 'key' : error instanceof DeliveryCommandFailure ? `ready-${error.code}` : error instanceof Error ? error.name : 'unknown')
      this.blockStorage(key ? 'key' : 'storage')
    })
  }
  // A dialog is its peer (Telegram PeerId): a room whose pair already has a dialog under another id is that
  // dialog. It is reported with supersededBy, so it is not listed and a window showing it moves over.
  pendingDirects(): PendingDirect[] {
    const rows: PendingDirect[] = []
    for (const row of this.pending.values()) {
      if (this.matchesDirect(row)) continue
      // A room that already sent something keeps its row: its messages are stored under its id.
      const dialogId = row.canDiscard ? this.peerDialogId(row.peerUid) : null
      rows.push(dialogId ? { ...row, supersededBy: dialogId } : { ...row })
    }
    for (const [chatId, moved] of this.superseded) if (!this.pending.has(chatId)) rows.push({ chatId, peerUid: moved.peerUid, displayName: '', createdAt: 0, canDiscard: false, supersededBy: moved.dialogId })
    return rows
  }
  private peerDialogId(peerUid: string): string | null {
    for (const dialog of this.context().dialogs.values()) if (this.pairDialog(dialog, peerUid)) return dialog.id
    return null
  }
  private pairDialog(dialog: DialogSummary | undefined, peerUid: string): boolean { return isPairDialog(dialog, this.uid, peerUid) }
  private matchesDirect(row: Pick<PendingDirect, 'chatId' | 'peerUid'>): boolean { return this.pairDialog(this.context().dialogs.get(row.chatId), row.peerUid) }
  private targetExists(chatId: string): boolean {
    const dialog = this.context().dialogs.get(chatId), pending = this.pending.get(chatId)
    if (dialog) return dialog.kind !== 'secret' && dialog.participantUids.includes(this.uid) && (!pending || this.matchesDirect(pending))
    return Boolean(pending)
  }
  private async refreshPending(): Promise<void> {
    const revision = ++this.pendingRevision
    const rows = await this.store<PendingDirect[]>({ kind: 'direct-list' })
    if (this.closed || revision !== this.pendingRevision) return
    // A room's compose state is a function of the dialogs and of these rows (targetExists). A 1:1 keeps its id,
    // so the room that lost its chat document and the room opened again with the same person are one view:
    // without a new frame it kept "대화와 연결을 확인한 뒤 전송할 수 있습니다." from the moment the document went.
    this.pending = new Map(rows.map(row => [row.chatId, row])); this.pendingChanged(); void this.publish()
  }
  // B88 §28 (Telegram opens a private chat by its peer — Telegram-Android ChatActivity :2780 `dialog_id = userId`): the
  // pair's 1:1 is the room its server document names, an old UUID room included (direct-chat-pair.ts pairRoom).
  // null: no room yet, the first message makes it.
  // B97 §32: a 1:1 the list already holds opens at once (Desktop waited ~0.8 s for the document, iOS 816 ms); the
  // document is read afterwards, and a room it names instead moves the window there (pairCorrection) as a pending room
  // that became a dialog does (superseded). Only a person with no 1:1 here waits for the document.
  // isOpen: whether a chat is still the one on screen — a correction moves only the window it was opened for (B104).
  async findDirect(peerUid: string, isOpen?: (chatId: string) => boolean): Promise<string | null> {
    await this.opening
    const held = this.peerDialogId(peerUid)
    if (held) { void this.confirmPair(peerUid, held, isOpen); return held }
    return pairRoom(await this.readPair(peerUid), this.uid, peerUid, this.context().dialogs)
  }
  private async confirmPair(peerUid: string, held: string, isOpen?: (chatId: string) => boolean): Promise<void> {
    const lookup = await this.readPair(peerUid)
    const dialogId = this.closed ? null : pairCorrection(held, lookup, this.uid, peerUid, this.context().dialogs)
    if (!dialogId || (isOpen && !isOpen(held))) return
    this.superseded.set(held, { peerUid, dialogId }); this.pendingChanged(); void this.publish()
  }
  // #176 ③: the room under the pair's id, when this account can read it; null when there is none or it cannot be read (a
  // room this account is not in answers PERMISSION_DENIED as a missing one does — the server's own check stands there).
  private async directRoomDocument(chatId: string): Promise<FirestoreDocument | null> {
    const reader = this.context().reader
    if (!reader) return null
    const signal = AbortSignal.any([this.generation.signal, AbortSignal.timeout(directPairReadMs)])
    try { return await reader.getDocument(`${documents}/chats/${chatId}`, signal) } catch { return null }
  }
  private async readPair(peerUid: string): Promise<PairLookup> {
    const reader = this.context().reader
    if (!reader) return { kind: 'unreadable' }
    // A person's room opens at once: a read that takes longer than this is left to the device.
    const signal = AbortSignal.any([this.generation.signal, AbortSignal.timeout(directPairReadMs)])
    try { return pairLookup(await reader.getDocument(directPairPath(this.uid, peerUid), signal), this.uid, peerUid) }
    catch (error) { return pairReadFailed(error) }
  }
  // B104: a move is for the one opening it was made in. Once another chat is open — the one it moved to, or any other —
  // it is spent: the room it moved from opens as itself again, as a row of the list (left there, its messages were
  // never read and its badge stayed for the whole session).
  settleMoves(openChatId: string): void {
    const kept = settledMoves(this.superseded, openChatId)
    if (kept.size === this.superseded.size) return
    this.superseded = kept; this.pendingChanged(); void this.publish()
  }
  // lookedUp: the caller asked findDirect already and it found no room.
  async openDirect(peer: { uid: string; displayName: string }, lookedUp = false): Promise<string> {
    await this.opening
    if (!this.active(this.generation.signal)) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    const existing = lookedUp ? null : await this.findDirect(peer.uid)
    if (existing) return existing
    if (!this.active(this.generation.signal)) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    // #176 ③ (P1): the room under that id is read first — one there with anyone but the two of us takes no message.
    const directId = directChatId(this.uid, peer.uid)
    if (directRoomConflict(await this.directRoomDocument(directId), this.uid, peer.uid)) throw new Error(tr('이 사람과의 대화를 열 수 없어요. 잠시 뒤 다시 시도해 주세요.'))
    let chatId: string
    try { chatId = await this.store<string>({ kind: 'direct-open', chatId: directId, peerUid: peer.uid, displayName: peer.displayName }) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('작성 중인 새 대화는 100개까지 보관할 수 있습니다.'))
      throw error
    }
    await this.refreshPending(); this.known.add(chatId); return chatId
  }
  async discardDirect(chatId: string): Promise<void> {
    if (!this.pending.has(chatId) || this.context().dialogs.has(chatId)) throw new Error(tr('작성 중인 새 대화를 다시 선택해 주세요.'))
    if (!await this.store<boolean>({ kind: 'direct-discard', chatId })) throw new Error(tr('이미 전송을 시작한 대화는 여기서 삭제할 수 없습니다.'))
    this.known.delete(chatId); await this.refreshPending()
  }
  // B509: the window left a new chat; it goes only if nothing was written in it (direct-discard-empty decides).
  async discardEmptyDirect(chatId: string): Promise<boolean> {
    await this.opening
    if (!this.initialized || !this.pending.has(chatId) || this.context().dialogs.has(chatId)) return false
    if (!await this.store<boolean>({ kind: 'direct-discard-empty', chatId })) return false
    this.known.delete(chatId); this.chatDrafts.delete(chatId); await this.refreshPending(); return true
  }
  // What this device can write into the queue: the storage is open and the room is one this account
  // may write to. The connection is not part of it — Telegram decides whether a person may write from
  // rights alone (HistoryWidget's _canSendMessages comes from Data::CanSendAnyOf(peer, restrictions);
  // neither it nor send() looks at the connection), and a message written while the connection is
  // coming back is queued and goes when it returns. That is what this outbox already does: enqueue
  // writes to the delivery store and the pump, which does check the connection, sends it later.
  private writable(chatId: string): boolean {
    return !this.closed && !this.auth.signal.aborted && !this.storageFailed && this.initialized &&
      this.targetExists(chatId) && this.joinChat !== chatId
  }
  private queueAvailable(chatId: string): boolean {
    return this.writable(chatId) && this.auth.sender.ready && this.context().ready
  }
  private composeAllowed(chatId: string): boolean { return this.context().dialogs.get(chatId)?.composeAccess !== false }
  private eligible(chatId: string): boolean { return this.writable(chatId) && this.composeAllowed(chatId) }
  // B548: a new 1:1 not made yet takes a picture or a file as its first message too — tdesktop asks only what the person
  // may receive, never whether the history is empty (history_widget.cpp:697-704, data_chat_participant_status.cpp:249-253),
  // and the phones make the room before the upload (prepareMorseChatMedia with peerUid, iOS
  // MorsePendingMediaUploadManager.swift:314-336, Android AccountMediaUploads.kt:521-541). A pending direct is never secret.
  private attachable(chatId: string): boolean {
    return (this.context().dialogs.has(chatId) || this.pending.has(chatId)) && this.eligible(chatId)
  }
  // B585 (다) step 2: a chat that is a new 1:1 not made yet has no room for the server to share with.
  pendingDirect(chatId: string): boolean { return this.pending.has(chatId) }
  // B548: a new 1:1 this account opened that the server has not made yet.
  isPendingDirect(chatId: string): boolean { return this.pending.has(chatId) && !this.context().dialogs.has(chatId) }
  // The person a new 1:1 not made yet is with, or null.
  pendingPeer(chatId: string): string | null { return this.isPendingDirect(chatId) ? this.pending.get(chatId)!.peerUid : null }
  // #993: those of these chats that have a room, made now where there is none yet; one the server refuses to make is left out.
  async madeRooms(chatIds: readonly string[], signal: AbortSignal): Promise<string[]> {
    const seconds = this.newChatAutoDelete().seconds, ready = new Set<string>(), waiting = [...chatIds]
    const lane = async (): Promise<void> => {
      for (let chatId = waiting.shift(); chatId !== undefined && !signal.aborted; chatId = waiting.shift()) {
        const peerUid = this.pendingPeer(chatId)
        if (peerUid) try { await prepareChatMedia(this.auth, this.uid, chatId, signal, { peerUid, ...(seconds > 0 ? { autoDeleteSeconds: seconds } : {}) }) } catch { continue }
        ready.add(chatId)
      }
    }
    await Promise.all(Array.from({ length: 4 }, lane))
    return chatIds.filter(chatId => ready.has(chatId))
  }
  // The room the first upload must make (prepareMorseChatMedia), while this chat is still a pending direct.
  private directCreation(chatId: string, wire: SendWire): { peerUid: string; autoDeleteSeconds?: number } | undefined {
    const pending = this.pending.get(chatId)
    if (!pending || this.context().dialogs.has(chatId)) return undefined
    return { peerUid: pending.peerUid, ...(wire.autoDeleteSeconds ? { autoDeleteSeconds: wire.autoDeleteSeconds } : {}) }
  }
  private active(signal: AbortSignal): boolean {
    return !this.closed && !signal.aborted && !this.auth.signal.aborted && this.context().ready && this.auth.sender.ready && !this.storageFailed
  }
  private async store<T = void>(command: DeliveryCommand, validate: () => void = () => {}): Promise<T> {
    await this.opening
    // close() waits for the drain before closing the worker. During that wait,
    // only a proven pre-emission claim release may still write to local storage.
    if ((this.closed && command.kind !== 'release-unemitted') || this.storageFailed || !this.repository) throw new Error(tr('전송 저장소를 사용할 수 없습니다.'))
    validate()
    try { return await this.repository.call<T>(command) }
    // A command that failed is not a storage that is gone: only a store that has given up stops the
    // account from writing, as Telegram keeps its cache database after an operation returns an error.
    catch (error) { if (!this.repository?.usable) this.blockStorage('storage'); throw error }
  }
  // Whether the account's store still answers: a command that failed is not a store that is gone (store() above).
  get storageUsable(): boolean { return !this.closed && !this.storageFailed && Boolean(this.repository?.usable) }
  // Read synchronization owns a separate coordinator/table and shares only the
  // account/session-scoped worker's storage lifetime and close barrier.
  readState<T>(command: ReadReceiptCommand): Promise<T> { return this.store<T>(command) }
  actionState<T>(command: MessageActionCommand): Promise<T> { return this.store<T>(command) }
  notificationState<T>(command: NotificationCommand): Promise<T> { return this.store<T>(command) }
  replyState<T>(command: ReplyDraftCommand): Promise<T> { return this.store<T>(command) }
  bookmarkState<T>(command: MessageBookmarkCommand): Promise<T> { return this.store<T>(command) }
  // Telegram's "Delete chat" for me only: the rooms this device hides, kept in the delivery store.
  hiddenChatState<T>(command: import('../storage/hidden-chat-table').HiddenChatCommand): Promise<T> { return this.store<T>(command) }
  hiddenMessageState<T>(command: import('../storage/hidden-message-table').HiddenMessageCommand): Promise<T> { return this.store<T>(command) }
  chatFlagState<T>(command: import('../storage/chat-flag-table').ChatFlagCommand): Promise<T> { return this.store<T>(command) }
  contentReadState<T>(command: import('../storage/content-read-table').ContentReadCommand): Promise<T> { return this.store<T>(command) }
  dialogChoiceState<T>(command: import('../storage/dialog-choice-table').DialogChoiceCommand): Promise<T> { return this.store<T>(command) }
  contactFlagState<T>(command: import('../storage/contact-flag-table').ContactFlagCommand): Promise<T> { return this.store<T>(command) }
  stickerState<T>(command: import('../storage/sticker-table').StickerCommand): Promise<T> { return this.store<T>(command) }
  // The picture cache is a copy of server pictures: its failures never block the delivery storage.
  async userpicState<T>(command: import('../storage/userpic-cache-table').UserpicCommand): Promise<T> {
    await this.opening
    if (this.closed || this.storageFailed || !this.repository) throw new Error(tr('전송 저장소를 사용할 수 없습니다.'))
    return this.repository.call<T>(command)
  }
  // Storage::Cache::Database: media already fetched. Like the picture cache it is a copy of what the server sent.
  async mediaCacheState<T>(command: import('../storage/media-cache-table').MediaCacheCommand): Promise<T> {
    await this.opening
    if (this.closed || this.storageFailed || !this.repository) throw new Error(tr('전송 저장소를 사용할 수 없습니다.'))
    return this.repository.call<T>(command)
  }
  // The addresses of pictures already seen: a copy of what the server showed, never a picture itself.
  peerPhotoState<T>(command: import('../storage/peer-photo-table').PeerPhotoCommand): Promise<T> { return this.store<T>(command) }
  leftNameState<T>(command: import('../storage/left-name-table').LeftNameCommand): Promise<T> { return this.store<T>(command) }
  widerBlockState<T>(command: import('../storage/wider-block-table').WiderBlockCommand): Promise<T> { return this.store<T>(command) }
  noteChangeState<T>(command: import('../storage/note-change-table').NoteChangeCommand): Promise<T> { return this.store<T>(command) }
  folderChangeState<T>(command: import('../storage/folder-change-table').FolderChangeCommand): Promise<T> { return this.store<T>(command) }
  hiddenPostState<T>(command: import('../storage/hidden-post-table').HiddenPostCommand): Promise<T> { return this.store<T>(command) }
  reminderState<T>(command: EventReminderCommand): Promise<T> { return this.store<T>(command) }
  profilePhotoState<T>(command: ProfileUploadCommand, validate: () => void = () => {}): Promise<T> { return this.store<T>(command, validate) }
  voiceDraftStorageState<T>(command:import('../storage/voice-draft-storage-table').VoiceDraftStorageCommand,validate:()=>void):Promise<T>{return this.store<T>(command,validate)}
  async voiceDraftState<T>(command:import('../storage/voice-draft-table').VoiceDraftCommand,validate:()=>void):Promise<T>{
    const chatId=command.kind==='voice-draft-read'?command.chatId:command.kind==='voice-draft-source'?command.reference.chatId:command.request.chatId
    await this.opening;this.voiceQueueAccess(chatId);validate()
    const result=await this.store<T>(command,validate)
    try{this.voiceQueueAccess(chatId);validate();return result}catch(error){if(command.kind==='voice-draft-source')(result as import('../../shared/voice-draft').VoiceDraftSource)?.bytes.fill(0);throw error}
  }
  // #854: a lock came upon a recording — nothing is asked but the store itself: the sign-in may be put away by then (a computer going to sleep).
  keptVoiceState(command:import('../storage/voice-draft-table').VoiceDraftCommand,validate:()=>void):Promise<import('../../shared/voice-draft').VoiceDraftRecord>{return this.store(command,validate)}
  voiceQueueAccess(chatId:string):void{if(!this.queueAvailable(chatId) || !this.context().dialogs.has(chatId))throw new Error(tr('현재 대화의 전송 보관함을 확인해 주세요.'))}
  async voiceQueueSource(reference:import('../../shared/voice-queue-preview').VoiceQueueReference,validate:()=>void):Promise<import('../../shared/voice-queue-preview').VoiceQueueSource|null>{
    await this.opening;this.voiceQueueAccess(reference.chatId);validate()
    const source=await this.store<import('../../shared/voice-queue-preview').VoiceQueueSource|null>({kind:'voice-queue-source',reference},validate)
    try{this.voiceQueueAccess(reference.chatId);validate();return source}catch(error){source?.bytes.fill(0);throw error}
  }
  voiceCaptureAccess(chatId:string):void{if(!this.context().dialogs.has(chatId) || !this.eligible(chatId) || this.staging.hasWork(chatId))throw new Error(tr('현재 대화와 첨부 선택을 확인해 주세요.'))}
  hasLeaveAttachment(chatId: string): boolean { return this.staging.hasWork(chatId) }
  discussionLeaveWorkState<T>(command: DiscussionLeaveWorkCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  requireLeaveReady(chatId: string): void {
    if (this.staging.hasWork(chatId)) throw new Error(tr('선택 중인 첨부를 보내거나 취소한 뒤 나가기를 준비해 주세요.'))
  }
  async discussionJoinState<T>(command: DiscussionJoinCommand, validate: () => void = () => {}): Promise<T> {
    await this.opening
    if (command.kind === 'discussion-join-prepare') {
      validate(); this.requireLeaveReady(command.request.chatId)
      this.joinChat = command.request.chatId; void this.publish()
    }
    try {
      const pending = await this.store<PendingDiscussionJoin | null>(command, validate)
      this.joinChat = pending?.chatId ?? null
      return pending as T
    } catch (error) {
      // A timed-out write may have committed. Only a successful worker read
      // can release the in-memory barrier; storage failure blocks all sending.
      try { this.joinChat = (await this.store<PendingDiscussionJoin | null>({ kind: 'discussion-join-read' }))?.chatId ?? null } catch { /* keep the barrier */ }
      throw error
    } finally { void this.publish() }
  }
  channelJoinDecisionState<T>(command: ChannelJoinDecisionCommand, validate: () => void = () => {}): Promise<T> { return this.store<T>(command, validate) }
  channelAccessState<T>(command: ChannelAccessCommand, validate: () => void = () => {}): Promise<T> { return this.store<T>(command, validate) }
  channelPhotoUploadState<T>(command: ChannelPhotoUploadCommand, validate: () => void = () => {}): Promise<T> { return this.store<T>(command, validate) }
  groupPhotoUploadState<T>(command: GroupPhotoUploadCommand, validate: () => void = () => {}): Promise<T> { return this.store<T>(command, validate) }
  async backgroundState<T>(command: ChatBackgroundCommand, validate: () => void): Promise<T> {
    try { return await this.store<T>(command, validate) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('배경 저장 한도에 도달했습니다. 설정 → 데이터 및 저장공간 → 이 기기에 보관한 파일 → 대화 배경 사진에서 보관 사진을 정리해 주세요.'))
      throw error
    }
  }
  private frame(chatId: string, rows: StoredIntent[], revision: number): OutgoingSnapshot {
    // Self-review #1: whoever asks (publish, a chat opened), a queued attachment is not a chat message.
    rows = rows.filter(row => !row.queued)
    const visible = !this.closed && !this.auth.signal.aborted && this.targetExists(chatId)
    return { revision, canCompose: this.eligible(chatId), canDiscard: this.queueAvailable(chatId), policyHeld: !this.composeAllowed(chatId), writingBlocked: this.joinChat === chatId || !this.composeAllowed(chatId), message: this.storageFailed ? (this.storageReason === 'key' ? secureStoreReopenHint(process.platform) : tr('전송 저장소를 사용할 수 없습니다. 앱을 다시 열어 주세요.')) :
      !this.initialized ? tr('전송 기록을 불러오는 중…') : this.joinChat === chatId ? tr('토론방 참여 기록을 확인한 뒤 작성할 수 있습니다.') : !this.composeAllowed(chatId) ? this.context().dialogs.get(chatId)?.composeMessage || tr('토론방 작성 조건을 확인해 주세요.') : !this.eligible(chatId) ? tr('이 대화에는 지금 메시지를 보낼 수 없습니다.') : '',
      items: visible ? outgoingOrder(chatId, rows, [...this.sent.values()].map(entry => entry.row)).map(({ row, sent }) => sent ? {
        id: row.id, chatId, sequence: row.sequence, text: pendingText(row), replyToId: row.wire.replyToId, createdAt: row.createdAt, state: 'sent' as const, reason: '', busy: false,
        voicePreview: row.voicePreview, forwarded: row.forwarded, storyReply: Boolean(row.wire.replyStoryId), retryable: false, ...eventOfWire(row.wire as EventWire), ...noteOfWire(row.wire as NoteWire, this.uid), ...cardOf(row), ...pollOf(row), ...this.mediaOf(row) } : ({ id: row.id, chatId, sequence: row.sequence, text: pendingText(row), replyToId: row.wire.replyToId, createdAt: row.createdAt,
        // An upload the connection cut off is not a failure: it resumes by itself, so it shows the clock, not the red
        // mark that waits for the person (Telegram R-52: a clock until the server has it, failed only on its refusal).
        state: shownState(row),
        reason: row.jobWaiting ? tr('전달 차례를 기다리는 중') : heldByItsForward(row, rows, id => this.stalls.stalled(id, Date.now())) ? tr('앞선 전달 메시지의 결과 확인 또는 대기 정리가 필요합니다.') : waitingUpload(row) ? (Date.now() < this.holdUntil ? suspendedNotice() : tr('연결 대기 중')) : row.state === 'uploading' ? tr('첨부 업로드 대기 중') : row.state === 'queued' ? (Date.now() < this.holdUntil ? suspendedNotice() : tr('메시지 전송 대기 중')) : deliveryReason(row.reason), busy: this.busy.has(row.id) || this.uploads.has(row.id),
        voicePreview:row.voicePreview, forwarded: row.forwarded, storyReply: Boolean(row.wire.replyStoryId), progress: this.uploads.get(row.id)?.progress, ...eventOfWire(row.wire as EventWire), ...noteOfWire(row.wire as NoteWire, this.uid), ...cardOf(row), ...pollOf(row), ...this.mediaOf(row),
        retryable: (row.state === 'upload-failed' && !waitingUpload(row) && !refusedForGood(row.reason)) || (row.state === 'failed' && retryableRejections.has(rejectionCode(row.reason))),
        ...(row.state === 'failed' && sanctionOf(row.reason) ? { sanction: sanctionOf(row.reason)!, ...(rejectionUntil(row.reason) ? { sanctionUntil: rejectionUntil(row.reason)! } : {}) } : {}) })) : [] }
  }
  // B269: a row's media, and — for a picture row read back after a restart, its bytes still queued — where its pictures
  // are read from when drawn (the queue's own integrity-checked source, as voice-queue-source reads a voice message).
  private mediaOf(row: StoredIntent): { media?: LocalMedia } {
    const media = localMediaOf(row)
    if (!media) return {}
    const parts = row.parts
    if (media.kind === 'image' && parts?.length && (row.state === 'uploading' || row.state === 'upload-failed')) {
      this.sendingMedia?.want(row.id, parts.length, async index => {
        const part = parts[index]
        if (!part) return null
        try { return { bytes: await this.store<Uint8Array>({ kind: 'upload-source', id: row.id, index: part.index }), contentType: part.upload.contentType } }
        catch { return null }
      })
    }
    return { media }
  }
  private keepSent(row: StoredIntent): void {
    if (this.closed || !keepsSent(this.shownLast, row)) return
    clearTimeout(this.sent.get(row.id)?.timer)
    const timer = setTimeout(() => {
      if (this.sent.get(row.id)?.timer !== timer) return
      // #906: it may be one kept for this account alone, and that is not known yet: it stays until it is.
      if (this.context().heldKnown === false) { this.sent.delete(row.id); this.keepSent(row); return }
      this.sent.delete(row.id); void this.publish()
    }, sentKeptMs)
    this.sent.set(row.id, { row, timer })
  }
  // The open history now shows these messages: their sent items have handed over.
  shown(chatId: string, ids: ReadonlySet<string>): void {
    this.shownLast = shownSince(this.shownLast, chatId, ids)
    let changed = false
    for (const [id, entry] of this.sent) if (entry.row.chatId === chatId && ids.has(id)) { clearTimeout(entry.timer); this.sent.delete(id); changed = true }
    if (changed) void this.publish()
  }
  historyClosed(): void { this.shownLast = null }
  async snapshot(chatId: string): Promise<OutgoingSnapshot> {
    this.views.add(chatId)
    if (this.targetExists(chatId)) this.known.add(chatId)
    const revision = ++this.revision
    try { return this.frame(chatId, (await this.store<StoredIntent[]>({ kind: 'list', chatId })).concat(await this.jobWaiting(chatId)), revision) }
    catch { return this.frame(chatId, [], revision) }
  }
  forget(chatId: string): void { this.views.delete(chatId) }
  private async publish(): Promise<void> {
    const revision = ++this.revision
    let rows: StoredIntent[] = [], drafts: Record<string, string> = {}
    if (this.initialized && !this.closed && !this.storageFailed) {
      try { rows = await this.store<StoredIntent[]>({ kind: 'list' }) } catch { /* frame exposes the storage failure */ }
      try { drafts = await this.store<Record<string, string>>({ kind: 'drafts' }) } catch { /* a row simply shows its last message */ }
    }
    // Contract attach-schedule: an attachment going into the server's queue is not a message of the chat; the scheduled
    // list shows it (queuedAttachments) until the queue holds it.
    this.queuedRows = rows.filter(row => row.queued)
    rows = rows.filter(row => !row.queued)
    // Self-review #8: the account's snapshot is rebuilt only when the queued rows change, not on every publish.
    const signature = this.queuedRows.map(row => `${row.id}:${row.state}`).join(',')
    if (signature !== this.queuedSignature) { this.queuedSignature = signature; this.queuedChanged?.() }
    this.noteChatSends(rows)
    this.noteChatDrafts(drafts)
    for (const chatId of this.views) this.changed(chatId, this.frame(chatId, rows.concat(await this.jobWaiting(chatId)), revision))
  }
  // Backlog #53 step 3: a room's copies still waiting in a forward job (forward-job-table.ts forwardJobWaiting) — for the
  // room's window only, never the drain's, so one send's cost stays the queue's. A storage that cannot say shows none.
  private async jobWaiting(chatId: string): Promise<StoredIntent[]> {
    if (!this.initialized || this.closed || this.storageFailed) return []
    try { return await this.store<StoredIntent[]>({ kind: 'forward-job-waiting', chatId }) } catch { return [] }
  }
  private chatSends = new Map<string, { failed: boolean; newest: number }>()
  private noteChatSends(rows: StoredIntent[]): void {
    const next = chatSendsOf(rows)
    const same = next.size === this.chatSends.size && [...next].every(([id, value]) => {
      const old = this.chatSends.get(id); return old?.failed === value.failed && old.newest === value.newest
    })
    this.chatSends = next
    if (!same) this.pendingChanged()
  }
  // `top`: the room's last message on the server. Mine still going is the newest only if it came after that.
  chatSendState(chatId: string, top: number | null): { sending: boolean; failed: boolean } {
    const entry = this.chatSends.get(chatId)
    return { failed: Boolean(entry?.failed), sending: Boolean(entry?.newest && (top === null || entry.newest > top)) }
  }
  // Telegram's chat list shows what this account was writing in a room it left (dialogs_layout.cpp
  // paints lng_from_draft in place of the last message). The drafts are this device's own, so they are
  // kept here beside the sends and read back without touching the store.
  private chatDrafts = new Map<string, string>()
  private noteChatDrafts(next: Record<string, string>): void {
    const entries = Object.entries(next)
    const same = entries.length === this.chatDrafts.size && entries.every(([id, text]) => this.chatDrafts.get(id) === text)
    this.chatDrafts = new Map(entries)
    if (!same) this.pendingChanged()
  }
  private noteChatDraft(chatId: string, text: string): void {
    const kept = text.slice(0, draftPreviewChars)
    if ((this.chatDrafts.get(chatId) ?? '') === kept) return
    if (kept) this.chatDrafts.set(chatId, kept); else this.chatDrafts.delete(chatId)
    this.pendingChanged()
  }
  chatDraft(chatId: string): string { return this.chatDrafts.get(chatId) ?? '' }
  private blockStorage(reason: 'key' | 'storage'): void {
    if (this.storageFailed || this.closed) return
    recordDeliveryStep('blocked', reason)
    this.storageFailed = true; this.storageReason = reason; this.pause(); void this.publish()
  }
  async draft(chatId: string): Promise<string> {
    await this.opening
    if (!this.targetExists(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    this.known.add(chatId)
    const text = await this.store<string>({ kind: 'draft', chatId })
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    return text
  }
  commentCreationState<T>(command: CommentCreationCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyReplyDraftState<T>(command: StoryReplyDraftCommand | StoryReplySendCommand | StoryReplyDetachCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyHiddenChangeState<T>(command: StoryHiddenChangeCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyPrivacyMoveState<T>(command: StoryPrivacyMoveCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyRemovalState<T>(command: StoryRemovalCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyCaptionSaveState<T>(command: StoryCaptionSaveCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  noteTextSaveState<T>(command: NoteTextSaveCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  noteCreationState<T>(command: NoteCreationCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  channelCreationState<T>(command: ChannelCreationCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  postCreationState<T>(command: PostCreationCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  inquirySendState<T>(command: import('../storage/inquiry-send-table').InquirySendCommand): Promise<T> { return this.store<T>(command) }
  channelOperationState<T>(command: import('../storage/channel-operation-table').ChannelOperationCommand): Promise<T> { return this.store<T>(command) }
  historyClearState<T>(command: import('../storage/history-clear-table').HistoryClearCommand): Promise<T> { return this.store<T>(command) }
  async storyCaptionDraftState<T>(command: StoryCaptionDraftCommand, validate: () => void = () => {}): Promise<T> {
    const key = command.kind === 'story-caption-draft-read' ? `${command.target.privacy}:${command.target.storyId}` : command.kind === 'story-caption-draft-write' ? `${command.request.privacy}:${command.request.storyId}` : null
    if (command.kind === 'story-caption-draft-write' && (!key || !this.storyCaptionDraftsKnown.has(key))) throw new Error(tr('편집 초안을 먼저 읽어 주세요.'))
    if (command.kind === 'story-caption-draft-read' && key && !this.storyCaptionDraftsKnown.has(key) && this.storyCaptionDraftsKnown.size >= 10000) throw new Error(tr('초안을 불러오지 못했어요.'))
    const value = await this.store<T>(command, validate)
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    if (command.kind === 'story-caption-draft-read' && key) this.storyCaptionDraftsKnown.add(key)
    return value
  }
  async noteEditDraftState<T>(command: NoteEditDraftCommand, validate: () => void = () => {}): Promise<T> {
    const key = command.kind === 'note-edit-draft-read' ? command.target.noteId : command.kind === 'note-edit-draft-write' ? command.request.noteId : null
    if (command.kind === 'note-edit-draft-write' && (!key || !this.noteEditDraftsKnown.has(key))) throw new Error(tr('편집 초안을 먼저 읽어 주세요.'))
    if (command.kind === 'note-edit-draft-read' && key && !this.noteEditDraftsKnown.has(key) && this.noteEditDraftsKnown.size >= 10000) throw new Error(tr('초안을 불러오지 못했어요.'))
    const value = await this.store<T>(command, validate)
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    if (command.kind === 'note-edit-draft-read' && key) this.noteEditDraftsKnown.add(key)
    return value
  }
  storyPublicationState<T>(command: StoryPublicationCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyVideoPublicationState<T>(command: import('../storage/story-video-publication-table').StoryVideoPublicationCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyComposerAudioState<T>(command:import('../storage/story-composer-audios').StoryComposerAudioCommand,validate:()=>void):Promise<T>{return this.store<T>(command,validate)}
  storyComposerVideoState<T>(command: import('../storage/story-composer-videos').StoryComposerVideoCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  storyComposerPhotoState<T>(command: StoryComposerPhotoCommand, validate: () => void): Promise<T> { return this.store<T>(command, validate) }
  async storyComposerDraftState<T>(command: StoryComposerDraftCommand): Promise<T> {
    const key = command.kind === 'story-composer-draft-read' ? command.target.id : command.kind === 'story-composer-draft-write' ? command.request.id : null
    if (command.kind === 'story-composer-draft-write' && (!key || !this.storyComposerDraftsKnown.has(key))) throw new Error(tr('스토리 작성 초안을 먼저 읽어 주세요.'))
    if (command.kind === 'story-composer-draft-read' && key && !this.storyComposerDraftsKnown.has(key) && this.storyComposerDraftsKnown.size >= 10000) throw new Error(tr('초안을 불러오지 못했어요.'))
    const value = await this.store<T>(command)
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    if (command.kind === 'story-composer-draft-read' && key) this.storyComposerDraftsKnown.add(key)
    return value
  }
  async noteDraftState<T>(command: NoteDraftCommand): Promise<T> {
    const key = command.kind === 'note-draft-read' ? command.target.id : command.kind === 'note-draft-write' ? command.request.id : null
    if (command.kind === 'note-draft-write' && (!key || !this.noteDraftsKnown.has(key))) throw new Error(tr('노트 초안을 먼저 읽어 주세요.'))
    if (command.kind === 'note-draft-read' && key && !this.noteDraftsKnown.has(key) && this.noteDraftsKnown.size >= 10000) throw new Error(tr('초안을 불러오지 못했어요.'))
    const value = await this.store<T>(command)
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    if (command.kind === 'note-draft-read' && key) this.noteDraftsKnown.add(key)
    if (command.kind === 'note-draft-open') this.noteDraftsKnown.add((value as { id: string }).id)
    return value
  }
  async postDraftState<T>(command: PostDraftCommand): Promise<T> {
    const key = command.kind === 'post-draft-read' ? command.target.channelId : command.kind === 'post-draft-write' ? command.request.channelId : null
    if (command.kind === 'post-draft-write' && (!key || !this.postDraftsKnown.has(key))) throw new Error(tr('글 초안을 먼저 읽어 주세요.'))
    if (command.kind === 'post-draft-read' && key && !this.postDraftsKnown.has(key) && this.postDraftsKnown.size >= 10000) throw new Error(tr('초안을 불러오지 못했어요.'))
    const value = await this.store<T>(command)
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    if (command.kind === 'post-draft-read' && key) this.postDraftsKnown.add(key)
    return value
  }
  async commentDraftState<T>(command: CommentDraftCommand, validate: () => void = () => {}): Promise<T> {
    const target = command.kind === 'comment-draft-read' ? command.target : (command.kind === 'comment-draft-write' || command.kind === 'comment-draft-parent') ? command.request : null
    const key = target ? `${target.channelId}/${target.postId}` : null
    if ((command.kind === 'comment-draft-write' || command.kind === 'comment-draft-parent') && (!key || !this.commentDraftsKnown.has(key))) throw new Error(tr('댓글 초안을 먼저 읽어 주세요.'))
    if (command.kind === 'comment-draft-read' && key && !this.commentDraftsKnown.has(key) && this.commentDraftsKnown.size >= 10000) throw new Error(tr('초안을 불러오지 못했어요.'))
    const value = await this.store<T>(command, validate)
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    if (command.kind === 'comment-draft-read' && key) this.commentDraftsKnown.add(key)
    return value
  }
  // #1146: a channel left or deleted, or a deleted post (postId), takes the words written under it along.
  async forgetChannelDrafts(channelId: string, postId: string | null = null): Promise<void> { await this.opening; await this.store({ kind: 'channel-drafts-forget', channelId, postId }) }
  async channelsListed(ids: string[]): Promise<void> { await this.opening; await this.store({ kind: 'channel-drafts-listed', ids }) }
  // #713 · #714: an edit's words and an inquiry room's (field-draft-table.ts).
  async fieldDraftState(command: import('../storage/field-draft-table').FieldDraftCommand): Promise<import('../../shared/field-drafts').FieldDraft | null> {
    await this.opening
    return this.store(command)
  }
  async contactState<T>(command: ContactDetailsCommand | ContactPhotoCommand, validate: () => void = () => {}): Promise<T> {
    await this.opening
    return this.store<T>(command, validate)
  }
  // The message it answers comes back with it (#315: the two go to the account together).
  async saveDraft(chatId: string, text: string): Promise<string | null> {
    // A view disappearing during a reconnect may flush the last local edit.
    // This keeps the draft on this device; the account's cloud copy follows it (B530, session.saveDraft →
    // cloud-drafts.ts), and it never sends a message.
    if (!this.known.has(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const replyTo = await this.store<string | null>({ kind: 'save-draft', chatId, text })
    // The row keeps up with the keystrokes instead of waiting for the next publish to read them back.
    this.noteChatDraft(chatId, text)
    return replyTo ?? null
  }
  // B530 (contract §11 ⑥): a draft with the cloud copy it last matched and when it was last typed here.
  async draftSync(chatId: string): Promise<StoredDraft> {
    await this.opening
    if (!this.targetExists(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    this.known.add(chatId)
    const state = await this.store<StoredDraft>({ kind: 'draft-sync', chatId })
    if (this.closed || this.auth.signal.aborted) throw new Error(tr('계정이 변경되었습니다.'))
    return state
  }
  // #166 G16: every draft and reply target on this device at once; the list's draft lines go with them.
  async clearDrafts(mark: number | null): Promise<{ chats: string[]; clearedAt: number }> {
    await this.opening
    const cleared = await this.store<{ chats: string[]; clearedAt: number }>({ kind: 'drafts-clear', mark })
    this.noteChatDrafts({})
    void this.publish()
    return cleared
  }
  // Review 12-03 16:2x: a clear's mark found after it (the first listing's newest copy).
  async markDraftsCleared(at: number): Promise<void> { await this.opening; await this.store({ kind: 'drafts-clear-mark', at }) }
  async draftsClearedAt(): Promise<number | null> { await this.opening; return this.store<number | null>({ kind: 'drafts-cleared-at' }) }
  // Review 12-04 09:1x ⓑ: the kept mark is this device's time for now — a clear made before any listing, not marked yet.
  async draftsClearPending(): Promise<boolean> { await this.opening; return this.store<boolean>({ kind: 'drafts-clear-pending' }) }
  // Review 12-03 15:3x ★2: whether a server switch was last read on (photo-addresses SwitchMemory).
  async switchRemembered(name: string): Promise<boolean> { await this.opening; return this.store<boolean>({ kind: 'switch-remembered', name }) }
  async rememberSwitch(name: string, on: boolean): Promise<void> { await this.opening; await this.store({ kind: 'switch-remember', name, on }) }
  async markDraftSynced(chatId: string, synced: string, replyTo: string | null): Promise<void> { await this.opening; await this.store({ kind: 'draft-synced', chatId, synced, replyTo }) }
  // Another device's copy becomes this device's draft, words and reply.
  async adoptDraft(chatId: string, text: string, replyTo: string | null): Promise<void> {
    if (!this.known.has(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    await this.store({ kind: 'adopt-draft', chatId, text, replyTo, selectionId: randomUUID() })
    this.noteChatDraft(chatId, text)
  }
  async unsyncedDrafts(): Promise<{ chatId: string; text: string; synced: string | null }[]> {
    await this.opening
    return this.store<{ chatId: string; text: string; synced: string | null }[]>({ kind: 'unsynced-drafts' })
  }
  // Backlog #56: a reply written in a notification (tdesktop notificationReplied): the chat's own text, in a group a reply to
  // the notified message in its topic; the composer's words and reply stay (notice-reply-table.ts).
  async enqueueNoticeReply(chatId: string, rawText: string, id: string, replyToId?: string, categoryId?: string): Promise<void> {
    await this.opening
    if (!this.active(this.generation.signal) || !this.eligible(chatId) || this.pending.has(chatId)) throw new Error(tr('이 대화에는 지금 메시지를 보낼 수 없습니다.'))
    const wire: TextSendWire = { id, chatId, senderId: this.uid, type: 'text', text: outgoingText(rawText), isSilent: false, isEncrypted: false, protocolVersion: 3,
      ...(replyToId ? { replyToId } : {}) }
    const category = categoryId ?? outgoingCategory(this.context().dialogs.get(chatId))
    if (category) wire.categoryId = category
    await this.store({ kind: 'enqueue-notice-reply', wire })
    void this.publish(); this.kick()
  }
  async enqueue(chatId: string, rawText: string, id: string, reply: ReplyBinding | null = null, validateReply: () => void = () => {}, silent = false, event?: EventFields, note?: NoteFields): Promise<void> {
    if (!this.eligible(chatId)) throw new Error(tr('이 대화에는 지금 메시지를 보낼 수 없습니다.'))
    // Send menu «무음 전송»: the recipient gets no notification sound.
    const wire: TextSendWire = { id, chatId, senderId: this.uid, type: 'text', text: outgoingText(rawText), isSilent: silent, isEncrypted: false, protocolVersion: 3,
      // #963: an event's title and time beside its words. A secret chat's would lie open to the server: it carries none.
      ...(this.context().dialogs.get(chatId)?.kind === 'secret' ? {} : { ...eventWire(outgoingText(rawText), event), ...noteWire(note) }) }
    const pending = this.pending.get(chatId)
    if (pending) {
      wire.peerUid = pending.peerUid; wire.chatType = 'direct'
      // AppState new chat: the device default applies when this message creates the chat.
      const policy = this.newChatAutoDelete()
      if (policy.seconds > 0) { wire.autoDeleteSeconds = policy.seconds; wire.autoDeleteMyOnly = false }
    }
    if (reply) wire.replyToId = reply.messageId
    const category = outgoingCategory(this.context().dialogs.get(chatId))
    if (category) wire.categoryId = category
    // A duplicate IPC with the same consumed ID remains a no-op even after
    // the atomic enqueue has cleared the draft reply or its original disappeared.
    if (await this.store<boolean>({ kind: 'text-known', wire })) {
      await this.store({ kind: 'enqueue', wire, expectedDraft: rawText, reply }); return
    }
    const rows = await this.store<StoredIntent[]>({ kind: 'list' })
    if (rows.filter(row => !row.forwardOperationId).length >= maxQueuedMessages && !rows.some(row => row.id === id)) throw new Error(tr('전송 대기 메시지가 100개입니다. 먼저 대기 목록을 정리해 주세요.'))
    if (!this.eligible(chatId)) throw new Error(tr('이 대화에는 지금 메시지를 보낼 수 없습니다.'))
    if (reply) validateReply()
    await this.store({ kind: 'enqueue', wire, expectedDraft: rawText, reply })
    if (pending) await this.refreshPending()
    void this.publish(); this.kick()
  }
  // #1191: a poll goes as a text does, in a group, a channel's discussion room and the saved messages alone (the server refuses it elsewhere). `validate`: the room and
  // the reply are still the ones it was made with.
  async enqueuePoll(chatId: string, poll: PollDraft, id: string, reply: ReplyBinding | null, validate: () => void): Promise<void> {
    await this.opening
    const dialog = this.context().dialogs.get(chatId)
    if (!this.eligible(chatId) || !dialog || !pollRoomAllowed(dialog.kind, Boolean(dialog.discussion), chatId === `memo_${this.uid}`)) throw new Error(tr('이 대화에는 지금 메시지를 보낼 수 없습니다.'))
    validate()
    const category = outgoingCategory(dialog)
    const wire: PollSendWire = { id, chatId, senderId: this.uid, type: 'poll', text: '', isSilent: false, isEncrypted: false, protocolVersion: 3, ...pollDraftWire(poll),
      ...(reply ? { replyToId: reply.messageId } : {}), ...(category ? { categoryId: category } : {}) }
    try { await this.store({ kind: 'enqueue-poll', wire, reply }, validate) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('보내는 중인 것이 너무 많아요. 끝난 뒤 다시 시도해 주세요.'))
      throw error
    }
    void this.publish(); this.kick()
  }
  async detachStoryReply(pending: PendingStoryReplyDraft, validate: () => void): Promise<StoryReplyDetachReceipt> {
    validate()
    const previous = await this.store<StoryReplyDetachReceipt | null>({ kind: 'story-reply-detach-known', id: pending.id }, validate)
    validate(); if (previous) return previous
    const chatId = await this.openDirect({ uid: pending.ownerId, displayName: pending.ownerName })
    const guard = (): void => {
      validate()
      const dialog = this.context().dialogs.get(chatId), direct = this.pending.get(chatId)
      if (!this.active(this.generation.signal) || !this.targetExists(chatId) || this.views.has(chatId) || this.staging.hasWork(chatId) || this.joinChat === chatId || (dialog ? dialog.kind !== 'direct' || dialog.participantUids.length !== 2 || !dialog.participantUids.includes(this.uid) || !dialog.participantUids.includes(pending.ownerId) : direct?.peerUid !== pending.ownerId)) throw new Error(tr('대상 대화의 편집 화면과 첨부를 닫고 현재 계정·연결을 확인해 주세요.'))
    }
    guard()
    const receipt = await this.store<StoryReplyDetachReceipt>({ kind: 'story-reply-detach', request: { id: pending.id, revision: pending.revision }, chatId }, guard)
    await this.refreshPending(); this.known.add(chatId)
    return receipt // No intent and no sender kick: this is only a local draft transfer.
  }
  storyReplySendKnown(id: string, validate: () => void): Promise<StoryReplySendReceipt | null> { return this.store({ kind: 'story-reply-send-known', id }, validate) }
  async enqueueStoryReply(pending: PendingStoryReplyDraft, validate: () => void): Promise<StoryReplySendReceipt> {
    validate(); outgoingText(pending.text)
    const previous = await this.storyReplySendKnown(pending.id, validate)
    validate(); if (previous) return previous
    const chatId = await this.openDirect({ uid: pending.ownerId, displayName: pending.ownerName })
    const guard = (): void => {
      validate()
      const dialog = this.context().dialogs.get(chatId), direct = this.pending.get(chatId)
      if (!this.eligible(chatId) || (dialog ? dialog.kind !== 'direct' || dialog.participantUids.length !== 2 || !dialog.participantUids.includes(this.uid) || !dialog.participantUids.includes(pending.ownerId) : direct?.peerUid !== pending.ownerId)) throw new Error(tr('답장 대상과 현재 연결을 확인해 주세요.'))
    }
    guard()
    const wire = storyReplyWire(pending, chatId, this.pending.get(chatId)?.peerUid)
    const receipt = await this.store<StoryReplySendReceipt>({ kind: 'enqueue-story-reply', request: { id: pending.id, revision: pending.revision }, wire }, guard)
    await this.refreshPending(); void this.publish(); this.kick()
    return receipt
  }
  // Decide-86b F4 (iOS destinationCategory): each forum target's chosen topic (the general one while «모두»), named beside the
  // forward's request when it is made.
  private forumTopics(chatIds: readonly string[]): Record<string, string> | undefined {
    const topics: Record<string, string> = {}
    for (const chatId of chatIds) { const id = outgoingCategory(this.context().dialogs.get(chatId)); if (id) topics[chatId] = id }
    return Object.keys(topics).length ? topics : undefined
  }
  private topicsOf(request: { targets: readonly { chatId: string }[] }): { topics?: Record<string, string> } {
    const topics = this.forumTopics(request.targets.map(target => target.chatId))
    return topics ? { topics } : {}
  }
  async enqueueForward(asked: ForwardRequest, prepare: () => { text: string; isSilent: boolean; event?: EventFields; postCard?: PostCard }): Promise<void> {
    const { comment: _comment, ...request } = asked
    await this.opening
    if (!this.active(this.generation.signal)) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    // A receipt confirms an already accepted batch; it never recreates consumed
    // messages, even if the original or a destination has since disappeared.
    if (await this.store<boolean>({ kind: 'forward-known', request })) { void this.publish(); this.kick(); return }
    const validate = (): void => {
      if (request.targets.some(target => !this.context().dialogs.has(target.chatId) || !this.eligible(target.chatId))) throw new Error(tr('전달 대상과 연결 상태를 다시 확인해 주세요.'))
      prepare()
    }
    validate()
    const content = prepare()
    try { await this.store({ kind: 'enqueue-forward', request, ...content, ...this.topicsOf(request), ...forwardCommentOf(asked) }, validate) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('전송 대기 메시지는 {0}개까지 보관할 수 있습니다. 대기 목록을 정리한 뒤 다시 확인해 주세요.', [maxQueuedMessages]))
      throw error
    }
    void this.publish(); this.kick()
  }
  // Review 11-24 19:2x (B585 (다), step 1): a channel post's share card into chats, as a forward is queued: checked against
  // the chats and the channel as they are now, kept once per operation.
  // Step 1b: a contact's 1:1 not made yet (pending) takes it as its first message, which makes the room (as enqueue does).
  // Step 2: the chats the server shared the post with get its copies (channelCopies) instead of the card.
  // Backlog #37 ③: a post of words alone, its words (channelText) instead of the card for every chat.
  async enqueueShareText(chats: { id: string; targets: { chatId: string; messageId: string }[]; comment?: string }, prepare: () => string, channelCopies?: ChannelCopies, channelText?: ChannelText, copiesOnly?: true, channelPost?: ChannelPostSends): Promise<void> {
    await this.opening
    if (!this.active(this.generation.signal)) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    const request: ShareTextRequest = { id: chats.id, targets: chats.targets.map(target => {
      const pending = this.pending.get(target.chatId)
      return pending ? { ...target, peerUid: pending.peerUid } : { ...target }
    }) }
    if (await this.store<boolean>({ kind: 'share-text-known', request })) { void this.publish(); this.kick(); return }
    const validate = (): void => {
      if (request.targets.some(target => !(this.context().dialogs.has(target.chatId) || this.pending.has(target.chatId)) || !this.eligible(target.chatId))) throw new Error(tr('전달 대상과 연결 상태를 다시 확인해 주세요.'))
      prepare()
    }
    validate()
    const text = prepare(), newChat = request.targets.some(target => target.peerUid !== undefined)
    try { await this.store({ kind: 'enqueue-share-text', request, text, ...(newChat ? { newChatAutoDelete: this.newChatAutoDelete().seconds } : {}), ...(channelCopies ? { channelCopies } : {}), ...(channelText ? { channelText } : {}), ...(copiesOnly ? { copiesOnly } : {}), ...(channelPost ? { channelPost } : {}), ...forwardCommentOf(chats) }, validate) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('전송 대기 메시지는 {0}개까지 보관할 수 있습니다. 대기 목록을 정리한 뒤 다시 확인해 주세요.', [maxQueuedMessages]))
      throw error
    }
    void this.publish(); this.kick()
  }
  async enqueueForwardTexts(asked: TextForwardBatchRequest, prepare: () => { text: string; isSilent: boolean; event?: EventFields }[]): Promise<void> {
    const { comment: _comment, ...request } = asked
    await this.opening
    if (!this.active(this.generation.signal)) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    if (await this.store<boolean>({ kind: 'forward-texts-known', request })) { void this.publish(); this.kick(); return }
    const validate = (): void => {
      if (request.targets.some(target => !this.context().dialogs.has(target.chatId) || !this.eligible(target.chatId))) throw new Error(tr('전달 대상과 연결 상태를 다시 확인해 주세요.'))
      prepare()
    }
    validate()
    const content = prepare()
    try { await this.store({ kind: 'enqueue-forward-texts', request, content, ...this.topicsOf(request), ...forwardCommentOf(asked) }, validate) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('전체 전달을 저장할 공간이 부족합니다. 전송 대기 메시지는 {0}개까지 보관할 수 있습니다.', [maxQueuedMessages]))
      throw error
    }
    void this.publish(); this.kick()
  }
  async enqueueForwardMedia(asked: ForwardRequest, prepare: () => Promise<PreparedForwardMedia>, validate: () => void, committing: () => void): Promise<void> {
    const { comment: _comment, ...request } = asked
    await this.opening
    if (!this.active(this.generation.signal)) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    if (await this.store<boolean>({ kind: 'forward-known', request })) { void this.publish(); this.kick(); return }
    const current = (): void => {
      if (request.targets.some(target => !this.context().dialogs.has(target.chatId) || !this.eligible(target.chatId))) throw new Error(tr('전달 대상과 연결 상태를 다시 확인해 주세요.'))
      validate()
    }
    current()
    const media = await prepare()
    try { await this.store({ kind: 'enqueue-forward-media', request, media, ...this.topicsOf(request), ...forwardCommentOf(asked) }, () => { current(); committing() }) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('보내는 중인 첨부와 전달 원본은 합쳐서 250 MB까지 보관할 수 있습니다. 보내는 중인 것이 끝난 뒤 다시 전달해 주세요.'))
      throw error
    }
    finally { for (const part of media.parts) part.bytes.fill(0) }
    void this.publish(); this.kick()
  }
  async enqueueForwardBatch(asked: ForwardBatchRequest, prepare: () => Promise<PreparedForwardItem[]>, validate: () => void, committing: () => void): Promise<void> {
    const { comment: _comment, ...request } = asked
    await this.opening
    if (!this.active(this.generation.signal)) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    if (await this.store<boolean>({ kind: 'forward-batch-known', request })) { void this.publish(); this.kick(); return }
    const current = (): void => {
      if (request.targets.some(target => !this.context().dialogs.has(target.chatId) || !this.eligible(target.chatId))) throw new Error(tr('전달 대상과 연결 상태를 다시 확인해 주세요.'))
      validate()
    }
    current()
    const content = await prepare()
    try { await this.store({ kind: 'enqueue-forward-batch', request, content, ...this.topicsOf(request), ...forwardCommentOf(asked) }, () => { current(); committing() }) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('보내는 중인 첨부와 전달 원본은 합쳐서 250 MB까지 보관할 수 있습니다. 보내는 중인 것이 끝난 뒤 다시 전달해 주세요.'))
      throw error
    }
    finally { clearForwardBatch(content) }
    void this.publish(); this.kick()
  }
  pickAttachment(chatId: string, mode: AttachmentPickMode, choose: () => Promise<string[] | null>) {
    return this.staging.pick(chatId, mode, () => this.attachable(chatId), choose)
  }
  discardAttachment(id?: string, all = false): void { this.staging.discard(id, all) }
  // B280 ③: «보내기» was pressed — the selection is that send's from here (the photos are made smaller first).
  pressAttachment(id: string): void { this.staging.pressed(id) }
  pressedAttachmentChat(): string | null { return this.staging.pressedChat() }
  replaceAttachmentImage(chatId: string, id: string, itemId: string, bytes: Uint8Array) {
    if (!this.attachable(chatId)) throw new Error(tr('대화와 연결을 확인해 주세요.'))
    return this.staging.replaceImage(chatId, id, itemId, bytes)
  }
  restoreAttachmentImage(chatId: string, id: string, itemId: string) {
    if (!this.attachable(chatId)) throw new Error(tr('대화와 연결을 확인해 주세요.'))
    return this.staging.restoreImage(chatId, id, itemId)
  }
  editAttachmentVideo(chatId: string, id: string, itemId: string, edit: VideoEdit) {
    if (!this.attachable(chatId)) throw new Error(tr('대화와 연결을 확인해 주세요.'))
    return this.staging.editVideo(chatId, id, itemId, edit, () => this.attachable(chatId))
  }
  dropAttachments(chatId: string, paths: string[], mode: AttachmentDropMode) {
    return this.staging.drop(chatId, paths, mode, () => this.attachable(chatId))
  }
  pasteAttachments(chatId: string, items: { name: string; bytes: Uint8Array }[]) {
    return this.staging.receive(chatId, items, () => this.attachable(chatId))
  }
  pasteTextFile(chatId: string, text: string) {
    return this.staging.receiveText(chatId, text, () => this.attachable(chatId))
  }
  attachmentPreview(chatId: string, path: string, request: Request): Response {
    return this.attachable(chatId) ? this.staging.response(chatId, path, request) : new Response(null, { status: 403 })
  }
  // Review 12-01 02:1x ① (R2): 'already' — this device holds the id already, sent another way (a press answered with an
  // error after it was queued, then pressed again); the earlier send stands, as Telegram takes one random id as one
  // message (api_updates.cpp:1597-1605). Any other conflict — another chat's id — stays an error.
  async enqueueVoice(raw:VoiceSendRequest,source:()=>Uint8Array,validate:()=>void,queued?:QueuedSend):Promise<'queued'|'already'>{
    const input=voiceSendRequest(raw),{id,chatId,reply}=input
    await this.opening;this.voiceCaptureAccess(chatId)
    const request={id,chatId,senderId:this.uid,caption:'',itemIds:[id],reply,voice:{duration:input.duration,sha256:input.sha256},...(input.draftRevision?{voiceDraftRevision:input.draftRevision}:{}),...(queued?{queued}:{})}
    let known:boolean
    try{known=await this.store<boolean>({kind:'attachment-known',request})}
    catch(error){
      if(!(error instanceof DeliveryCommandFailure && error.code==='conflict') || !(await this.store<StoredIntent[]>({kind:'list',chatId})).some(row=>row.id===id))throw error
      void this.publish();this.kick();return 'already'
    }
    if(known){void this.publish();this.kick();return 'queued'}
    this.voiceCaptureAccess(chatId);validate()
    const bytes=source()
    try{
      const category=outgoingCategory(this.context().dialogs.get(chatId))
      const wire:MediaSendWire={id,chatId,senderId:this.uid,type:'voice',text:'',mediaUrl:'',isSilent:input.silent===true,isEncrypted:false,protocolVersion:3,voiceDuration:Math.max(1,Math.round(input.duration)),...(reply?{replyToId:reply.messageId}:{}),...(category?{categoryId:category}:{})}
      const upload={id,chatId,name:'음성 메시지.m4a',kind:'voice' as const,size:bytes.byteLength,contentType:'application/octet-stream',path:`chat_files/${chatId}/${id}.m4a`,sha256:createHash('sha256').update(bytes).digest('hex'),md5:createHash('md5').update(bytes).digest('base64'),session:null}
      if(upload.sha256!==input.sha256)throw new Error(tr('녹음을 보내지 못했어요. 다시 녹음해 주세요.'))
      await this.store({kind:'enqueue-attachment',request,wire,parts:[{upload,bytes}],...(queued?{queued}:{})},validate)
    }catch(error){if(error instanceof DeliveryCommandFailure && error.code==='capacity')throw new Error(tr('보내는 중인 것이 너무 많아요. 끝난 뒤 다시 시도해 주세요.'));throw error}finally{bytes.fill(0)}
    void this.publish();this.kick()
    return 'queued'
  }
  // ChatRoomView.sendStickerMessage: a sticker from this device's library — or a set's, whose bytes come with it, as
  // iOS sends a set's sticker by its data without keeping it (MorseStickerPackSheet send) — goes out as a «sticker»
  // message, 512 by 512, its PNG or GIF under chat_media and its MP4 under chat_videos (MorsePendingMediaUploadManager).
  // B195·B246: the server refused a queued reference (STICKER_NOT_FOUND / STICKER_REFERENCE_OFF); the account finds the
  // bytes and stickerReferenceToBytes sends them under the same id.
  stickerRefused: ((chatId: string, id: string, reason: string, sticker: { id: string; kind: StickerKind; setId?: string }) => void) | null = null
  // Contract attach-schedule: what the account writes into the server's queue once an attachment is up (the queue document
  // under the message's id), and hears when the queued rows change.
  queueAttachment: ((intent: StoredIntent) => Promise<void>) | null = null
  queuedChanged: (() => void) | null = null
  private queuedRows: StoredIntent[] = []
  private queuedSignature = ''
  // Self-review #4: a queued attachment the queue refused or whose time had passed goes into the queue again (the account
  // checks its time first); an upload that failed takes the ordinary retry.
  async retryQueued(chatId: string, id: string): Promise<void> {
    const row = (await this.store<StoredIntent[]>({ kind: 'list', chatId })).find(item => item.id === id)
    if (!row?.queued || row.state !== 'failed') throw new Error(tr('다시 전송할 수 없는 메시지입니다.'))
    this.retryAt.delete(id)
    await this.store({ kind: 'state', id, state: 'queued', reason: '' })
    void this.publish(); this.kick()
  }
  queuedAttachments(chatId: string): StoredIntent[] { return this.queuedRows.filter(row => row.chatId === chatId) }
  // B269: what each sending message is drawn from (the account's; see SendingMedia).
  sendingMedia: SendingMedia | null = null
  // B195: a sticker the server holds a copy of goes as a reference to it (tdesktop SendExistingDocument →
  // MTP_inputMediaDocument, api_sending.cpp:701-716): stickerId, stickerKind and the set it came from, no bytes.
  async enqueueStickerReference(chatId: string, id: string, sticker: { id: string; kind: StickerKind; setId?: string }, reply: ReplyBinding | null, validate: () => void, silent = false): Promise<void> {
    await this.opening
    if (!this.context().dialogs.has(chatId) || !this.eligible(chatId)) throw new Error(tr('첫 텍스트 메시지를 보낸 뒤 스티커를 보낼 수 있습니다.'))
    validate()
    const category = outgoingCategory(this.context().dialogs.get(chatId))
    const wire: MediaSendWire = { id, chatId, senderId: this.uid, type: 'sticker', text: '', mediaUrl: '', isSilent: silent, isEncrypted: false, protocolVersion: 3,
      stickerId: sticker.id, stickerKind: sticker.kind, ...(sticker.setId ? { stickerSetId: sticker.setId } : {}),
      ...(reply ? { replyToId: reply.messageId } : {}), ...(category ? { categoryId: category } : {}) }
    try { await this.store({ kind: 'enqueue-sticker-reference', wire, reply }, validate) }
    catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('보내는 중인 것이 너무 많아요. 끝난 뒤 다시 시도해 주세요.'))
      throw error
    }
    void this.publish(); this.kick()
  }
  // B246 (contracts/B195-B210-stickers.md «다시 보내는 id»): a refused reference goes again by its bytes under the same id,
  // where it stands in the queue — the server wrote neither the message nor its identity for the refusal (Telegram
  // resends an outgoing message under its random_id). Its reply and topic stay those it was written with.
  async stickerReferenceToBytes(chatId: string, id: string, source: { kind: StickerKind; data: Uint8Array }): Promise<void> {
    await this.opening
    const row = (await this.store<StoredIntent[]>({ kind: 'list', chatId })).find(item => item.id === id)
    if (!row || row.wire.type !== 'sticker' || !row.wire.stickerId) return
    const stickerId = createHash('sha256').update(source.data).digest('hex')
    if (stickerId !== row.wire.stickerId) throw new Error('Sticker bytes mismatch')
    const bytes = Buffer.from(source.data)
    try {
      // The same message: silent if it was sent silently (Telegram resends with its flags).
      const wire: MediaSendWire = { id, chatId, senderId: this.uid, type: 'sticker', text: '', mediaUrl: '', isSilent: row.wire.isSilent === true, isEncrypted: false, protocolVersion: 3,
        mediaWidthPx: stickerSidePx, mediaHeightPx: stickerSidePx, ...(row.wire.replyToId ? { replyToId: row.wire.replyToId } : {}), ...(row.wire.categoryId ? { categoryId: row.wire.categoryId } : {}),
        ...(row.wire.isForwarded ? { isForwarded: true as const, ...(row.wire.forwardSource ? { forwardSource: row.wire.forwardSource } : {}) } : {}) }
      const root = source.kind === 'mp4' ? 'chat_videos' : 'chat_media'
      const upload = { id, chatId, name: `스티커.${source.kind}`, kind: 'sticker' as const, size: bytes.byteLength, contentType: stickerContentType[source.kind],
        path: `${root}/${chatId}/${id}.${source.kind}`, sha256: stickerId, md5: createHash('md5').update(bytes).digest('base64'), session: null }
      const request = { id, chatId, senderId: this.uid, caption: '', itemIds: [id], reply: null, sticker: stickerId }
      await this.store({ kind: 'enqueue-attachment', request, wire, parts: [{ upload, bytes }], replacesReference: true })
    } finally { bytes.fill(0) }
    this.retryAt.delete(id)
    void this.publish(); this.kick()
  }
  async enqueueSticker(chatId: string, id: string, stickerId: string, reply: ReplyBinding | null, validate: () => void, source: { kind: StickerKind; data: Uint8Array } | null = null, silent = false): Promise<void> {
    await this.opening
    if (!this.context().dialogs.has(chatId) || !this.eligible(chatId)) throw new Error(tr('첫 텍스트 메시지를 보낸 뒤 스티커를 보낼 수 있습니다.'))
    const request = { id, chatId, senderId: this.uid, caption: '', itemIds: [id], reply, sticker: stickerId }
    if (await this.store<boolean>({ kind: 'attachment-known', request })) { void this.publish(); this.kick(); return }
    validate()
    const stored = source ?? await this.store<{ kind: StickerKind; data: Uint8Array } | null>({ kind: 'sticker-read', id: stickerId })
    if (!stored) throw new Error(tr('스티커를 찾지 못했습니다. 스티커 판에서 다시 골라 주세요.'))
    const bytes = Buffer.from(stored.data)
    try {
      const category = outgoingCategory(this.context().dialogs.get(chatId))
      const wire: MediaSendWire = { id, chatId, senderId: this.uid, type: 'sticker', text: '', mediaUrl: '', isSilent: silent, isEncrypted: false, protocolVersion: 3,
        mediaWidthPx: stickerSidePx, mediaHeightPx: stickerSidePx, ...(reply ? { replyToId: reply.messageId } : {}), ...(category ? { categoryId: category } : {}) }
      const root = stored.kind === 'mp4' ? 'chat_videos' : 'chat_media'
      const upload = { id, chatId, name: `스티커.${stored.kind}`, kind: 'sticker' as const, size: bytes.byteLength, contentType: stickerContentType[stored.kind],
        path: `${root}/${chatId}/${id}.${stored.kind}`, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), session: null }
      await this.store({ kind: 'enqueue-attachment', request, wire, parts: [{ upload, bytes }] }, validate)
    } catch (error) {
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('보내는 중인 것이 너무 많아요. 끝난 뒤 다시 시도해 주세요.'))
      throw error
    } finally { bytes.fill(0) }
    void this.publish(); this.kick()
  }
  // A video message recorded in the window: staged from its bytes, then sent like a picked video, as a circle.
  async enqueueRoundVideo(chatId: string, bytes: Uint8Array, video: VideoFacts, reply: ReplyBinding | null, validate: () => void): Promise<void> {
    await this.opening
    if (!this.context().dialogs.has(chatId) || !this.eligible(chatId)) throw new Error(tr('첫 텍스트 메시지를 보낸 뒤 영상 메시지를 보낼 수 있습니다.'))
    validate()
    const draft = this.staging.adopt(chatId, bytes, 'video-message.mp4')
    try { await this.enqueueAttachment(chatId, draft.id, '', [draft.items[0]!.id], reply, validate, video, true) }
    catch (error) { this.staging.clear(draft.id); throw error }
  }
  // B280 ③: from the press on, the selection is this send's (AttachmentStaging.pressed).
  // B518: a mixed selection goes as several messages, each of these calls one of them; the selection stays the press's until
  // its last is queued, so a chat changed between two of them does not let the rest go.
  async enqueueAttachment(chatId: string, id: string, caption: string, itemIds: string[], reply: ReplyBinding | null, validate: () => void, video: VideoFacts | null = null, circular = false, silent = false, queued?: QueuedSend, keepReply = false): Promise<void> {
    const release = this.staging.pressed(id)
    try { await this.enqueuePressed(chatId, id, caption, itemIds, reply, validate, video, circular, silent, queued, keepReply) }
    catch (error) { release(); throw error }
    if (!this.staging.holds(id)) release()
  }
  private async enqueuePressed(chatId: string, id: string, caption: string, itemIds: string[], reply: ReplyBinding | null, validate: () => void, video: VideoFacts | null, circular: boolean, silent: boolean, queued?: QueuedSend, keepReply = false): Promise<void> {
    await this.opening
    if (!this.attachable(chatId)) throw new Error(tr('이 대화에는 지금 메시지를 보낼 수 없습니다.'))
    // B518: the message's own id — the selection's, or one of a mixed selection's messages (AttachmentStaging.messageId).
    const messageId = this.staging.messageId(id, itemIds)
    // backlog #219: a message with more of its send after it leaves the reply drafted for them (upload-table).
    const request = { id: messageId, chatId, senderId: this.uid, caption, itemIds, reply, ...(queued ? { queued } : {}), ...(reply && keepReply ? { keepReply: true as const } : {}) }
    // Check the durable receipt before accessing staging: successful enqueue
    // clears its bytes, even if the renderer never receives the IPC response.
    if (await this.store<boolean>({ kind: 'attachment-known', request })) {
      this.staging.sent(id, itemIds); void this.publish(); this.kick(); return
    }
    if (!this.attachable(chatId)) throw new Error(tr('연결 상태가 변경되었습니다.'))
    validate()
    // Review 11-21 00:1x: a file of several is read on its own turn, not all at the pick (tdesktop FileLoadTask).
    await this.staging.load(id, itemIds)
    if (!this.attachable(chatId)) throw new Error(tr('연결 상태가 변경되었습니다.'))
    validate()
    const { wire, parts } = this.staging.prepare(this.uid, chatId, id, caption, itemIds, video, circular, messageId, silent)
    if (reply) wire.replyToId = reply.messageId
    // B548: into a pending direct the message names its peer, as a first text does (enqueue above), with the new chat's
    // auto-delete default; the room itself is made by the first upload (directCreation).
    const pendingDirect = this.context().dialogs.has(chatId) ? undefined : this.pending.get(chatId)
    if (pendingDirect) {
      wire.peerUid = pendingDirect.peerUid; wire.chatType = 'direct'
      const policy = this.newChatAutoDelete()
      if (policy.seconds > 0) { wire.autoDeleteSeconds = policy.seconds; wire.autoDeleteMyOnly = false }
    }
    const category = outgoingCategory(this.context().dialogs.get(chatId))
    if (category) wire.categoryId = category
    // B269: the pictures it is drawn from, kept before it is queued — the row can reach the window, and ask for them, before
    // the write answers (tdesktop makes the local media before it adds the message, api_sending.cpp:1316 → :1227) — and
    // let go if it is not queued.
    if (wire.type === 'image') this.sendingMedia?.keepPictures(wire.id, parts.map(part => ({ bytes: part.bytes, contentType: part.upload.contentType })))
    try { await this.store({ kind: 'enqueue-attachment', request, wire, parts, ...(queued ? { queued } : {}) }) }
    catch (error) {
      this.sendingMedia?.forget(wire.id)
      if (error instanceof DeliveryCommandFailure && error.code === 'capacity') throw new Error(tr('보내는 중인 것이 너무 많아요. 끝난 뒤 다시 시도해 주세요.'))
      throw error
    }
    finally { for (const part of parts) part.bytes.fill(0) }
    this.staging.sent(id, itemIds); void this.publish(); this.kick()
  }
  // #841: the names of the chats this run has listed, and those the person is leaving here — told nothing of what goes with them.
  private readonly titles = new Map<string, string>()
  private readonly leaving = new Set<string>()
  leavingChat(chatId: string, leaving: boolean): void { if (leaving) this.leaving.add(chatId); else this.leaving.delete(chatId) }
  pause(): void {
    // #745: files picked in an open send box are not the connection's: the box still shows them.
    for (const upload of this.uploads.values()) upload.abort.abort()
    this.generation.abort(); this.generation = new AbortController(); this.retryAt.clear(); this.told.clear(); this.revokeAt.clear(); clearTimeout(this.wake); clearTimeout(this.revokeWake)
    void this.publish()
  }
  resume(): void {
    if (this.closed) return
    for (const upload of this.uploads.values()) if (!this.eligible(upload.chatId)) upload.abort.abort()
    for (const dialog of this.context().dialogs.values()) if (dialog.kind !== 'secret') { this.known.add(dialog.id); if (dialog.title) this.titles.set(dialog.id, dialog.title) }
    void this.publish()
    if (this.initialized && this.context().ready) {
      const allowed = [...this.context().dialogs.values()].filter(dialog => dialog.kind !== 'secret').map(dialog => dialog.id)
      for (const id of this.pending.keys()) this.known.add(id)
      void this.syncDirects().then(() => this.store<DroppedMessages[]>({ kind: 'prune', allowed }))
        .then(dropped => { for (const { chatId, count } of dropped ?? []) if (!this.leaving.has(chatId)) this.droppedWithChat(this.titles.get(chatId) ?? '', count) })
        .then(() => this.kick()).catch(() => {})
    }
  }
  private async syncDirects(): Promise<void> {
    const confirmed = [...this.pending.values()].filter(row => this.matchesDirect(row))
    const moved = [...this.pending.values()].flatMap(row => {
      const dialogId = this.matchesDirect(row) ? null : this.peerDialogId(row.peerUid)
      return dialogId && row.canDiscard ? [{ row, dialogId }] : []
    })
    if (!confirmed.length && !moved.length) return
    for (const { row, dialogId } of moved) {
      if (await this.store<boolean>({ kind: 'direct-supersede', chatId: row.chatId, peerUid: row.peerUid, dialogId }))
        this.superseded.set(row.chatId, { peerUid: row.peerUid, dialogId })
    }
    for (const row of confirmed) {
      await this.store({ kind: 'direct-confirm', chatId: row.chatId, peerUid: row.peerUid })
      // A previously absent chat may now authorize the canonical message lookup.
      const intents = await this.store<StoredIntent[]>({ kind: 'list', chatId: row.chatId })
      for (const intent of intents) this.retryAt.delete(intent.id)
    }
    await this.refreshPending()
  }
  // B88 §28: a first message refused because the pair already has a 1:1 (DIRECT_CHAT_EXISTS) goes there with the
  // messages queued behind it, and is sent again with the same id: what is sent to a person goes to their chat, as
  // Telegram has one per peer. Only a room this account's list holds as the same two people's 1:1 is taken; anything
  // else leaves the message failed with its notice (text-identity.ts DIRECT_CHAT_EXISTS), as before. The room that
  // emptied goes, and a window on it moves to the dialog (superseded).
  private async movedToPairDialog(intent: StoredIntent, rejection: ServerRejection): Promise<boolean> {
    const peerUid = intent.wire.type === 'text' ? intent.wire.peerUid : undefined, dialogId = rejection.existingChatId
    if (rejection.reason !== 'DIRECT_CHAT_EXISTS' || !peerUid || !dialogId || dialogId === intent.chatId ||
      !this.pairDialog(this.context().dialogs.get(dialogId), peerUid)) return false
    const result = await this.store<DirectMove>({ kind: 'direct-move', chatId: intent.chatId, peerUid, dialogId, refusedId: intent.id })
    if (!result.moved.includes(intent.id)) return false
    for (const id of result.moved) this.retryAt.delete(id)
    if (result.removed) this.superseded.set(intent.chatId, { peerUid, dialogId })
    this.known.add(dialogId)
    await this.refreshPending()
    return true
  }
  private kick(): void {
    if (!this.initialized || !this.active(this.generation.signal)) return
    if (this.task) { this.rerun = true; this.nudge?.(); return }
    const signal = this.generation.signal
    const task = this.drain(signal)
    this.task = task
    void task.catch(() => { /* store failures are reported by store() */ }).finally(() => {
      if (this.task !== task) return
      this.task = null; void this.publish()
      if (this.rerun) { this.rerun = false; this.kick() }
    })
  }
  // The network is back (reachability.ts): what waits out failed tries goes now, and its waits start over (tdesktop SessionPrivate::restartNow) — two
  // seconds after its last try at the soonest, so a line that comes and goes does not put a photo up again and again.
  retryNow(): void {
    for (const [id, tried] of this.retryAt) if (tried.at !== this.told.get(id))
      this.retryAt.set(id, { at: tried.at - failedWait(tried.attempts) + failedWait(1), attempts: 1 })
    for (const entry of this.revokeAt.values()) entry.at = 0
    this.kick()
  }
  private backoff(id: string): void {
    this.retryAt.set(id, uploadRetryAfter(null, Date.now(), this.retryAt.get(id)))
  }
  // Telegram resends with the same random_id. The existing server has the same
  // contract: a stored message ID returns alreadyExisted, a different payload
  // is rejected as CONFLICT. Unconfirmed sends and interrupted uploads
  // therefore resume automatically; definite rejections wait for the user.
  private resumable(row: StoredIntent): boolean { return resumableIntent(row) }
  // C ⓔ (release security pass 12-01, review 20:3x): a forward job goes on for hours or days, its copies made from what it
  // kept. Its originals are read again when this run first sends one of its copies and after every part of it
  // (forwardJobRoom copies fed); one deleted, or no longer this account's, stops what is left and fails the copies still
  // waiting — as a forward's request names its originals and fails when one is gone (tdesktop ApiWrap::forwardMessages,
  // MESSAGE_ID_INVALID). A job that has fed all its copies is not in the table any more: its last part was looked at.
  private readonly jobLooks = new Map<string, number>()
  private async forwardOriginGone(operationId: string, signal: AbortSignal): Promise<boolean> {
    const reader = this.context().reader
    if (!reader) return false
    const job = (await this.store<ForwardJobOrigins[]>({ kind: 'forward-job-origins' })).find(item => item.id === operationId)
    if (!job || !job.origins.length) { this.jobLooks.delete(operationId); return false }
    const looked = this.jobLooks.get(operationId)
    if (looked !== undefined && job.next < looked + forwardJobRoom) return false
    this.jobLooks.set(operationId, job.next)
    if (!await forwardOriginsGone(job.origins, path => reader.getDocument(path, signal), (roomId, messageId) => readHeld(reader, this.uid, roomId, messageId, signal)) || !this.active(signal)) return false
    await this.store({ kind: 'forward-job-stop', id: operationId, reason: forwardSourceGone })
    this.jobLooks.delete(operationId); void this.publish()
    return true
  }
  private async drain(signal: AbortSignal): Promise<void> {
    const flying = new Set<Promise<void>>()
    let failure: unknown, failed = false
    // A line that takes nothing (NotEmitted): no other is tried on it before the next look.
    let rest = false
    // Until one on its way is answered, or kick() says there is something new.
    const turn = async (): Promise<void> => {
      let wake = (): void => {}
      const nudged = new Promise<void>(resolve => { wake = resolve })
      this.nudge = wake
      try { await Promise.race([...flying, nudged]) } finally { if (this.nudge === wake) this.nudge = null }
    }
    try {
      while (this.active(signal) && !failed) {
        if (rest) {
          if (flying.size) { await turn(); continue }
          clearTimeout(this.wake); this.wake = setTimeout(() => this.kick(), 2000)
          return
        }
        if (Date.now() < this.holdUntil) {
          if (flying.size) { await turn(); continue }
          clearTimeout(this.wake); this.wake = setTimeout(() => this.kick(), Math.max(50, this.holdUntil - Date.now()))
          return
        }
        const places = (): number => this.takenSinceWait >= 2 && this.auth.sender.inOrder ? inOrderAtOnce : roomsAllowed(this.takenSinceWait)
        if (flying.size >= places()) { await turn(); continue }
        this.rerun = false
        // #551: a cancelled send that went out is revoked on the server; review ④: beside the queue, not before its sends.
        this.startRevokes(signal)
        if (!this.sentRead) {
          const before = await this.store<number[]>({ kind: 'sent-times' })
          if (!this.active(signal)) return
          this.sentAt = [...before, ...this.sentAt]; this.sentRead = true
        }
        const rows = await this.store<StoredIntent[]>({ kind: 'list' })
        if (!this.active(signal)) return
        // An answer while the rows were read may have been «not now», a suspension, or a line that takes nothing.
        if (rest || failed || Date.now() < this.holdUntil || flying.size >= places()) continue
        for (const id of [...this.retryAt.keys()]) if (!rows.some(row => row.id === id)) this.retryAt.delete(id)
        const now = Date.now(), rooms = new Set(this.busy.values()), inOrder = Boolean(this.auth.sender.inOrder), onWay = new Set(inOrder ? this.onWay : [])
        this.stalls.waiting(new Set(rows.filter(goingUp).map(row => row.id)), now)
        this.sentAt = lastMinute(this.sentAt, now)
        const slot = (most: number): number => this.sentAt.length < most ? 0 : this.sentAt[this.sentAt.length - most]! + 60000
        const copies = new Set(rows.filter(row => row.forwardOperationId).map(row => row.id))
        // Only a row whose next step is a send waits for the slot; a look-up or an upload goes on.
        const sending = new Set(rows.filter(row => row.state === 'queued').map(row => row.id))
        const due = (id: string): number => Math.max(this.retryAt.get(id)?.at ?? 0, sending.has(id) ? Math.max(this.floodUntil, slot(copies.has(id) ? copiesAMinute : sendsAMinute)) : 0)
        const { intent, candidates } = nextIntent(rows, now, due,
          row => (rooms.has(row.chatId) ? inOrder && this.follows(row, rows) : rooms.size < roomsAtOnce) && this.composeAllowed(row.chatId) &&
            sendableBesideUpload(row, new Set(this.uploads.keys())), id => this.stalls.stalled(id, now), onWay)
        if (!intent) {
          // #465: a forward's text also goes once its photo has had no line for a minute, with nothing else to wake the queue.
          const stall = rows.flatMap(row => row.forwardOperationId && goingUp(row) ? this.stalls.at(row.id) ?? [] : [])
          const revokes = [...this.revokeAt.values()].map(entry => entry.at)
          if (candidates.length || stall.length || revokes.length) {
            const next = Math.min(...candidates.map(row => due(row.id)), ...stall, ...revokes)
            clearTimeout(this.wake); this.wake = setTimeout(() => this.kick(), Math.max(50, next - Date.now()))
          }
          if (flying.size) { if (!this.rerun) await turn(); continue }
          return
        }
        if (!this.eligible(intent.chatId)) { await this.store({ kind: 'finish', id: intent.id, discarded: true }); continue }
        // A first message naming its peer (text, or B548 a picture or a file) goes only into that peer's 1:1.
        if (intent.wire.peerUid && this.context().dialogs.has(intent.chatId) &&
            !this.matchesDirect({ chatId: intent.chatId, peerUid: intent.wire.peerUid })) {
          await this.store({ kind: 'state', id: intent.id, state: 'failed', reason: 'CONFLICT' }); continue
        }
        // C ⓔ: a forward job's originals, read again when its first copy goes and after each part of it. Sends on their way go
        // on meanwhile (#427), and one of them may have been told to wait: looked at anew then.
        if (intent.forwardOperationId && (intent.state === 'queued' || intent.state === 'uploading') && await this.forwardOriginGone(intent.forwardOperationId, signal)) continue
        if (!this.active(signal)) return
        if (rest || failed || Date.now() < this.holdUntil) continue
        if (intent.state === 'uploading') { this.startUpload(intent, signal); continue }
        // Five of a room go at once (#427), so a lost line leaves up to five in doubt: looked up together, what is not there goes again right behind each other.
        const beside = intent.state !== 'uncertain' ? [] : rows.filter(row => row.chatId === intent.chatId && row.sequence > intent.sequence && row.state === 'uncertain' &&
          this.resumable(row) && !this.busy.has(row.id)).slice(0, inRoomAtOnce - 1), taken = [intent, ...beside]
        for (const row of taken) this.busy.set(row.id, row.chatId)
        void this.publish()
        if (intent.state === 'queued') { this.onWay.add(intent.id); this.sentAt.push(now) }
        const one: Promise<void> = this.step(intent, signal, now, beside).then(left => { if (!left) rest = true },
          (error: unknown) => { failure = error; failed = true })
          .finally(() => { for (const row of taken) this.busy.delete(row.id); this.onWay.delete(intent.id); flying.delete(one); void this.publish() })
        flying.add(one)
      }
    } finally { await Promise.all(flying) }
    if (failed) throw failure
  }
  // #427: right behind its room's messages on their way — all of them sends, all before it, none making the room (a person's first message), fewer
  // than five. One told to go again while a later one is still out waits for that one's answer.
  private follows(row: StoredIntent, rows: StoredIntent[]): boolean {
    if (row.state !== 'queued') return false
    const ahead = [...this.busy].filter(([, chatId]) => chatId === row.chatId).map(([id]) => id)
    return ahead.length < inRoomAtOnce && ahead.every(id => {
      const earlier = rows.find(other => other.id === id)
      return this.onWay.has(id) && (!earlier || (earlier.sequence < row.sequence && !earlier.wire.peerUid))
    })
  }
  // A send that never left takes back its time of the last minute — its own, not one another room's send put there since.
  private unsent(at: number): void { const index = this.sentAt.lastIndexOf(at); if (index >= 0) this.sentAt.splice(index, 1) }
  // One message's next step: looked up, put back for its upload, or sent and its answer written. false: it never left.
  // at: when its send's time was counted.
  // beside: its room's next ones in doubt, looked up with it.
  private async step(intent: StoredIntent, signal: AbortSignal, at: number, beside: StoredIntent[] = []): Promise<boolean> {
    if (intent.state === 'upload-failed') {
      await this.store({ kind: 'state', id: intent.id, state: 'uploading', reason: '' })
    } else if (intent.state === 'uncertain') {
      await Promise.all([intent, ...beside].map(row => this.settleDoubt(row, signal)))
    } else {
      if (!await this.store<boolean>({ kind: 'claim', id: intent.id })) return true
      // Review ③: cancelled between the pick and the claim — not sent. #553: nor emitted, so the worker drops the row and
      // its sent time rather than keeping it for a revoke.
      if (this.cancelled.has(intent.id)) { this.unsent(at); await this.store({ kind: 'cancel', id: intent.id, unemitted: true }); return true }
      if (!this.active(signal) || !this.eligible(intent.chatId)) {
        await this.store({ kind: 'release-unemitted', id: intent.id })
        return true
      }
      try {
        if (intent.queued) {
          // Uploaded: into the server's queue instead of the chat (contract attach-schedule «쓰기»), under the message's
          // id. Not a chat message, so nothing is kept as sent. The queue refusing a second create (9) means the first
          // landed; a refusal or a time already past fails the row; anything else waits and writes the same id again.
          const outcome = this.queueAttachment ? await this.queueAttachment(intent).then(() => 'queued' as const, (error: unknown) => {
            const failure = error as { code?: unknown; uncertain?: unknown; queueRefusal?: unknown }
            // No connection or no reader yet: the only wait.
            if (error instanceof NotEmitted) return 'wait' as const
            if (typeof failure?.queueRefusal === 'string') return failure.queueRefusal
            // Review 10:1x (#6): a create refused because the document exists (9, or 6) — the first landed.
            if (failure?.code === 9 || failure?.code === 6) return 'queued' as const
            // Review 10:1x (#9), as a queued text whose answer was lost (DeferredMessages.submit → 'unknown'): not tried again
            // by itself, round and round — the row waits for the person, whose «다시 시도» reads the queue first. Self-review
            // #5 stands: a lost answer or a token not had (code 0) is not «refused».
            if (failure?.uncertain === true || typeof failure?.code !== 'number' || failure.code === 0) return 'QUEUE_UNKNOWN'
            return 'QUEUE_REFUSED'
          }) : 'wait' as const
          if (!this.active(signal)) return true
          if (outcome === 'queued') { this.retryAt.delete(intent.id); await this.store({ kind: 'finish', id: intent.id, discarded: true }) }
          // #427 (2-18 merge): a wait is a line that takes nothing, as NotEmitted — the loop rests two seconds.
          else if (outcome === 'wait') { this.unsent(at); await this.store({ kind: 'release-unemitted', id: intent.id }); return false }
          else await this.store({ kind: 'state', id: intent.id, state: 'failed', reason: outcome })
          return true
        }
        await this.auth.sender.send(sentWire(intent.wire), signal)
        if (!this.active(signal)) return true
        this.takenSinceWait++; this.retryAt.delete(intent.id)
        if (!this.cancelled.has(intent.id)) this.keepSent(intent)
        await this.store({ kind: 'finish', id: intent.id, discarded: false })
      } catch (error) {
        if (error instanceof NotEmitted) {
          this.unsent(at)
          await this.store({ kind: 'release-unemitted', id: intent.id })
          return false
        }
        if (!this.active(signal)) return true
        // #427: the one before it was not taken, so nothing of this one was stored: it goes again behind whatever comes of that one, not a failed try.
        if (error instanceof ServerRejection && error.reason === afterNotAccepted) { await this.store({ kind: 'release-unemitted', id: intent.id }); return true }
        if (error instanceof ServerRejection && error.reason === suspendedRejection) {
          // Review 11-22 22:5x (Android Q71, tgnet FLOOD_WAIT): the server refused before it stored anything, so the
          // message goes back to the queue as it was and every room waits for the suspension's end and a second more.
          await this.store({ kind: 'release-unemitted', id: intent.id })
          // No other room's goes while its end is being asked.
          this.holdUntil = Infinity
          try { await this.suspension?.refresh(signal) } finally { this.holdUntil = Date.now() + (this.suspension?.resumeDelay() ?? 2000) }
          return true
        }
        if (error instanceof ServerRejection && error.reason === revokedRejection) {
          // F-ST-003: the id was deleted on the server; sending it again would only be refused again (it was put back
          // in the queue after every refusal before, a minute apart at most, without end).
          this.retryAt.delete(intent.id)
          await this.store({ kind: 'finish', id: intent.id, discarded: true })
        } else if (error instanceof ServerRejection && sendRefusalFinal(error.reason)) {
          if (!await this.movedToPairDialog(intent, error))
            await this.store({ kind: 'state', id: intent.id, state: 'failed', reason: storedRejection(error.reason, error.until) })
          if (stickerReferenceRefusals.has(error.reason) && intent.wire.type === 'sticker' && intent.wire.stickerId && intent.wire.stickerKind) {
            this.stickerRefused?.(intent.chatId, intent.id, error.reason, { id: intent.wire.stickerId, kind: intent.wire.stickerKind, ...(intent.wire.stickerSetId ? { setId: intent.wire.stickerSetId } : {}) })
          }
        } else if (error instanceof FloodWaited) {
          // Review 11-23 10:3x (O3, send priority): the socket or the callable said how long to wait and stored nothing
          // (server plan ≈1-05 §7-1): the copy goes back to the queue as it was and comes up again after that time under
          // its id, not counted as a failed try (tdesktop sendAt, mtproto/mtp_instance.cpp:1625-1634). The bucket is the
          // account's, so no message goes before then (floodUntil); look-ups and uploads go on, and at the slot a
          // written message is chosen before a forward's copies (nextIntent).
          await this.store({ kind: 'release-unemitted', id: intent.id })
          this.retryAt.set(intent.id, { at: Date.now() + error.waitMs, attempts: this.retryAt.get(intent.id)?.attempts ?? 0 })
          this.told.set(intent.id, this.retryAt.get(intent.id)!.at)
          this.floodUntil = Math.max(this.floodUntil, Date.now() + error.waitMs); this.takenSinceWait = 0
        } else {
          this.backoff(intent.id)
          await this.store({ kind: 'state', id: intent.id, state: 'uncertain', reason: 'ack-pending' })
        }
      }
    }
    return true
  }
  // Review 12-22 23:5x ④ (#551): the revokes of cancelled sends that went out run beside the queue, as uploads do — one at a
  // time, each after its own wait — so a slow read or write of one holds no room's sends. One ends when it is done, or
  // after three refusals of its read or its write (revokeGivesUp); a lost connection tries again later, never ending it.
  private startRevokes(signal: AbortSignal): void {
    if (this.revokeTask) { this.revokeAgain = true; return }
    const task: Promise<void> = (async () => {
      do { this.revokeAgain = false; await this.revokeDue(signal) } while (this.revokeAgain && this.active(signal))
    })().catch(() => { /* store failures are reported by store() */ }).finally(() => { if (this.revokeTask === task) this.revokeTask = null })
    this.revokeTask = task
  }
  private async revokeDue(signal: AbortSignal): Promise<void> {
    const revoking = await this.store<{ id: string; chatId: string }[]>({ kind: 'revoke-list' })
    if (!this.active(signal)) return
    for (const id of [...this.revokeAt.keys()]) if (!revoking.some(row => row.id === id)) this.revokeAt.delete(id)
    for (const row of revoking) {
      if ((this.revokeAt.get(row.id)?.at ?? 0) > Date.now()) continue
      const reader = this.context().reader
      if (!reader) break
      try {
        // A room gone from the account's list (left, or removed from it) has nothing left to take back from here; one it
        // may no longer write in is still its own message to take back. The drain runs only once the list is read.
        if (this.context().dialogs.has(row.chatId) || this.pending.has(row.chatId)) await revokeCancelledSend(reader, row.chatId, row.id, this.uid, signal)
        await this.store({ kind: 'revoke-done', id: row.id })
        this.revokeAt.delete(row.id)
      } catch (error) {
        if (!this.active(signal)) return
        const attempts = (this.revokeAt.get(row.id)?.attempts ?? 0) + 1
        if (revokeGivesUp(error, attempts)) { await this.store({ kind: 'revoke-done', id: row.id }); this.revokeAt.delete(row.id); continue }
        this.revokeAt.set(row.id, { at: Date.now() + Math.min(60000, 2000 * 2 ** (Math.min(6, attempts) - 1)), attempts })
      }
      if (!this.active(signal)) return
    }
    const next = Math.min(...[...this.revokeAt.values()].map(entry => entry.at))
    if (Number.isFinite(next)) { clearTimeout(this.revokeWake); this.revokeWake = setTimeout(() => { if (this.active(signal)) this.startRevokes(signal) }, Math.max(50, next - Date.now())) }
  }
  // The upload goes up on its own; when it is done — ready, failed or let go — the queue looks again. #489: up to three
  // at once, each apart (maxUploadsAtOnce); the queue goes on looking for the next while they go.
  private startUpload(intent: StoredIntent, signal: AbortSignal): void {
    const entry: { abort: AbortController; chatId: string; task: Promise<void> | null; progress?: UploadProgress } = { abort: new AbortController(), chatId: intent.chatId, task: null }
    this.uploads.set(intent.id, entry); void this.publish()
    entry.task = this.upload(intent, signal, entry).catch(() => { /* store failures are reported by store() */ }).finally(() => {
      if (this.uploads.get(intent.id) !== entry) return
      this.uploads.delete(intent.id); void this.publish(); this.kick()
    })
  }
  // #399 (contracts/399-two-buckets.md §6): whether a new file goes to the bucket in Seoul (session.ts seoulUploadOn). Asked once for a send, before any of
  // its files has gone anywhere, and kept with them: going on, trying again and an album's other files end where they began.
  seoulUpload: () => Promise<boolean> = async () => false
  private async placeUpload(intent: StoredIntent): Promise<void> {
    if (intent.parts!.some(part => part.url || part.upload.session || part.upload.bucket !== undefined) || !await this.seoulUpload().catch(() => false)) return
    if (await this.store<boolean>({ kind: 'upload-place', id: intent.id })) for (const part of intent.parts!) part.upload.bucket = seoulBucket
  }
  // 2-18 -13 review: the switch read waits at most 3 s, and not past a cancel — then the send goes as a token link.
  private async chatMediaAddress(signal: AbortSignal): Promise<ChatMediaAddress> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<'token'>(resolve => {
      timer = setTimeout(() => resolve('token'), 3000)
      signal.addEventListener('abort', () => resolve('token'), { once: true })
    })
    try { return await Promise.race([this.mediaAddress().catch((): 'token' => 'token'), late]) } finally { clearTimeout(timer) }
  }
  private async upload(intent: StoredIntent, ownerSignal: AbortSignal, entry: { abort: AbortController; progress?: UploadProgress }): Promise<void> {
    if (!intent.parts?.length) throw new Error('Missing upload source descriptors')
    const abort = entry.abort, signal = AbortSignal.any([ownerSignal, abort.signal, this.auth.signal])
    let bytes: Buffer | null = null
    try {
      const total = intent.parts.reduce((sum, part) => sum + part.upload.size, 0)
      if (!this.active(signal) || !this.eligible(intent.chatId)) return
      const create = this.directCreation(intent.chatId, intent.wire), room: RoomCheck = { ready: prepareChatMedia(this.auth, this.uid, intent.chatId, signal, create), beside: !create }
      room.ready.catch(() => { /* said by the first file */ })
      // One answer for the whole send, so an album's photos are named alike; a switch that cannot be read is off. The file goes up while it is read:
      // the name is needed only once it is up.
      const address = this.chatMediaAddress(signal)
      await this.placeUpload(intent)
      let completed = 0
      for (const part of intent.parts) {
        if (!this.active(signal) || !this.eligible(intent.chatId)) return
        entry.progress = { loaded: completed, total, current: part.index + 1, count: intent.parts.length, partLoaded: 0, partTotal: part.upload.size }; void this.publish()
        const source = await this.store<Uint8Array>({ kind: 'upload-source', id: intent.id, index: part.index })
        bytes = Buffer.from(source.buffer, source.byteOffset, source.byteLength)
        if (!this.active(signal) || !this.eligible(intent.chatId)) return
        const url = await uploadAttachment(this.auth, this.uid, part.upload, bytes,
          async session => {
            if (!this.active(signal) || !this.eligible(intent.chatId)) throw new Error('Upload cancelled')
            await this.store({ kind: 'upload-session', id: intent.id, index: part.index, session })
          }, loaded => {
            this.stalls.moved(intent.id, completed + loaded, Date.now())
            if (this.active(signal)) { entry.progress = { loaded: completed + loaded, total, current: part.index + 1, count: intent.parts!.length, partLoaded: loaded, partTotal: part.upload.size }; void this.publish() }
          }, signal, Boolean(part.url), address, room)
        if (!this.active(signal) || !this.eligible(intent.chatId)) return
        await this.store({ kind: 'upload-complete', id: intent.id, index: part.index, url })
        // F2: what this device sent is here. tdesktop keeps a sent document's own file, so it is loaded in the sender's
        // bubble and opens without coming back; the account's cache keeps the bytes under the object they now are.
        mediaCacheFor(this.auth)?.write(placeOf({ bucket: uploadBucket(part.upload.bucket), path: part.upload.path }), bytes, cacheTypeOf(localMediaOf(intent)?.kind))
        completed += part.upload.size
        bytes.fill(0); bytes = null
      }
      if (!this.active(signal) || !this.eligible(intent.chatId)) return
      await this.store({ kind: 'upload-ready', id: intent.id })
      this.retryAt.delete(intent.id)
    } catch (error) {
      if (this.active(signal)) {
        // An attachment refused for the account's suspension waits for its end with the rest of the queue, as a text does (step), and goes by itself.
        const suspended = error instanceof UploadFailure && error.reason === suspendedRejection
        if (suspended) {
          // A minute, not Infinity: with nothing on its way the queue sets a timer for it (drain), and a timer cannot be that long.
          this.holdUntil = Date.now() + 60000
          try { await this.suspension?.refresh(signal) } finally { this.holdUntil = Date.now() + (this.suspension?.resumeDelay() ?? 2000) }
          if (!this.active(signal)) return
          this.retryAt.set(intent.id, { at: this.holdUntil, attempts: this.retryAt.get(intent.id)?.attempts ?? 0 })
        } else this.retryAt.set(intent.id, uploadRetryAfter(error, Date.now(), this.retryAt.get(intent.id)))
        if (suspended || (error instanceof UploadFailure && error.waitMs > 0)) this.told.set(intent.id, this.retryAt.get(intent.id)!.at)
        await this.store({ kind: 'state', id: intent.id, state: 'upload-failed', reason: suspended ? 'upload-busy' : error instanceof UploadFailure ? error.reason : 'upload-network' })
      }
    } finally { bytes?.fill(0); entry.progress = undefined }
  }
  // Looked up and not there: it goes at once, as what waited on a lost line does once there is a new one (tdesktop resendAll, session_private.cpp:2354); the server
  // takes an id once. The failed try's own wait is over and stays counted, so the next failure waits twice as long. A wait here too made each of the messages
  // in doubt (five of a room with send-after) add 4 s and more, one after another.
  private async settleDoubt(intent: StoredIntent, signal: AbortSignal): Promise<void> {
    const result = await this.reconcile(intent, signal)
    if (!this.active(signal) || (result !== 'missing' && result !== 'unavailable')) return
    const tried = this.retryAt.get(intent.id)
    if (result === 'unavailable') this.backoff(intent.id); else if (tried) tried.at = 0
    await this.store({ kind: 'state', id: intent.id, state: 'queued', reason: '' })
  }
  private async reconcile(intent: StoredIntent, signal: AbortSignal): Promise<'found' | 'missing' | 'unavailable' | 'conflict'> {
    const reader = this.context().reader
    if (!reader || !this.active(signal) || !this.eligible(intent.chatId)) return 'unavailable'
    try {
      const rows = await reader.query(`${documents}/chats/${intent.chatId}`, {
        from: [{ collectionId: 'messages' }], where: { fieldFilter: { field: { fieldPath: '__name__' }, op: 'EQUAL',
          value: { referenceValue: `${documents}/chats/${intent.chatId}/messages/${intent.id}` } } }, limit: { value: 1 }
      }, signal).catch((error: unknown): FirestoreDocument[] => { if (this.context().gone?.(intent.chatId, error)) return []; throw error })
      if (!this.active(signal) || !this.eligible(intent.chatId)) return 'unavailable'
      // #906: not among the room's messages, it may be one the server took and keeps for this account alone.
      const held = rows[0] ? null : await readHeld(reader, this.uid, intent.chatId, intent.id, signal), doc = rows[0] ?? (held && heldMessage(held, this.uid)?.doc)
      if (!this.active(signal) || !this.eligible(intent.chatId)) return 'unavailable'
      if (doc) {
        if (doc.name !== `${documents}/chats/${intent.chatId}/messages/${intent.id}` || stringField(doc.fields, 'senderId', 160) !== this.uid ||
            !textDigestMatches(intent.wire, stringField(doc.fields, 'payloadDigest', 64))) {
          await this.store({ kind: 'state', id: intent.id, state: 'failed', reason: 'CONFLICT' }); return 'conflict'
        }
        if (!this.cancelled.has(intent.id)) this.keepSent(intent)
        await this.store({ kind: 'finish', id: intent.id, discarded: false }); return 'found'
      }
      if (intent.state !== 'failed') await this.store({ kind: 'state', id: intent.id, state: 'uncertain', reason: 'not-found' })
      return 'missing'
    } catch {
      if (this.active(signal) && intent.state !== 'failed') await this.store({ kind: 'state', id: intent.id, state: 'uncertain', reason: 'lookup-failed' })
      return 'unavailable'
    }
  }
  async retry(chatId: string, id: string): Promise<void> {
    if (!this.eligible(chatId) || this.busy.has(id) || this.uploads.has(id) || this.task) throw new Error(tr('진행 중인 전송이 끝난 뒤 다시 시도해 주세요.'))
    const signal = this.generation.signal
    const task = (async () => {
      this.busy.set(id, chatId); void this.publish()
      const intent = (await this.store<StoredIntent[]>({ kind: 'list', chatId })).find(row => row.id === id)
      if (!intent || !this.active(signal)) return
      this.retryAt.delete(id)
      if (intent.state === 'upload-failed') { await this.store({ kind: 'state', id, state: 'uploading', reason: '' }); return }
      // The same durable ID is idempotent on the server, so a user resend of an
      // unconfirmed or retryable-rejected message never creates a duplicate.
      if (intent.state === 'uncertain' || (intent.state === 'failed' && retryableRejections.has(rejectionCode(intent.reason)))) {
        await this.store({ kind: 'state', id, state: 'queued', reason: '' }); return
      }
      if (intent.state !== 'queued' && intent.state !== 'uploading') throw new Error(tr('다시 전송할 수 없는 메시지입니다.'))
    })()
    this.task = task
    try { await task } finally { if (this.task === task) this.task = null; this.rerun = false; this.busy.delete(id); void this.publish(); this.kick() }
  }
  async discard(chatId: string, id: string, reviewed?: DiscussionLeaveWorkDismiss, validate: () => void = () => {}): Promise<void> {
    if (reviewed && (reviewed.kind !== 'outgoing' || reviewed.id !== id || reviewed.target.chatId !== chatId)) throw new Error(tr('정리할 전송 기록을 다시 선택해 주세요.'))
    if (!reviewed) {
      const row = (await this.store<StoredIntent[]>({ kind: 'list', chatId })).find(item => item.id === id)
      // Backlog #53 step 3: a copy still waiting in its forward job lets go there.
      if (!row) { if (await this.store<boolean>({ kind: 'forward-job-drop', chatId, id })) { void this.publish() } return }
      const plan = cancelPlan({ uploading: this.uploads.get(id)?.chatId === chatId, state: row.state })
      this.cancelled.add(id); this.retryAt.delete(id)
      if (plan.abortUpload) this.uploads.get(id)?.abort.abort()
      // Review 12-22 23:5x ③: whether it is revoked or dropped is decided in the worker, in one step with the drain's claim —
      // not from the row read above, which a claim and its send may have passed meanwhile.
      await this.store({ kind: 'cancel', id }, validate)
      void this.publish(); this.kick(); return
    }
    if (!this.queueAvailable(chatId) || this.task) throw new Error(tr('진행 중인 전송이 끝난 뒤 정리해 주세요.'))
    const signal = this.generation.signal
    const task = (async () => {
      const intent = (await this.store<StoredIntent[]>({ kind: 'list', chatId })).find(row => row.id === id)
      if (intent && this.active(signal) && this.queueAvailable(chatId)) await this.store(reviewed ? { kind: 'discussion-leave-dismiss-record', request: reviewed } : { kind: 'finish', id, discarded: true }, validate)
      else if (reviewed) throw new Error(tr('전송 기록이 변경되었습니다. 다시 확인해 주세요.'))
    })()
    this.task = task
    try { await task } finally { if (this.task === task) this.task = null; this.rerun = false; void this.publish(); this.kick() }
  }
  async close(purge: boolean): Promise<void> {
    if (this.closed) return
    this.closed = true; this.pause(); this.staging.clear(undefined, true); this.known.clear()
    for (const entry of this.sent.values()) clearTimeout(entry.timer)
    this.sent.clear(); this.shownLast = null
    await this.opening; await this.task?.catch(() => {}); await Promise.all([...this.uploads.values()].map(upload => upload.task?.catch(() => {}))); await this.revokeTask?.catch(() => {})
    if (this.repository) await this.repository.close(purge)
    this.views.clear(); this.pending.clear(); this.commentDraftsKnown.clear(); this.postDraftsKnown.clear(); this.noteDraftsKnown.clear(); this.storyComposerDraftsKnown.clear(); this.noteEditDraftsKnown.clear(); this.storyCaptionDraftsKnown.clear()
  }
}
