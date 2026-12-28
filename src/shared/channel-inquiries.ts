import { backgroundPhotoId } from './chat-background'
import { positionAt, positionMilliseconds, type ChatMessage } from './model'
import { readCovers, readCursor, type ReadCursor } from './read-receipts'
import { forwardComment, forwardSource, maxInquiryForwardTargets } from './forward'
import { identifier, object } from './validation'
import { autoDeleteSecondsValue } from './chat-auto-delete'
import { chatListPreviewText } from './chat-list-preview'
import { tr } from './i18n'

// ChannelInquiryService: one 1:1 room per channel and subscriber (channelInquiries/{channelId}_{subscriberId}).
export type InquiryRole = 'owner' | 'subscriber'
export type InquiryMessageKind = 'text' | 'image' | 'video' | 'voice' | 'file' | 'sticker' | 'location' | 'event'
// A message of this account on its way into a room, from the device's own queue (main/accounts/inquiry-sends.ts):
// 'sending' until the server accepts it, 'failed' once the server refused it, 'sent' for a minute after it went, until
// the room's own history shows it.
export interface InquirySendItem { id: string; inquiryId: string; kind: InquiryMessageKind; text: string; at: number; state: 'sending' | 'failed' | 'sent'; reason: string; busy: boolean
  // B269: its media, drawn as a chat's message on its way is (LocalOutgoing.media).
  media?: import('./delivery').LocalMedia }
// cleared (B474): this account's «나에게만» boundary covers the newest message — the row keeps its place without a line or a time.
export interface InquirySummary { id: string; peerUid: string; channelId: string; channelName: string; peerName: string; lastMessage: string; lastMessageAt: number | null; unread: number; cleared?: true; photo?: import('./group-photo').GroupPhotoImage | null }
export interface InquiryMessageItem { id: string; own: boolean; senderType: InquiryRole; kind: InquiryMessageKind; text: string; label: string; createdAt: number | null; edited: boolean
  // The message this one answers, and a few words of it, as a chat's reply carries (HistoryMessageReply).
  replyToId?: string; reply?: import('./model').ReplyPreview
  // The room's auto-delete notice, written by the server as a system message.
  system?: true
  // #626: kept for this account alone (held-messages.ts), as a chat's ChatMessage.held; nothing says so.
  held?: true
  // A photo is opened the way a chat attachment is: the version pins the document the bytes belong to.
  version: string; attachments?: import('./media').AttachmentSummary[]
  // A video's size, length and placeholder, a voice message's length and waveform - read as a chat message's.
  mediaMetadata?: import('./media-metadata').MediaMetadata; circular?: true
  // The room's reactions, kept on the message as a chat's are (setMorseMessageReaction with the inquiry).
  reactions?: import('./model').ChatMessage['reactions']
  // B263: «Forwarded from», as the server wrote it on the room's message (sendMorseInquiryMessage).
  forward?: import('./model').ForwardInfo
  // #963: an event's title and time — a room's own event, or one forwarded into it, whose words are its text.
  event?: import('./event-date').EventFields }
