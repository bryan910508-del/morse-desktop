export type DeliveryState = 'queued' | 'uncertain' | 'failed' | 'uploading' | 'upload-failed'
// B280: whether a message on its way shows the failed mark, from the state it is shown in — one judgment for its bubble
// and its room's row in the chat list, as tdesktop draws both from the message's own flags (history_item.h:340-344
// isSending / hasFailed). Anything else shows the clock.
export function deliveryFailed(state: DeliveryState | 'sent'): boolean { return state === 'failed' || state === 'upload-failed' }
export interface LocalOutgoing {
  id: string
  chatId: string
  // B90: the order it was written in on this device (the outbox sequence); the history keeps it whatever the answers do.
  sequence: number
  text: string
  replyToId?: string
  forwarded?: boolean
  storyReply?: boolean
  voicePreview?: import('./voice-queue-preview').VoiceQueueMetadata
  // B269: the media of a message this device is sending, drawn as the server's copy will be — the same attachments,
  // their sizes and placeholder — from the bytes already here (tdesktop addNewLocalMessage(…, local.media),
  // api_sending.cpp:1227-1240). B264's sticker is one of its kinds.
  media?: LocalMedia
  // #963: an event's title and time, beside its words, as its message will carry them.
  event?: import('./event-date').EventFields
  // #1172: a note beside its words, as its message will carry it.
  note?: import('./note-message').MessageNote
  // #1191: a poll, as its message will carry it.
  poll?: import('./model').MessagePoll
  // #993: a channel's post shared as a card.
  postCard?: import('./post-card').PostCard
  createdAt: number
  // 'sent': the server has it and the history has not shown it yet (see OutboxPump.sent).
  state: DeliveryState | 'sent'
  reason: string
  busy: boolean
  retryable: boolean
  // A10 §4: refused because the operator restricted or banned this account — the menu offers the operator's mail.
  sanction?: import('./sanctions').Sanction
  // B73: the end of a restriction (ms), for the «제한 끝» line of that mail.
  sanctionUntil?: number
  // partLoaded · partTotal (P2 gaps-34 #4): the share of the attachment going up (current), for an album's tile of it.
  progress?: { loaded: number; total: number; current: number; count: number; partLoaded?: number; partTotal?: number }
}
export interface OutgoingSnapshot {
  revision: number
  items: LocalOutgoing[]
  canCompose: boolean
  canDiscard?: boolean
  policyHeld?: boolean
  writingBlocked?: boolean
  message: string
}
export const maxQueuedMessages = 100
export interface PendingDirect {
  chatId: string
  peerUid: string
  displayName: string
  // The peer's live photo while the chat has no messages (DialogAvatars direct entry).
  avatar?: import('./group-photo').GroupPhotoImage | null
  createdAt: number
  canDiscard: boolean
  // B178 §2-2: the peer's official mark (a «채팅으로 문의하기» chat with the support account before its first message).
  official?: import('./model').OfficialKind
  // The pair's dialog exists under another id (a chat made before ids were derived from the two accounts,
  // or by a released client): this row is not listed, and a window showing it moves to that dialog.
  supersededBy?: string
}
// What a sending message's media is, read from its queued row: the kind and parts the server's copy will have, and the
// fields its bubble is drawn from (the size, the placeholder, a video's length, a file's name and size, the caption).
export interface LocalMedia {
  kind: 'image' | 'video' | 'file' | 'sticker'
  parts: { index: number; name: string; size: number }[]
  caption: string
  metadata: import('./media-metadata').MediaMetadata
  circular?: true
}
