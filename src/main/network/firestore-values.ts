import { autoDeleteSecondsValue } from '../../shared/chat-auto-delete'
import { autoDeleteNoticeText, autoDeleteWirePrefix, type AutoDeleteNotice } from '../../shared/auto-delete-notice'
import { chatListPreviewText } from '../../shared/chat-list-preview'
import { memberServiceKinds, memberServiceText, type MemberServiceEvent, type MemberServiceKind } from '../../shared/member-service'
import { messageStorySource } from './message-story-source'
import type { ChatMessage, DialogSummary, ForwardInfo, MessagePoll, MessagePosition } from '../../shared/model'
import { forwardInfoFrom } from '../../shared/forward'
import { positionMilliseconds, wholeMilliseconds, withinCutoff } from '../../shared/model'
import { identifier, object } from '../../shared/validation'
import { idleReadSync, outboxReadTill, readCursor } from '../../shared/read-receipts'
import { mediaCaption, mediaResources } from '../media/media-document'
import { channelPostCardMetadata, messageMediaMetadata } from '../media/message-media-metadata'
import { tr } from '../../shared/i18n'
import { systemNoticeText, systemNoticeUid, type SystemNotice } from '../../shared/system-notices'

export type WireObject = Record<string, unknown>
export interface FirestoreDocument { name: string; fields: Record<string, WireObject>; updateTime?: WireObject }
// noticeless: an official notice chat with no notice left (B154 §2-3) — the server's refreshMorseChatAfterDelete and
// clearRoomHistory leave lastMessage '' and take lastSystemEvent away (morse-message-projections.js:49,
// morse-history-clear.js:102-104); the next notice writes both again.
// topExpiresAt (B163 ④): when the message the row shows is to be deleted (lastMessageDeleteAt, ms) — the row stops
// showing it then, before the server's line follows.
export interface ReadDialog { summary: DialogSummary; cutoff: MessagePosition | null; participantNames: Record<string, string>; accountUid: string; noticeless?: boolean; topExpiresAt?: number
  // B440a: the room's newest line is a member service line (lastSystemEvent); its words are drawn again once contact
  // names are known (session.ts applyNames).
  memberEvent?: MemberServiceEvent
  // B509: a 1:1 or secret room the server made with no message yet (hidden-chats.ts unwrittenDirect).
  unwritten?: boolean }