export interface InquiryListSnapshot { requestId: string; channelId: string; status: 'loading' | 'ready' | 'error'; items: InquirySummary[]; message: string }
export interface InquiryThreadSnapshot {
  requestId: string; inquiryId: string; channelId: string; role: InquiryRole; title: string; channelName: string
  status: 'loading' | 'ready' | 'error'; items: InquiryMessageItem[]; message: string
  // Who the room is with, for its picture at the top: the subscriber for an owner, and for a subscriber the
  // channel itself, which has no uid and whose picture the chat list already holds.
  peerUid: string
  photo?: import('./group-photo').GroupPhotoImage | null
  // «모두에게 고정»: the ids the room document keeps, newest first, as a chat keeps them.
  pinnedIds: string[]
  // The room's auto-delete policy, kept on the room document as a chat keeps its own.
  autoDeleteSeconds: number; autoDeleteMyOnly: boolean
  // «예약 전송» of this room, queued on the server (scheduledMessages with this room's inquiryId).
  scheduled: import('./deferred-send').DeferredItem[]
  // How far the other side has read what this account sent (a chat's outboxRead).
  outboxRead: import('./read-receipts').ReadCursor | null
  // Review 14:2x: this account's unread count of the room (the room document's unreadForOwner or unreadForSubscriber, as
  // the server counts it again on each read), for the ↓ button — tdesktop's sublist unreadCountValue.
  unread: number
  // Review 16:1x: this account's own read position in the room (lastReadAt · lastReadMessageId), for where the room opens.
  readTill: import('./read-receipts').ReadCursor | null
  // #626: whether the channel takes no more messages from this person. Only in its owner's room, while the switch is on and once the server has said.
  banned?: boolean
  // B493: the room was there and is gone (deleted by either side, here or elsewhere).
  gone?: true
  // Plan 2026-11-15-inquiry-older-pages: the room's window (inquiry-history.ts) — there may be older messages than it
  // holds; it does not reach the newest (new messages are not added, «최근 메시지로 이동» goes back to them).
  hasMore: boolean; newerAvailable: boolean
  // S2: the room's first unread is older than its first page — the window waits for the page around it (nothing shown or
  // read meanwhile); or it could not be read, and the room opens at its end with no bar.
  entryWait?: true; entryEnd?: true
  // Review 08:1x (reports/desktop/2026-11-16-around-fail.md §3): opened at its end because its first unread could not be
  // read, the room reads nothing — the unread above the window were never shown — until the person goes down to its end
  // or sends (a chat's B617 hold). 'network': the read met no network, and it is read again once the room is live again
  // (a chat's #5-D EntryWait); the room says so. 'other': not found, or let go — no retry, nothing said.
  // Review 11:1x ②: 'waiting' — the read around the first unread is still under way after inquiryEntryHoldMs; the room
  // shows its end meanwhile, its reading held, saying nothing (a chat's 15 s tail, history-widget.tsx:316).
  // Review 10:5x D-2: 'failed' — the read was refused for another reason (data, permission, index); the room says the unread
  // could not be loaded and does not read around again.
  entryHeld?: 'network' | 'failed' | 'other' | 'waiting'
  // Review 08:1x: the first unread that read found once the room was live again — the room stands at it under its bar
  // (seq: each finding).
  // Review 12:1x P2: `read` — no message from the other side was found after the read position (this side's own fill the
  // pages read); the room stands at its read position, with no bar, as tdesktop's sublist opens around its inbox read till.
  entryFound?: { id: string; seq: number; read?: true }
  // Review 14:4x: the room's own search, and the message a result opened (seq: each opening, so the same one again
  // stands there again).
  search?: import('./search').SearchSnapshot
  focus?: { id: string; seq: number }
}
export interface ChannelInquiriesSnapshot { list: InquiryListSnapshot | null; thread: InquiryThreadSnapshot | null }
export interface InquiryListRequest { requestId: string; channelId: string }
export interface InquiryThreadRequest { requestId: string; inquiryId: string }
// silent: «무음 전송» (review 12:3x; iOS ChannelInquiryChatView onSilent), present only when set — on the sends that carry it.
export interface InquiryTargetRequest extends InquiryThreadRequest { messageId: string; silent?: true }
// `base`: an edit's, the words the person saw when they began (contracts/414-edit-command.md §0-1).
export interface InquiryTextRequest extends InquiryTargetRequest { text: string; base?: string }
// Server canonicalMessage and the messages update rule: text up to 30,000 characters.
export const maxInquiryText = 30000

function keys(value: Record<string, unknown>, allowed: string[]): void {
  if (Object.keys(value).some(key => !allowed.includes(key))) throw new Error(tr('문의를 다시 열어 주세요.'))
}
export function inquiryIdentifier(raw: unknown): string {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{3,330}$/.test(raw) || !raw.includes('_')) throw new Error(tr('문의를 다시 선택해 주세요.'))
  return raw
}
export function inquiryText(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > maxInquiryText || raw.startsWith('__TALKY_AUTODEL__:') || raw.startsWith('__deleted__:')) throw new Error(tr('메시지 내용을 확인해 주세요.'))
  return raw
}
export function inquiryListRequest(raw: unknown): InquiryListRequest {
  const value = object(raw); keys(value, ['requestId', 'channelId'])
  return { requestId: backgroundPhotoId(value.requestId), channelId: identifier(value.channelId) }
}
export function inquiryThreadRequest(raw: unknown): InquiryThreadRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId'])
  return { requestId: backgroundPhotoId(value.requestId), inquiryId: inquiryIdentifier(value.inquiryId) }
}
// B618: what an open inquiry room's window shows — the lowest message from the other side on screen in the focused window
// (null: none) and whether the room is at its end. The room is read to that message, and to the newest only at its end.
// Review 08:1x: `person` — said for the person's own input (wheel, key, drag) while the room holds its reading
// (entryHeld): at its end it lets the hold go; elsewhere the room has moved, and its first unread is not read again.
export interface InquiryReadView { seenId: string | null; atBottom: boolean; person?: true }
export function inquiryReadView(raw: unknown): InquiryReadView {
  const value = object(raw); keys(value, ['seenId', 'atBottom', 'person'])
  if (typeof value.atBottom !== 'boolean' || (value.person !== undefined && value.person !== true)) throw new Error(tr('문의 화면 상태를 확인할 수 없습니다.'))
  return { seenId: value.seenId === null ? null : identifier(value.seenId), atBottom: value.atBottom, ...(value.person ? { person: true as const } : {}) }
}
export function inquiryTargetRequest(raw: unknown): InquiryTargetRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId'])
  return { ...inquiryThreadRequest({ requestId: value.requestId, inquiryId: value.inquiryId }), messageId: identifier(value.messageId) }
}
export interface InquiryReactionRequest extends InquiryTargetRequest { reactions: string[] }
export function inquiryReactionRequest(raw: unknown): InquiryReactionRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'reactions'])
  const reactions = value.reactions
  if (!Array.isArray(reactions) || reactions.length > 20 || reactions.some(emoji => typeof emoji !== 'string' || !emoji.length || emoji.length > 32)) throw new Error(tr('반응은 20개까지 선택할 수 있습니다.'))
  return { ...inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId }), reactions: [...new Set(reactions as string[])].sort() }
}
export function inquiryPinRequest(raw: unknown): InquiryTargetRequest & { pinned: boolean } {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'pinned'])
  if (typeof value.pinned !== 'boolean') throw new Error(tr('고정할지 여부를 확인해 주세요.'))
  return { ...inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId }), pinned: value.pinned }
}
// The room's policy: one of the durations the server accepts.
export interface InquiryAutoDeleteRequest extends InquiryThreadRequest { seconds: number }
export function inquiryAutoDeleteRequest(raw: unknown): InquiryAutoDeleteRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'seconds'])
  if (typeof value.seconds !== 'number' || autoDeleteSecondsValue(value.seconds) !== value.seconds) throw new Error(tr('자동 삭제 시간을 다시 선택해 주세요.'))
  return { ...inquiryThreadRequest({ requestId: value.requestId, inquiryId: value.inquiryId }), seconds: value.seconds }
}
export function inquiryEditRequest(raw: unknown): InquiryTextRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'text', 'base'])
  if (value.base !== undefined && (typeof value.base !== 'string' || value.base.length > 100000)) throw new Error(tr('메시지 내용을 확인해 주세요.'))
  return { ...inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId }), text: inquiryText(value.text), ...(value.base === undefined ? {} : { base: value.base }) }
}
// The message a send answers: one of the same room, named as the client names every message.
export function inquiryReplyTo(raw: unknown): { replyToId?: string } {
  if (raw === undefined || raw === null) return {}
  return { replyToId: identifier(raw) }
}
// A room this account may forward into: one row of the «전달» sheet beside the chats.
export interface InquiryForwardRoom { inquiryId: string; channelId: string; title: string; role: InquiryRole }
// #837: the rooms a forward did not reach, and why the first of them was not.
export interface InquiryForwardOutcome { failed: string[]; message: string }
export interface InquiryForwardRequest { id: string; source: import('./forward').ForwardSource; inquiryIds: string[]; comment?: string }
export function inquiryForwardRequest(raw: unknown): InquiryForwardRequest {
  const value = object(raw); keys(value, ['id', 'source', 'inquiryIds', 'comment'])
  if (!Array.isArray(value.inquiryIds) || !value.inquiryIds.length || value.inquiryIds.length > maxInquiryForwardTargets) throw new Error(tr('전달할 대화를 {0}개 이내로 선택해 주세요.', [maxInquiryForwardTargets]))
  const inquiryIds = value.inquiryIds.map(inquiryIdentifier)
  if (new Set(inquiryIds).size !== inquiryIds.length) throw new Error(tr('전달할 다른 대화를 확인해 주세요.'))
  const source = forwardSource(value.source)
  if (inquiryIds.includes(inquiryOfQueueChatId(source.chatId))) throw new Error(tr('전달할 다른 대화를 확인해 주세요.'))
  return { id: identifier(value.id), source, inquiryIds, ...forwardComment(value.comment) }
}