export const database = 'projects/talky-a38c3/databases/(default)'
export const documents = `${database}/documents`
export const pageSize = 80
export const historyLimit = 320
export class ReadFailure extends Error {
  // reason: what the transport said (firestore-rpc.ts failure), for connection-check.log only.
  // origin (self-review 4 S1): what failed at the token step (reason 'auth'), for a caller that answers with it — the
  // sign-in's profile read (controller.ts profileReadFailure).
  constructor(readonly code: 'network' | 'permission' | 'index' | 'data' | 'cancelled', readonly reason = '', readonly origin?: unknown) {
    super({ network: tr('대화를 불러오지 못했습니다. 연결을 확인한 뒤 새로고침해 주세요.'),
      permission: tr('이 대화를 읽을 권한을 확인하지 못했습니다.'), index: tr('대화 조회에 필요한 서버 인덱스를 확인해야 합니다.'),
      data: tr('대화 데이터를 읽을 수 없습니다.'), cancelled: tr('대화 조회가 취소되었습니다.') }[code])
  }
}
export function document(value: unknown): FirestoreDocument {
  const raw = object(value)
  if (typeof raw.name !== 'string' || !raw.name.startsWith(`${documents}/`)) throw new ReadFailure('data')
  const updateTime = raw.updateTime === undefined ? undefined : object(raw.updateTime)
  if (updateTime) timestamp(updateTime, '')
  return { name: raw.name, fields: object(raw.fields ?? {}) as Record<string, WireObject>, updateTime }
}
export function documentVersion(doc: FirestoreDocument): string {
  if (!doc.updateTime) return ''
  const at = timestamp(doc.updateTime, '')
  return `${at.seconds}:${at.nanoseconds}`
}
export function messageReactions(doc: FirestoreDocument, uid: string, names: Record<string, string> = {}): ChatMessage['reactions'] {
  const map = mapField(doc.fields, 'reactions')
  return reactionsFromMap(Object.fromEntries(Object.entries(map).map(([emoji, value]) => {
    const users = object(value.arrayValue ?? {}).values
    return [emoji, Array.isArray(users) ? users.map(item => object(item).stringValue) : null]
  })), uid, names)
}
// A message's reactions as {emoji: [uid…]} — the document's map, or the full state a reactionUpdated event carries.
export function reactionsFromMap(map: Record<string, unknown>, uid: string, names: Record<string, string> = {}): ChatMessage['reactions'] {
  return Object.entries(map).flatMap(([emoji, users]) => {
    if (!emoji.length || emoji.length > 32 || !Array.isArray(users)) return []
    const ids = new Set(users.filter((id): id is string => typeof id === 'string' && Boolean(id) && id.length <= 160))
    const people = [...ids].sort((a, b) => a === uid ? -1 : b === uid ? 1 : 0).slice(0, 50).map(id => ({ uid: id, name: id === uid ? tr('나') : names[id] || tr('참여자') }))
    return ids.size ? [{ emoji, count: ids.size, selected: ids.has(uid), users: people }] : []
  }).sort((a, b) => b.count - a.count || (a.emoji < b.emoji ? -1 : 1))
}
// reactionVersion on a message document: how many reaction writes it has had.
export function reactionVersion(doc: FirestoreDocument): number {
  const value = Number(object(doc.fields.reactionVersion ?? {}).integerValue ?? 0)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
}
export function childId(name: string, parent: string): string {
  if (!name.startsWith(`${parent}/`)) throw new ReadFailure('data')
  return identifier(name.slice(parent.length + 1))
}
function field(fields: Record<string, WireObject>, key: string): WireObject { return object(fields[key] ?? {}) }
export function stringField(fields: Record<string, WireObject>, key: string, max = 30000): string {
  const value = field(fields, key).stringValue
  if (value === undefined) return ''
  if (typeof value !== 'string' || value.length > max) throw new ReadFailure('data')
  return value
}
// A name or a line that is only ever shown. One longer than this build expects is cut, not refused: Telegram replaces
// what it cannot read and keeps the list (Telegram-iOS StoreMessage_Telegram.swift), and a group named at length
// by another app must not take every other chat down with it (F-ST-002). A value of another type is no text at all.
// Cut by whole characters, so an emoji at the edge is not split in two.
export function displayField(fields: Record<string, WireObject>, key: string, max: number): string {
  const value = field(fields, key).stringValue
  if (typeof value !== 'string') return ''
  if (value.length <= max) return value
  return Array.from(value.slice(0, max * 2)).slice(0, max).join('')
}
export function boolField(fields: Record<string, WireObject>, key: string): boolean { return field(fields, key).booleanValue === true }
// Existing iOS message ingress accepts these legacy Boolean representations.
function messageFlag(fields: Record<string, WireObject>, key: string): boolean {
  const value = field(fields, key)
  if (typeof value.booleanValue === 'boolean') return value.booleanValue
  if (value.integerValue !== undefined || value.doubleValue !== undefined) return numberField(fields, key) !== 0
  return typeof value.stringValue === 'string' && ['true', '1'].includes(value.stringValue.trim().toLowerCase())
}
export function numberField(fields: Record<string, WireObject>, key: string): number {
  const value = field(fields, key)
  const number = Number(value.integerValue ?? value.doubleValue ?? 0)
  if (!Number.isFinite(number)) throw new ReadFailure('data')
  return number
}
export function mapField(fields: Record<string, WireObject>, key: string): Record<string, WireObject> {
  return object(object(field(fields, key).mapValue ?? {}).fields ?? {}) as Record<string, WireObject>
}
export function timestamp(raw: unknown, id: string): MessagePosition {
  const value = object(raw)
  const seconds = Number(value.seconds ?? 0), nanoseconds = Number(value.nanos ?? 0)
  if (!Number.isSafeInteger(seconds) || seconds < 0 || seconds > 253402300799 ||
      !Number.isSafeInteger(nanoseconds) || nanoseconds < 0 || nanoseconds >= 1e9) throw new ReadFailure('data')
  return { seconds, nanoseconds, id }
}
function timeField(fields: Record<string, WireObject>, key: string, id: string): MessagePosition | null {
  const value = field(fields, key).timestampValue
  return value === undefined ? null : timestamp(value, id)
}
export function positionValue(position: MessagePosition): WireObject {
  return { timestampValue: { seconds: String(position.seconds), nanos: position.nanoseconds } }
}
export function rawPosition(doc: FirestoreDocument, chatId: string): MessagePosition {
  const id = childId(doc.name, `${documents}/chats/${identifier(chatId)}/messages`)
  const position = timeField(doc.fields, 'createdAt', id)
  if (!position) throw new ReadFailure('data')
  return position
}
// The chat list's rooms, each read on its own: one this build cannot read is left out and counted, and the rest are
// listed (F-ST-002 — Telegram replaces the entry it cannot read and keeps the list).
export function readDialogs(docs: Iterable<FirestoreDocument>, uid: string): { dialogs: { doc: FirestoreDocument; value: ReadDialog }[]; skipped: number } {
  const dialogs: { doc: FirestoreDocument; value: ReadDialog }[] = []
  let skipped = 0
  for (const doc of docs) {
    try { dialogs.push({ doc, value: decodeDialog(doc, uid) }) } catch { skipped++ }
  }
  return { dialogs, skipped }
}
// A10 §3-3-5 (Telegram restriction_reason): the operator closed this channel or chat — a reason string, or the map the
// server writes ({reason, wasPublic, fromChannel}). The room document stays readable; what is in it is not.
export function roomRestricted(fields: FirestoreDocument['fields']): boolean {
  const value = fields.restriction as { nullValue?: unknown; booleanValue?: boolean; stringValue?: string; mapValue?: unknown } | undefined
  if (!value || value.nullValue !== undefined || value.booleanValue === false) return false
  return value.stringValue !== undefined ? value.stringValue !== '' : true
}
// Backlog #176 (P1, review 12-02 21:1x — the app's own layer): Saved Messages is chats/memo_{me} with me alone. The server
// once took a memo_{uid} someone else made first as a room of two (closed by the 12-08 server release); any other memo_ room
// is not this account's Saved Messages — not shown as it, not opened as a 1:1, not listed, and no note goes into it. tdesktop
// has no such room (its Saved Messages is the self peer), so the guard is Morse's own.
function rawMembers(doc: FirestoreDocument): unknown[] | null {
  const values = object(field(doc.fields, 'participantUids').arrayValue ?? {}).values
  return Array.isArray(values) ? values : null
}
export function ownMemoRoom(doc: FirestoreDocument, uid: string): boolean {
  if (childId(doc.name, `${documents}/chats`) !== `memo_${uid}`) return false
  const members = rawMembers(doc)
  return Boolean(members && members.length === 1 && object(members[0]).stringValue === uid)
}
export function decodeDialog(doc: FirestoreDocument, uid: string): ReadDialog {
  const id = childId(doc.name, `${documents}/chats`), f = doc.fields
  // B113: the official notice chat (type 'system', chats/system_{uid}) is a 1:1 with the service account, as Telegram's
  // 777000 is a user's chat whose peer isServiceUser; it is read as one, marked `service`.
  const type = stringField(f, 'type', 32), service = type === 'system'
  const kind = service ? 'direct' : type
  if (!['direct', 'group', 'secret'].includes(kind)) throw new ReadFailure('data')
  const rawParticipants = object(field(f, 'participantUids').arrayValue ?? {}).values
  if (!Array.isArray(rawParticipants) || rawParticipants.length > 10000) throw new ReadFailure('data')
  const participants = rawParticipants.map(value => identifier(object(value).stringValue))
  if (!participants.includes(uid)) throw new ReadFailure('permission')
  if (service && (participants.length !== 2 || !participants.includes(systemNoticeUid) || id !== `system_${uid}`)) throw new ReadFailure('data')
  // #176: a memo_ room that is not this account's own Saved Messages is left out, as a document this build cannot read.
  if (id.startsWith('memo_') && !ownMemoRoom(doc, uid)) throw new ReadFailure('data')
  const other = participants.find(value => value !== uid)
  const info = mapField(f, 'participantInfo')
  const participantNames = Object.fromEntries(participants.map(id => {
    const participant = mapField(info, id)
    return [id, boolField(participant, 'accountDeleted') ? tr('탈퇴한 계정') : displayField(participant, 'displayName', 512) || tr('참여자')]
  }))
  const peer = other ? mapField(info, other) : {}
  const title = id === `memo_${uid}` ? tr('내 메모') : kind === 'group' ? displayField(f, 'name', 512) || tr('이름 없는 그룹') :
    boolField(peer, 'accountDeleted') ? tr('탈퇴한 계정') : displayField(peer, 'displayName', 512) || displayField(f, 'name', 512) || tr('알 수 없음')
  // A channel's discussion room speaks for the channel, not for the person who owns it: iOS names the
  // owner's messages after the room (MorseGroupChatSenderDisplay.displayName — «채널 토론방 방장 uid는
  // 방 이름으로»), and the server keeps that copy in the room itself (syncDiscussionChatMetadataAfterChannelUpdate
  // writes the channel's name and picture into participantInfo.{ownerId}). A room whose copy was never
  // written would otherwise show the owner's own name on every post.
  const discussionOwner = boolField(f, 'isChannelDiscussion') || id.startsWith('channel_discuss_') ? stringField(f, 'createdBy', 160) : ''
  if (discussionOwner && participantNames[discussionOwner]) participantNames[discussionOwner] = title
  // F-SY-002: «기록 모두 지우기» holds for every kind of room — a group, a channel's discussion room — as it does on
  // Android and in Telegram (messages.deleteHistory with revoke reaches every participant and session). Only
  // leaving an emptied room out of the list is a rule for private chats (hidden-chats.ts emptyRevokedDirect).
  const cutoff = timeField(f, 'historyRevokedAt', '')
  const top = timeField(f, 'lastMessageAt', id)
  const readTimes = mapField(f, 'lastReadAt'), readIds = mapField(f, 'lastReadMessageId')
  const readPositions = Object.fromEntries(participants.flatMap(participant => {
    const messageId = stringField(readIds, participant, 160)
    if (messageId) identifier(messageId)
    const at = timeField(readTimes, participant, messageId)
    return at && positionMilliseconds(at) > 0 ? [[participant, readCursor(at)]] : []
  }))
  // B604 덧 #1 (talky-shared morse-channel-post-read.js appliedChannelPostReadMark): only a room marked as a channel's
  // discussion, with both halves of this account's mark.
  const postReadAt = boolField(f, 'isChannelDiscussion') ? timeField(mapField(f, 'channelPostReadAt'), uid, '') : null
  const postReadId = postReadAt ? stringField(mapField(f, 'channelPostReadPostId'), uid, 160) : ''
  const postReadMark = postReadAt && positionMilliseconds(postReadAt) > 0 && postReadId ? { at: wholeMilliseconds(postReadAt), postId: postReadId } : null
  let preview = displayField(f, 'lastMessage', 100000), lineSender: string | undefined
  // B509: no line and no message id — prepareMorseChatMedia makes the room before a first media message is sent.
  const unwritten = (kind === 'direct' || kind === 'secret') && preview === '' && !stringField(f, 'lastMessageId', 160)
  const noticeless = service && !preview && f.lastSystemEvent === undefined
  const autoDeleteLine = service ? null : autoDeleteLineText(f)
  const memberLine = kind === 'group' ? memberEventOfLine(f) : null
  const expires = kind === 'secret' ? null : timeField(f, 'lastMessageDeleteAt', id), topExpiresAt = expires ? positionMilliseconds(expires) : null
  if (kind === 'secret') preview = tr('비밀 대화')
  else if (preview.startsWith('__deleted__:') || (cutoff && top && withinCutoff(top, cutoff))) preview = ''
  else if (autoDeleteLine !== null) preview = autoDeleteLine
  // B440a §2-2: tdesktop draws a service message's own words in the chat list (HistoryItem::toPreview, :4797-4812).
  else if (memberLine) preview = memberServiceText(memberLine, uid => participantNames[uid] ?? '')
  else if (preview.startsWith(autoDeleteWirePrefix)) preview = ''
  else if (preview === '__TALKY_SECRET__') preview = tr('비밀 메시지')
  // A media label is stored in whatever language wrote it, and shown in this window's own; the kind the
  // server writes beside it says which lines are labels at all.
  else if (service) {
    // B113 / A13-5 §6: the row reads the newest notice from the chat's own copy of its event (lastSystemEvent, as
    // lastMessageType is the copy of a kind) in this window's language; without one, the server's fallback text.
    const event = systemEventOf(mapField(f, 'lastSystemEvent'))
    if (event) preview = systemNoticeText(event, preview)
  }
  else { preview = chatListPreviewText(preview, stringField(f, 'lastMessageType', 64)); lineSender = groupLineSender(f, kind) }
  return { summary: { id, version: documentVersion(doc), kind: kind as DialogSummary['kind'], title, participantUids: participants, ...(roomRestricted(f) ? { restricted: true } : {}),
    // B52: whether a 1:1 peer withdrew (the «unknown person» bar is not offered then).
    ...(kind === 'direct' && boolField(peer, 'accountDeleted') ? { peerDeleted: true } : {}),
    // B113: read-only — only the server writes there (rules, talky READ_ONLY_CHAT), so nothing is offered to send.
    ...(service ? { service: true as const, composeAccess: false } : {}),
    preview: preview.slice(0, 300), top, ...topSender(f, uid, kind), ...(lineSender ? { topSenderId: lineSender } : {}), unreadCount: Math.max(0, Math.trunc(numberField(mapField(f, 'unreadCounts'), uid))),
    markedUnread: boolField(mapField(f, 'manualUnread'), uid), readPositions, ...(postReadMark ? { postReadMark } : {}), outboxRead: outboxReadTill(readPositions, participants.filter(participant => participant !== uid)), readSync: idleReadSync,
    // isArchived / isMuted in the shared room document are another person's choice as often as this one's;
    // this device's own flags are applied by the session (ChatFlags).
    pinned: false, pinVersion: '', archived: false, muted: false,
    discussion: boolField(f, 'isChannelDiscussion'), channelId: stringField(f, 'channelId', 160) || undefined, autoDeleteSeconds: autoDeleteSecondsValue(numberField(f, 'autoDeleteSeconds')), autoDeleteMyOnly: boolField(f, 'autoDeleteMyOnly'), createdBy: stringField(f, 'createdBy', 160), pinnedForAll: pinnedMessageIds(f), unseenReaction: unseenReaction(f, uid), forum: kind === 'group' ? forumState(f) : undefined }, cutoff, participantNames, accountUid: uid, ...(noticeless ? { noticeless: true } : {}), ...(memberLine ? { memberEvent: memberLine } : {}),
    ...(topExpiresAt !== null ? { topExpiresAt } : {}), ...(unwritten ? { unwritten: true } : {}) }
}
// B291 (contract «서버 가지» 17:2x): a channel post's mirror is the channel's, not its writer's; then lastSenderId says
// whether the row's message is this account's. A secret chat's row shows no state.
function topSender(f: Record<string, WireObject>, uid: string, kind: string): Pick<DialogSummary, 'topFromMe' | 'topMessageId'> {
  const messageId = stringField(f, 'lastMessageId', 160)
  const mine = kind !== 'secret' && stringField(f, 'lastSenderType', 32) !== 'channel_post' && stringField(f, 'lastSenderId', 160) === uid
  return { ...(mine ? { topFromMe: true as const } : {}), ...(messageId ? { topMessageId: messageId } : {}) }
}
// Backlog #60: a group's line is drawn after its writer's name (tdesktop history_item.cpp:5017-5023) — a message's own
// line only (the caller leaves out member, auto-delete, deleted and secret lines), not a channel post's mirror nor a
// notice. Review 11-27 22:3x: the server writes lastSenderId with every line and removes it with a line that has none
// (talky morse-message-authority.js:176), so the document's sender is its line's, read as Android reads it
// (ChatListSender.kt:23, bd400f57). No server writes a line time beside it: iOS's lastSenderLineAt is the document's
// lastMessageAt kept on the device as it reads (MorseChatListSendState.swift:24, a6c553e8), against a newer line the
// device puts in the row itself — here those lines carry their own sender (chat-list-tops.ts, hidden-row-lines.ts).
function groupLineSender(f: Record<string, WireObject>, kind: string): string | undefined {
  if (kind !== 'group' || stringField(f, 'lastSenderType', 32) === 'channel_post' || ['system', 'autoDeletePolicy'].includes(stringField(f, 'lastMessageType', 64))) return undefined
  const sender = stringField(f, 'lastSenderId', 160)
  return sender && sender !== 'system' ? sender : undefined
}
// MorseChatForumFirestore.applyForumFields / parseCategories.
function forumState(fields: Record<string, WireObject>): DialogSummary['forum'] {
  try {
    if (!boolField(fields, 'isForumEnabled')) return undefined
    const values = (fields.forumCategories as { arrayValue?: { values?: unknown } } | undefined)?.arrayValue?.values
    const categories = (Array.isArray(values) ? values : []).slice(0, 100).flatMap(value => {
      const item = mapField({ item: value as WireObject }, 'item')
      const id = stringField(item, 'id', 160), name = stringField(item, 'name', 200)
      if (!id || !name.trim()) return []
      const icon = stringField(item, 'icon', 64)
      return [{ id, name, sortOrder: Math.trunc(numberField(item, 'sortOrder')), isGeneral: item.isGeneral ? boolField(item, 'isGeneral') : id === 'general', ...(icon ? { icon } : {}) }]
    }).sort((a, b) => a.sortOrder - b.sortOrder)
    return { categories, generalId: stringField(fields, 'generalForumCategoryId', 160) || 'general' }
  } catch { return undefined }
}
// AppState.resolveMyUnseenReaction: messageId, emoji, another person's actorUid and a positive reactionVersion.
function unseenReaction(fields: Record<string, WireObject>, uid: string): DialogSummary['unseenReaction'] {
  try {
    const payload = mapField(mapField(fields, 'unseenReactionByUid'), uid)
    const messageId = stringField(payload, 'messageId', 160), emoji = stringField(payload, 'emoji', 64), actor = stringField(payload, 'actorUid', 160)
    const version = numberField(payload, 'reactionVersion')
    if (!messageId || !emoji.trim() || !actor || actor === uid || !Number.isSafeInteger(version) || version <= 0) return undefined
    return { messageId: identifier(messageId), emoji, reactionVersion: version, actorUid: identifier(actor) }
  } catch { return undefined }
}
// chats/{id}.pinnedForAllMessageIds: message ids pinned for everyone (unreadable entries are left out).
export function pinnedMessageIds(fields: Record<string, WireObject>): string[] {
  const values = (fields.pinnedForAllMessageIds as { arrayValue?: { values?: unknown } } | undefined)?.arrayValue?.values
  if (!Array.isArray(values)) return []
  return [...new Set(values.flatMap(value => { try { return [identifier((value as { stringValue?: unknown }).stringValue)] } catch { return [] } }))].slice(0, 100)
}
// PostAspectRatio, as the channel wrote it on the post and onChannelPostCreated mirrored into the room.
// «auto» is the picture's own shape, which only the picture itself can tell.
const postAspects: Record<string, number> = { '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9 }
export function postAspectRatio(raw: string): number | null { return postAspects[raw] ?? null }
export function historyReadable(dialog: ReadDialog): boolean { return dialog.summary.historyAccess === undefined || dialog.summary.historyAccess === 'ready' }
// The ids this room answers to. A channel's discussion room can have two: the server keeps
// `channels/{id}.discussionChatId`, which is `channel_discuss_{channelId}` for a room the function
// made itself and the older id for a room that already existed (functions
// onChannelCreatedEnsureDiscussion). A message written under the other name is still this room's.
export function roomNames(dialog: ReadDialog): string[] {
  const channelId = dialog.summary.discussion ? dialog.summary.channelId : ''
  return channelId ? [...new Set([dialog.summary.id, `channel_discuss_${channelId}`])] : [dialog.summary.id]
}
// The names this room's media folder may carry: the ids the room answers to, and the name the
// message itself was written with — iOS uploads under the message's own chatId
// (MorsePendingMediaUploadManager: `chat_media/\(message.chatId)`). Every one is a value the server wrote.
export function roomMediaNames(doc: FirestoreDocument, dialog: ReadDialog): string[] {
  const names = roomNames(dialog)
  if (!dialog.summary.discussion) return names
  const declared = stringField(doc.fields, 'chatId', 160)
  return declared ? [...new Set([...names, declared])] : names
}

export function decodeMessage(doc: FirestoreDocument, dialog: ReadDialog, now = Date.now()): ChatMessage | null {
  if (!historyReadable(dialog)) return null
  const position = rawPosition(doc, dialog.summary.id), f = doc.fields
// 투표는 만들 때 굳은 값과 서버가 쓰는 집계를 함께 담는다. 집계는 클라이언트가 정하지 못하므로
// (서버 canonicalMessage 가 0 에서 시작시키고 setMorseMessagePollVote 만 갱신한다) 여기서는 문서를 그대로
// 읽되 길이만 선택지에 맞춘다. 내 표는 messages/{id}/pollVotes/{uid} 에 있고 따로 읽는다.
function messagePoll(f: Record<string, WireObject>): MessagePoll | undefined {
  const question = stringField(f, 'pollQuestion', 300)
  const rawOptions = object(field(f, 'pollOptions').arrayValue ?? {}).values
  if (!question || !Array.isArray(rawOptions) || rawOptions.length < 2) return undefined
  const options = rawOptions.slice(0, 10).map(value => String(object(value ?? {}).stringValue ?? '').slice(0, 100))
  if (options.some(option => !option)) return undefined
  const rawCounts = object(field(f, 'pollVoteCounts').arrayValue ?? {}).values
  const counts = options.map((_, index) => {
    const value = Array.isArray(rawCounts) ? object(rawCounts[index] ?? {}) : {}
    return Math.max(0, Math.trunc(Number(value.integerValue ?? value.doubleValue ?? 0)) || 0)
  })
  const quiz = boolField(f, 'pollIsQuiz')
  const correct = Math.trunc(numberField(f, 'pollCorrectOption'))
  return {
    question,
    options,
    // 서버는 이 다섯을 언제나 적는다 (morse-message-authority.js canonical). 필드가 없는 문서는 이 기능보다
    // 오래된 것이고, 그때는 익명으로 읽는다 — 확실하지 않은데 누가 찍었는지 보여 주는 쪽이 더 나쁘다.
    anonymous: field(f, 'pollIsAnonymous').booleanValue !== false,
    multipleAnswers: boolField(f, 'pollMultipleAnswers'),
    quiz,
    correctOption: quiz && correct >= 0 && correct < options.length ? correct : null,
    canRevote: field(f, 'pollCanRevote').booleanValue !== false,
    shuffleOptions: boolField(f, 'pollShuffleOptions'),
    voteCounts: counts,
    totalVoters: Math.max(0, Math.trunc(numberField(f, 'pollTotalVoters'))),
    closed: boolField(f, 'pollIsClosed'),
    mine: null,
  }
}

  if (withinCutoff(position, dialog.cutoff)) return null
  const deleteAt = timeField(f, 'deleteAt', position.id)
  if (deleteAt && positionMilliseconds(deleteAt) <= now) return null
  const text = stringField(f, 'text', 100000)
  if (text.startsWith('__deleted__:') || boolField(f, 'isDeleted') || timeField(f, 'deletedAt', position.id)) return null
  const encrypted = messageFlag(f, 'isEncrypted') || dialog.summary.kind === 'secret' || text === '__TALKY_SECRET__'
  const declaredKind = stringField(f, 'type', 64)
  // B113: in the official notice chat a notice is the chat's message, from the service account, as Telegram's service
  // notifications are ordinary messages from 777000 — a bubble drawn from its kind, read like any other.
  const notice = dialog.summary.service ? systemNoticeOf(f) : null
  const rawKind = notice ? 'text' : messageFlag(f, 'isCircleVideo') && (!declaredKind || declaredKind === 'text') ? 'video' : declaredKind || 'unsupported'
  const kind = ['text', 'image', 'video', 'voice', 'file', 'sticker', 'channelPost', 'location', 'event', 'poll'].includes(rawKind) ? rawKind : 'unsupported'
  const senderId = stringField(f, 'senderId', 160)
  const system = !notice && (messageFlag(f, 'isSystem') || text.startsWith(autoDeleteWirePrefix))
  const member = system && dialog.summary.kind === 'group' ? memberEventOfMessage(f) : null
  if (!senderId && !system) throw new ReadFailure('data')
  const replyId = encrypted || system ? '' : stringField(f, 'replyToId', 160).trim() || stringField(f, 'reply_to', 160).trim()
  if (replyId) identifier(replyId)
  const declaredChat = stringField(f, 'chatId', 160)
  // A channel post card is a system message that carries the post's own picture; every other system line carries none.
  const card = kind === 'channelPost' ? { channelId: stringField(f, 'channelId', 160), postId: stringField(f, 'channelPostId', 160), channelName: stringField(f, 'channelName', 512),
    ...(postAspectRatio(stringField(f, 'aspectRatio', 16)) ? { ratio: postAspectRatio(stringField(f, 'aspectRatio', 16))! } : {}) } : null
  const attachments = system && !card ? [] : mediaResources(doc, roomMediaNames(doc, dialog), kind, encrypted).map(resource => resource.summary)
  const circular = messageFlag(f, 'isCircleVideo')
  return { id: position.id, chatId: dialog.summary.id, senderId,
    senderName: dialog.summary.kind === 'group' && !system ? dialog.participantNames[senderId] || tr('참여자') : undefined,
    ...(notice ? { notice } : {}),
    // B113: a notice reads in this window's language (the language changes only with a restart, so drawn here it is drawn
    // as it is shown); its text is the server's fallback for a kind this build does not know.
    kind: kind as ChatMessage['kind'], text: encrypted ? '' : member ? memberServiceText(member, uid => dialog.participantNames[uid] ?? '') : system ? autoDeleteNoticeText(autoDeleteNoticeFields(f), text) || tr('시스템 메시지') : notice ? systemNoticeText(notice, text) : ['image', 'video', 'voice', 'file', 'sticker'].includes(kind) ? '' : text,
    ...(card?.channelId && card.postId ? { channelPost: card } : {}),
    ...(member ? { memberService: member.kind } : {}),
    // B569: a channel post's card keeps its picture's blur and size (channelPostCardMetadata); any other system line none.
    attachments, mediaMetadata: encrypted ? null : card ? (attachments.length ? channelPostCardMetadata(doc) : null) : system ? null : messageMediaMetadata(doc, kind, attachments.length, circular),
    caption: encrypted || system ? '' : mediaCaption(doc, kind),
    position, serverConfirmed: true, encrypted, silent: messageFlag(f, 'isSilent'), circular, state: 'sent', edited: messageFlag(f, 'isEdited'),
    // B467b's server mark of a message it sent at the time set for it (talky-scheduled-online-messages.js wasScheduled).
    ...(messageFlag(f, 'wasScheduled') ? { wasScheduled: true as const } : {}),
    version: documentVersion(doc), system, reactions: encrypted ? [] : messageReactions(doc, dialog.accountUid, dialog.participantNames),
    storySource: encrypted || system ? null : messageStorySource(doc),
    replyToId: replyId || undefined,
    categoryId: encrypted || system ? undefined : stringField(f, 'categoryId', 160) || undefined,
    ...(kind === 'poll' ? { poll: messagePoll(f) } : {}),
    ...(kind === 'sticker' && !encrypted ? stickerReference(f) : {}),
    ...(!encrypted && !system ? messageForward(f) : {}),
    // B452: what the server counts as unread is what is read — its systemLineCounts (talky-server morse-read-marker.js:53-54:
    // a post copy, an auto-delete notice, and B440a's member lines) — as iOS countsAsUnreadMessage keeps one rule
    // (MorseAccountMessageDatabase.swift:102-116) and tdesktop reads to the last server message whatever it is
    // (Histories::readInbox, data_histories.cpp:175-203). A service line may have no sender; the server takes any
    // message of the room as the read mark.
    readEligible: !encrypted && stringField(f, 'status', 32) !== 'failed' &&
      (system ? kind === 'channelPost' || member !== null || stringField(f, 'systemKind', 64) === 'autoDeletePolicy' || text.startsWith(autoDeleteWirePrefix) : Boolean(senderId)) &&
      (!declaredChat || roomNames(dialog).includes(declaredChat)) }
}
// B263: the «Forwarded from» header the server wrote (forwardInfo map; its date a Timestamp), as a ChatMessage carries it.
export function messageForward(f: Record<string, WireObject>): { forward?: ForwardInfo } {
  const map = mapField(f, 'forwardInfo')
  if (!Object.keys(map).length) return {}
  const plain: Record<string, unknown> = {}
  for (const key of ['fromUid', 'fromName', 'fromChannelId', 'channelPostId']) { const value = field(map, key).stringValue; if (typeof value === 'string') plain[key] = value }
  const hidden = field(map, 'hidden').booleanValue; if (hidden === true) plain.hidden = true
  const version = field(map, 'v'); if (version.integerValue !== undefined) plain.v = Number(version.integerValue)
  const at = field(map, 'date').timestampValue
  if (at !== undefined) { try { const date = timestamp(at, ''); plain.date = date.seconds * 1000 + Math.floor(date.nanoseconds / 1e6) } catch { /* no date */ } }
  const forward = forwardInfoFrom(plain)
  return forward ? { forward } : {}
}
// B195: a sticker sent as a reference names the server's document of it (morse-message-authority stickerReferenceShape).
export function stickerReference(f: Record<string, WireObject>): { sticker?: { id: string; kind: 'png' | 'gif' | 'mp4'; setId?: string } } {
  const id = stringField(f, 'stickerId', 80), kind = stringField(f, 'stickerKind', 8), setId = stringField(f, 'stickerSetId', 160)
  if (!/^[a-f0-9]{64}$/.test(id) || !['png', 'gif', 'mp4'].includes(kind)) return {}
  return { sticker: { id, kind: kind as 'png' | 'gif' | 'mp4', ...(/^[A-Za-z0-9_-]{1,160}$/.test(setId) ? { setId } : {}) } }
}
// B113: a notice's systemEvent (server morse-system-notices.js eventFields) — only from the service account, with a kind.
export function systemNoticeOf(f: Record<string, WireObject>): SystemNotice | null {
  return stringField(f, 'senderId', 160) === systemNoticeUid ? systemEventOf(mapField(f, 'systemEvent')) : null
}
// The event map itself — a message's systemEvent, or the chat's lastSystemEvent (its copy, A13-5 §6) — kind first.
export function systemEventOf(event: Record<string, WireObject>): SystemNotice | null {
  const kind = stringField(event, 'kind', 40)
  if (!kind) return null
  const text = (name: string, limit: number): Record<string, string> => { const value = stringField(event, name, limit).trim(); return value ? { [name]: value } : {} }
  const resetAt = timeField(event, 'resetAt', '')
  return { kind, ...text('deviceLabel', 100), ...text('platform', 20), ...text('appVersion', 64), ...text('country', 64), ...text('ip', 64),
    ...(resetAt && positionMilliseconds(resetAt) > 0 ? { resetAt: positionMilliseconds(resetAt) } : {}) }
}
// The values the server writes behind an auto-delete notice, when it wrote them.
// B163 ①: the row whose newest line is an auto-delete notice reads as that line does in the room — tdesktop draws a
// service message's own text in the chat list (HistoryItem::toPreview → notificationText, history_item.cpp:4797-4812).
// The server writes lastMessage '' with lastMessageType 'autoDeletePolicy' and the notice's values in lastSystemEvent;
// those are read only for that kind. Without them — an older server — this says nothing and the row is as before.
export function autoDeleteLineText(f: Record<string, WireObject>): string | null {
  if (stringField(f, 'lastMessageType', 64) !== 'autoDeletePolicy') return null
  const event = mapField(f, 'lastSystemEvent')
  if (stringField(event, 'kind', 40) !== 'autoDeletePolicy') return null
  // The period as written: one this app does not offer reads as the plain sentence below, never as «turned off».
  const notice = { actorName: stringField(event, 'actorName', 512).trim(), seconds: Math.trunc(numberField(event, 'seconds')), myOnly: boolField(event, 'myOnly') }
  return autoDeleteNoticeText(notice, '') || tr('자동 삭제 설정이 바뀌었어요.')
}
// B440a (server contract §2-1·§2-2): a member service line's people — from the message (systemKind, systemActorUid,
// systemTargetUids, systemNames) or from the chat's copy of its newest one (lastSystemEvent {kind, actorUid, targetUids,
// names}). Anything malformed reads as no member line, which leaves the line as an unknown system message.
function memberEvent(kind: string, actor: string, targets: WireObject | undefined, names: Record<string, WireObject>): MemberServiceEvent | null {
  if (!memberServiceKinds.has(kind)) return null
  try {
    const values = ((targets?.arrayValue as { values?: WireObject[] } | undefined)?.values ?? []).slice(0, 100)
    const targetUids = values.map(value => identifier(String(value.stringValue ?? '')))
    if (!targetUids.length) return null
    const actorUid = identifier(actor)
    const copied = Object.fromEntries([actorUid, ...targetUids].flatMap(uid => { const name = displayField(names, uid, 64); return name ? [[uid, name]] : [] }))
    return { kind: kind as MemberServiceKind, actorUid, targetUids, names: copied }
  } catch { return null }
}
export function memberEventOfMessage(f: Record<string, WireObject>): MemberServiceEvent | null {
  return memberEvent(stringField(f, 'systemKind', 64), stringField(f, 'systemActorUid', 160), f.systemTargetUids, mapField(f, 'systemNames'))
}
export function memberEventOfLine(f: Record<string, WireObject>): MemberServiceEvent | null {
  const kind = stringField(f, 'lastMessageType', 64), event = mapField(f, 'lastSystemEvent')
  if (stringField(event, 'kind', 64) !== kind) return null
  return memberEvent(kind, stringField(event, 'actorUid', 160), event.targetUids, mapField(event, 'names'))
}
export function autoDeleteNoticeFields(f: Record<string, WireObject>): AutoDeleteNotice | null {
  if (stringField(f, 'systemKind', 64) !== 'autoDeletePolicy') return null
  const actorName = stringField(f, 'autoDeleteActorName', 512).trim()
  // The period as written (C2): one this app does not offer keeps the sentence the server stored, never «turned off».
  return actorName ? { actorName, seconds: Math.trunc(numberField(f, 'autoDeleteSeconds')), myOnly: boolField(f, 'autoDeleteMyOnly') } : null
}
export function expiry(doc: FirestoreDocument): number | null {
  const value = timeField(doc.fields, 'deleteAt', '')
  return value ? positionMilliseconds(value) : null
}
// B184: the messages after a position, oldest first — the mirror of messagesQuery's «before» page, on the same
// (createdAt, document id) cursor, so two messages of the same moment on a page's edge are neither repeated nor lost.
// tdesktop loadMessagesDown reads after the newest loaded id (history_widget.cpp:4990-5001).
export function newerMessagesQuery(dialog: ReadDialog, after: MessagePosition, limit = pageSize + 1): WireObject {
  if (!historyReadable(dialog)) throw new ReadFailure('permission')
  return pageQuery(`${documents}/chats/${dialog.summary.id}`, after, 'newer', dialog.cutoff, limit)
}
export function messagesQuery(dialog: ReadDialog, before?: MessagePosition): WireObject {
  if (!historyReadable(dialog)) throw new ReadFailure('permission')
  return pageQuery(`${documents}/chats/${dialog.summary.id}`, before, 'older', dialog.cutoff, pageSize + 1)
}
// Plan 2026-11-15-inquiry-older-pages S0: one page of a room's messages under `parent` (a chat's or an inquiry room's
// document) on the (createdAt, document id) cursor — 'older' newest first from before the cursor, 'newer' oldest first
// from after it — leaving out what is at or before this account's own boundary.
export function pageQuery(parent: string, cursor: MessagePosition | null | undefined, direction: 'older' | 'newer', cutoff: MessagePosition | null | undefined, limit: number): WireObject {
  const order = direction === 'older' ? 'DESCENDING' : 'ASCENDING'
  const query: WireObject = { from: [{ collectionId: 'messages' }],
    orderBy: [{ field: { fieldPath: 'createdAt' }, direction: order }, { field: { fieldPath: '__name__' }, direction: order }],
    limit: { value: limit } }
  const start = (at: MessagePosition): WireObject => ({ before: false, values: [positionValue(at), { referenceValue: `${parent}/messages/${identifier(at.id)}` }] })
  // The keys in the order each page always had them (a chat's kept page is found by its query's text).
  if (direction === 'newer' && cursor) query.startAt = start(cursor)
  if (cutoff) query.where = { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN', value: positionValue(cutoff) } }
  if (direction === 'older' && cursor) query.startAt = start(cursor)
  return query
}