// A room's message in the shape every message view — and the forward machinery — already speaks. A room is read by
// both of its participants as it arrives, so a message of it is as readable as a chat's (readEligible).
export function inquiryChatMessage(item: InquiryMessageItem, inquiryId: string): ChatMessage {
  const media = Boolean(item.attachments?.length) && item.kind !== 'text'
  const plain = !media && item.kind !== 'text'
  return { id: item.id, chatId: inquiryId, senderId: item.own ? 'me' : 'peer', kind: plain ? 'text' : item.kind,
    text: item.kind === 'text' ? item.text : plain ? [item.label, item.text].filter(Boolean).join('\n') : '', caption: media ? item.text : '',
    attachments: item.attachments, mediaMetadata: item.mediaMetadata ?? null, circular: item.circular ?? false, position: positionAt(item.createdAt ?? 0, item.id), version: item.version,
    ...(item.replyToId ? { replyToId: item.replyToId } : {}), ...(item.reply ? { reply: item.reply } : {}), ...(item.forward ? { forward: item.forward } : {}), ...(item.event ? { event: item.event } : {}),
    serverConfirmed: true, encrypted: false, silent: false, state: 'sent', readEligible: true, edited: item.edited, system: item.system === true, reactions: item.reactions ?? [], ...(item.held ? { held: true } : {}) } as ChatMessage
}
// The tick of one of this account's own. A room is read up to a place, so one kept for this account alone, which the other side does not have, is left out
// of it (#626 §11 ㉢): it has one check, whatever the other side reads after it.
export function inquiryReadMark(item: InquiryMessageItem, outboxRead: ReadCursor | null): 'read' | 'sent' {
  return item.own && !item.system && !item.held && readCovers(outboxRead, readCursor(positionAt(item.createdAt ?? 0, item.id))) ? 'read' : 'sent'
}

// #444: to the person who asked, whoever reacts on the channel's side is the channel — its name and picture, never the
// operator's own (tdesktop: a channel's side of a direct-messages room is the channel itself, history_item_helpers.cpp:747-755).
export function channelReactors(reactions: ChatMessage['reactions'], me: string, channel: { id: string; name: string; photo: string | null }): ChatMessage['reactions'] {
  return reactions.map(reaction => reaction.users ? { ...reaction, users: reaction.users.map(user => user.uid === me ? user
    : { uid: user.uid, name: channel.name, channel: { id: channel.id, photo: channel.photo } }) } : reaction)
}

// «예약 전송» in an inquiry room. The queue document names the room, and its chatId is the client's
// id of that room, which firestore.rules requires: chatId == 'sub_inq_' + inquiryId.
export const inquiryQueueChatId = (inquiryId: string): string => `sub_inq_${inquiryId}`

// An inquiry room's list line as the server writes it (functions morse-message-preview.js lastMessagePreview): a text
// as written, every other kind as an English label, shown here with the words the history uses for the same kinds
// (history/message.tsx), as Telegram names a kind in the chat list (lng_in_dlg_photo, lng_in_dlg_audio ...). A line
// written before the server described media is a storage URL, shown as a photo. Only an inquiry's line comes here:
// in a chat's line a text that reads "Event" is someone's own word.
// The address is read rather than matched: a written `https://…googleapis.com:443/…` is the same
// address, and a pattern anchored on the «.com/» after the host does not see it, which would put the
// whole storage address in the room's line. `new URL()` normalises the default port away, and an
// address it cannot read is simply not one.
function storageAddress(raw: string): boolean {
  try { const url = new URL(raw); return url.protocol === 'https:' && url.hostname === 'firebasestorage.googleapis.com' } catch { return false }
}
export function inquiryPreviewText(raw: string): string {
  switch (raw) {
    case '📷 Photo': return tr('사진')
    case '🎬 Video': return tr('동영상')
    case '📹 Video message': return tr('영상 메시지')
    case '🎤 Voice message': return tr('음성 메시지')
    case '📎 File': return tr('파일')
    case 'Sticker': return tr('스티커')
    case 'Location': return tr('위치')
    case 'Event': return tr('일정')
    // A line another client wrote carries its own language's label, told apart by the picture it
    // starts with, as a chat's line is (chat-list-preview.ts).
    default: return storageAddress(raw) ? tr('사진') : chatListPreviewText(raw)
  }
}
// The room a client id names, if it names one. A forward out of a room carries the room this way, so nothing
// mistakes it for a chat of the same name.
export function inquiryOfQueueChatId(chatId: unknown): string {
  const raw = typeof chatId === 'string' && chatId.startsWith('sub_inq_') ? chatId.slice('sub_inq_'.length) : ''
  return raw ? inquiryIdentifier(raw) : ''
}
// B263 §2-1: the original a forward names to the server — an inquiry room by its id when the queue names it by its
// client id (sub_inq_<id>), a chat otherwise.
export function forwardWireSource(source: { chatId: string; messageId: string }): import('./model').ForwardWireSource {
  const inquiry = inquiryOfQueueChatId(source.chatId)
  return inquiry ? { kind: 'inquiry', roomId: inquiry, messageId: source.messageId } : { kind: 'chat', roomId: source.chatId, messageId: source.messageId }
}
export interface InquiryScheduleRequest extends InquiryTextRequest { scheduledAt: number; silent?: true }
export function inquiryScheduleRequest(raw: unknown): InquiryScheduleRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'text', 'scheduledAt', 'silent'])
  if (typeof value.scheduledAt !== 'number' || !Number.isSafeInteger(value.scheduledAt)) throw new Error(tr('예약 시간을 다시 선택해 주세요.'))
  return { ...inquirySendRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId, text: value.text }), scheduledAt: value.scheduledAt, ...inquirySilent(value.silent) }
}
// ChannelInquiryService.sendMessage uses UUID().uuidString as the client message id.
const clientMessageId = /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/
// A send's «무음 전송»: true or left out; anything else is refused.
function inquirySilent(value: unknown): { silent?: true } {
  if (value !== undefined && typeof value !== 'boolean') throw new Error(tr('보내는 방식을 다시 선택해 주세요.'))
  return value === true ? { silent: true } : {}
}
// A sticker into a room: its target and whether it goes silently.
export function inquiryStickerRequest(raw: unknown): InquiryTargetRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'silent'])
  return { ...inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId }), ...inquirySilent(value.silent) }
}
export function inquirySendRequest(raw: unknown): InquiryTextRequest & { replyToId?: string } {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'text', 'replyToId', 'silent'])
  const request = inquiryEditRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId, text: value.text })
  if (!clientMessageId.test(request.messageId)) throw new Error(tr('메시지를 다시 보내 주세요.'))
  return { ...request, ...inquiryReplyTo(value.replyToId), ...inquirySilent(value.silent) }
}

// ChatListView merges inquiry rooms into the chat list (MorseListStorageChatId): a subscriber sees
// one row per inquiry, an owner one folder row per channel holding that channel's rooms.
export type InquiryRowKind = 'subscriber' | 'ownerFolder'
export interface InquiryRow {
  id: string
  kind: InquiryRowKind
  channelId: string
  // The room to open for a subscriber row; an owner row opens that channel's list instead.
  inquiryId: string | null
  title: string
  preview: string
  lastMessageAt: number | null
  // B474: the line shown is an emptied one (DialogSummary.topCleared): no time is drawn; the row still sorts by lastMessageAt.
  cleared?: true
  unread: number
  rooms: number
  photo?: import('./group-photo').GroupPhotoImage | null
}
export const subscriberRowId = (inquiryId: string): string => `sub_inq_${inquiryId}`
export const ownerRowId = (channelId: string): string => `own_inq_${channelId}`
// Decide-73 Q7: the muted rows the window hands to main — row ids only, bounded.
export function inquiryMuteIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > 2000) throw new Error('Invalid inquiry mute rows')
  return raw.map(id => {
    if (typeof id !== 'string' || !/^(?:sub|own)_inq_[A-Za-z0-9_-]{1,400}$/.test(id)) throw new Error('Invalid inquiry mute rows')
    return id
  })
}

// The discussion group the server makes for every channel (onChannelCreatedEnsureDiscussion), named after it.
export const discussionChatPrefix = 'channel_discuss_'
// iOS AppState.shouldHideChannelDiscussionOnMainList: «소유자 메인 목록에 토론 그룹을 넣지 않음 — own_inq_* 한 줄만».
// The discussion group of a channel this account owns is not a row of its own; the channel's one row stands for
// it. The server writes that group with createdBy = the channel's owner and refuses any other identity, so the
// room says whose channel it belongs to without the channel list being read.
export function ownedChannelDiscussion(dialog: Pick<import('./model').DialogSummary, 'id' | 'kind' | 'discussion' | 'channelId' | 'createdBy'>, uid: string): string {
  if (!uid || dialog.kind !== 'group' || dialog.createdBy !== uid) return ''
  const named = dialog.id.startsWith(discussionChatPrefix) ? dialog.id.slice(discussionChatPrefix.length) : ''
  if (!dialog.discussion && !named) return ''
  return dialog.channelId || named
}

// The chats whose unread messages the app's number counts: a chat put away counts nothing there (app-badge.ts), and nor does the discussion room of
// this account's own channel once the channel's row, which stands for it, is put away.
export function countedDialogs<Dialog extends Pick<import('./model').DialogSummary, 'id' | 'kind' | 'discussion' | 'channelId' | 'createdBy'>>(dialogs: Dialog[], uid: string, putAway: (rowId: string) => boolean): Dialog[] {
  return dialogs.filter(dialog => { const channelId = ownedChannelDiscussion(dialog, uid); return !channelId || !putAway(ownerRowId(channelId)) })
}

// What a channel's own discussion room adds to its row.
export interface DiscussionFold { channelId: string; title: string; preview: string; at: number | null; cleared?: true; unread: number }
export function ownDiscussions(dialogs: readonly import('./model').DialogSummary[], uid: string, unreadOf: (dialog: import('./model').DialogSummary) => number): DiscussionFold[] {
  return dialogs.flatMap(dialog => {
    const channelId = dialog.archived ? '' : ownedChannelDiscussion(dialog, uid)
    return channelId ? [{ channelId, title: dialog.title, preview: dialog.preview, at: dialog.top ? positionMilliseconds(dialog.top) : null, ...(dialog.topCleared ? { cleared: true as const } : {}), unread: unreadOf(dialog) }] : []
  })
}
// iOS MorseChatListDialogProvider.buildOwnerChat: the channel's row counts the discussion room's unread messages
// as well as its inquiries', and shows the discussion's newest message when that is the newer of the two. A
// channel whose rooms have no inquiries at all still has its row (ownerInquirySummariesMerged).
export function foldOwnedDiscussions(rows: readonly InquiryRow[], discussions: readonly DiscussionFold[]): InquiryRow[] {
  if (!discussions.length) return [...rows]
  const folded = rows.map(row => ({ ...row }))
  const byChannel = new Map(folded.filter(row => row.kind === 'ownerFolder').map(row => [row.channelId, row]))
  for (const discussion of discussions) {
    const row = byChannel.get(discussion.channelId)
    if (!row) {
      folded.push({ id: ownerRowId(discussion.channelId), kind: 'ownerFolder', channelId: discussion.channelId, inquiryId: null,
        title: discussion.title, preview: discussion.preview, lastMessageAt: discussion.at, ...(discussion.cleared ? { cleared: true as const } : {}), unread: discussion.unread, rooms: 0 })
      continue
    }
    row.unread += discussion.unread
    if (discussion.at !== null && (row.lastMessageAt === null || discussion.at > row.lastMessageAt)) {
      row.lastMessageAt = discussion.at; row.preview = discussion.preview
      if (discussion.cleared) row.cleared = true; else delete row.cleared
    }
  }
  return folded.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

// «연락처에 추가» for the person on the other side of a room. Who that is comes from the room this account
// has open, never from the window: the request only names which room and which person it means.
export interface InquiryContactRequest { id: string; inquiryId: string; uid: string }
export function inquiryContactRequest(raw: unknown): InquiryContactRequest {
  const value = object(raw); keys(value, ['id', 'inquiryId', 'uid'])
  return { id: identifier(value.id), inquiryId: inquiryIdentifier(value.inquiryId), uid: identifier(value.uid) }
}

// A photo send: the picked bytes are re-encoded to JPEG, so storage.rules isValidImage (under 10 MB,
// image/*) holds, and the caption travels as imageCaption like ChannelInquiryChatView does.
export const maxInquiryPhotoBytes = 10 * 1024 * 1024
export const maxInquiryCaption = 3000
// A voice message recorded for an inquiry, as ChannelInquiryChatView.uploadAndSendVoice sends one: whole
// seconds (at least 1) and the 36 levels MorseVoiceRecordingSession keeps, each between 0 and 1.
export interface InquiryVoiceRequest extends InquiryTargetRequest { duration: number; waveform: number[]; captureId: string; sha256: string; replyToId?: string }
// The microphone grant a recording holds, named by the recording's own id and its room.
export interface InquiryVoiceTarget extends InquiryThreadRequest { captureId: string }
export function inquiryVoiceTarget(raw: unknown): InquiryVoiceTarget {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'captureId'])
  return { ...inquiryThreadRequest({ requestId: value.requestId, inquiryId: value.inquiryId }), captureId: backgroundPhotoId(value.captureId) }
}
export function inquiryVoiceRequest(raw: unknown): InquiryVoiceRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'duration', 'waveform', 'captureId', 'sha256', 'replyToId', 'silent'])
  const target = inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId })
  if (!clientMessageId.test(target.messageId)) throw new Error(tr('음성 메시지를 다시 보내 주세요.'))
  if (typeof value.duration !== 'number' || !Number.isFinite(value.duration) || value.duration < .5 || value.duration > 61) throw new Error(tr('0.5초에서 60초 사이의 음성만 보낼 수 있습니다.'))
  if (!Array.isArray(value.waveform) || !value.waveform.length || value.waveform.length > 64 ||
      value.waveform.some(level => typeof level !== 'number' || !Number.isFinite(level) || level < 0 || level > 1)) throw new Error(tr('음성 파형을 확인할 수 없습니다.'))
  if (typeof value.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.sha256)) throw new Error(tr('녹음을 보내지 못했어요. 다시 녹음해 주세요.'))
  return { ...target, duration: value.duration, waveform: [...value.waveform as number[]], captureId: backgroundPhotoId(value.captureId), sha256: value.sha256, ...inquiryReplyTo(value.replyToId), ...inquirySilent(value.silent) }
}

// A video or file picked for an inquiry (ChannelInquiryChatView also sends these), staged in the main process.
export type InquiryAttachmentMode = 'video' | 'file'
export interface InquiryAttachmentRequest extends InquiryTargetRequest { draftId: string; itemId: string; caption: string; replyToId?: string }
export function inquiryAttachmentRequest(raw: unknown): InquiryAttachmentRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'draftId', 'itemId', 'caption', 'replyToId', 'silent'])
  const target = inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId })
  if (!clientMessageId.test(target.messageId)) throw new Error(tr('첨부를 다시 보내 주세요.'))
  if (typeof value.caption !== 'string' || value.caption.length > maxInquiryCaption) throw new Error(tr('설명을 확인해 주세요.'))
  return { ...target, draftId: identifier(value.draftId), itemId: identifier(value.itemId), caption: value.caption.trim(), ...inquiryReplyTo(value.replyToId), ...inquirySilent(value.silent) }
}
export interface InquiryPhotoRequest extends InquiryTargetRequest { caption: string; replyToId?: string }
export function inquiryPhotoRequest(raw: unknown): InquiryPhotoRequest {
  const value = object(raw); keys(value, ['requestId', 'inquiryId', 'messageId', 'caption', 'replyToId', 'silent'])
  const target = inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId })
  if (!clientMessageId.test(target.messageId)) throw new Error(tr('사진을 다시 보내 주세요.'))
  if (typeof value.caption !== 'string' || value.caption.length > maxInquiryCaption) throw new Error(tr('사진 설명을 확인해 주세요.'))
  return { ...target, caption: value.caption, ...inquiryReplyTo(value.replyToId), ...inquirySilent(value.silent) }
}
