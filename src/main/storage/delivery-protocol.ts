import type { StoryReplyDetachCommand } from './story-reply-detach-table'
import type { StoryReplySendCommand } from './story-reply-send-table'
import type { StoryReplyDraftCommand } from './story-reply-draft-table'
import type { StoryPublicationCommand } from './story-publication-table'
import type { StoryVideoPublicationCommand } from './story-video-publication-table'
import type { StoryComposerAudioCommand } from './story-composer-audios'
import type { StoryComposerVideoCommand } from './story-composer-videos'
import type { StoryComposerPhotoCommand } from './story-composer-photos'
import type { StoryComposerDraftCommand } from './story-composer-drafts'
import type { StoryHiddenChangeCommand } from './story-hidden-change-table'
import type { StoryPrivacyMoveCommand } from './story-privacy-move-table'
import type { StoryRemovalCommand } from './story-removal-table'
import type { StoryCaptionSaveCommand } from './story-caption-save-table'
import type { StoryCaptionDraftCommand } from './story-caption-drafts'
import type { NoteTextSaveCommand } from './space-note-text-save-table'
import type { NoteEditDraftCommand } from './space-note-edit-drafts'
import type { NoteCreationCommand } from './space-note-creation-table'
import type { NoteDraftCommand } from './space-note-drafts'
import type { ChannelCreationCommand } from './channel-creation-table'
import type { CommentCreationCommand } from './channel-comment-creation-table'
import type { PostCreationCommand } from './channel-post-creation-table'
import type { InquirySendCommand } from './inquiry-send-table'
import type { ChannelOperationCommand } from './channel-operation-table'
import type { HistoryClearCommand } from './history-clear-table'
import type { PostDraftCommand } from './channel-post-drafts'
import type { CommentDraftCommand } from './channel-comment-drafts'
import type { DiscussionJoinCommand } from './channel-discussion-join-table'
import type { DiscussionLeaveWorkCommand } from './discussion-leave-work'
import type { ChannelJoinDecisionCommand } from './channel-join-decision-table'
import type { ChannelAccessCommand } from './channel-access-table'
import type { ChannelPhotoUploadCommand } from './channel-photo-upload-table'
import type { LocalOutgoing } from '../../shared/delivery'
import type { SendWire, TextSendWire } from '../../shared/model'
import type { UploadCommand, UploadDescriptor, UploadPart } from './upload-protocol'
import type { ReadReceiptCommand } from './read-receipt-protocol'
import type { MessageActionCommand } from './message-action-protocol'
import type { NotificationCommand } from './notification-protocol'
import type { PendingDirectCommand } from './pending-direct-table'
import type { ReplyDraftCommand } from './reply-draft-table'
import type { MessageBookmarkCommand } from './message-bookmark-table'
import type { HiddenChatCommand } from './hidden-chat-table'
import type { HiddenMessageCommand } from './hidden-message-table'
import type { ChatFlagCommand } from './chat-flag-table'
import type { ContentReadCommand } from './content-read-table'
import type { ContactFlagCommand } from './contact-flag-table'
import type { HiddenPostCommand } from './hidden-post-table'
import type { FieldDraftCommand } from './field-draft-table'
import type { DialogChoiceCommand } from './dialog-choice-table'
import type { LeftNameCommand } from './left-name-table'
import type { WiderBlockCommand } from './wider-block-table'
import type { FolderChangeCommand } from './folder-change-table'
import type { NoteChangeCommand } from './note-change-table'
import type { StickerCommand } from './sticker-table'
import type { StickerReferenceCommand } from './sticker-reference-table'
import type { UserpicCommand } from './userpic-cache-table'
import type { MediaCacheCommand } from './media-cache-table'
import type { PeerPhotoCommand } from './peer-photo-table'
import type { EventReminderCommand } from './event-reminder-table'
import type { ReplyBinding } from '../../shared/reply-draft'
import type { ContactDetailsCommand } from './contact-details-table'
import type { ForwardCommand, ShareTextCommand } from './forward-table'
import type { ForwardTextBatchCommand } from './forward-text-batch-table'
import type { ForwardJobCommand } from './forward-job-table'
import type { ForwardBatchCommand } from './forward-batch-protocol'
import type { ChatBackgroundCommand } from './chat-background-table'
import type { ProfileUploadCommand } from './profile-photo-upload-table'
import type { ContactPhotoCommand } from './contact-photo-table'
import type { GroupPhotoUploadCommand } from './group-photo-upload-table'

export interface StoredIntent extends Omit<LocalOutgoing, 'busy' | 'retryable'> {
  forwardOperationId?: string
  // Contract attach-schedule: goes into the server's queue once uploaded, not into the chat.
  queued?: import('./upload-protocol').QueuedSend
  // Backlog #53 step 3: a copy still waiting in its forward job — shown in the room's window, never sent from this row.
  jobWaiting?: true
  sequence: number
  wire: SendWire
  upload?: UploadDescriptor
  parts?: UploadPart[]
}
// #841: how many messages of a gone chat were deleted before they went.
export interface DroppedMessages { chatId: string; count: number }
export type DeliveryCommand =
  | import('./voice-draft-storage-table').VoiceDraftStorageCommand
  | import('./voice-draft-table').VoiceDraftCommand
  | DiscussionLeaveWorkCommand
  | GroupPhotoUploadCommand
  | ChannelPhotoUploadCommand
  | ChannelAccessCommand
  | StoryReplyDetachCommand | StoryReplySendCommand | StoryReplyDraftCommand | StoryHiddenChangeCommand | StoryPrivacyMoveCommand | StoryRemovalCommand | StoryCaptionSaveCommand | StoryCaptionDraftCommand | NoteTextSaveCommand | NoteEditDraftCommand | NoteCreationCommand | StoryPublicationCommand | StoryVideoPublicationCommand | StoryComposerAudioCommand | StoryComposerVideoCommand | StoryComposerPhotoCommand | StoryComposerDraftCommand | NoteDraftCommand | ChannelCreationCommand | PostCreationCommand | PostDraftCommand | CommentCreationCommand | CommentDraftCommand | InquirySendCommand | ChannelOperationCommand | HistoryClearCommand
  | DiscussionJoinCommand
  | ChannelJoinDecisionCommand
  | ContactPhotoCommand
  | ProfileUploadCommand
  | ChatBackgroundCommand
  | ReadReceiptCommand
  | MessageActionCommand
  | NotificationCommand
  | PendingDirectCommand
  | ReplyDraftCommand
  | MessageBookmarkCommand
  | HiddenChatCommand
  | HiddenMessageCommand
  | ChatFlagCommand
  | ContentReadCommand
  | ContactFlagCommand
  | HiddenPostCommand
  | FieldDraftCommand
  | DialogChoiceCommand
  | LeftNameCommand
  | WiderBlockCommand
  | FolderChangeCommand | NoteChangeCommand
  | StickerCommand
  | StickerReferenceCommand
  | UserpicCommand
  | MediaCacheCommand
  | PeerPhotoCommand
  | EventReminderCommand
  | ContactDetailsCommand
  | ForwardCommand
  | ShareTextCommand
  | ForwardTextBatchCommand
  | ForwardJobCommand
  | ForwardBatchCommand
  | UploadCommand
  | { kind: 'voice-queue-source'; reference: import('../../shared/voice-queue-preview').VoiceQueueReference }
  | { kind: 'ready' }
  | { kind: 'list'; chatId?: string }
  | { kind: 'draft'; chatId: string }
  // Every room's unsent draft at once, for the chat list's own line.
  | { kind: 'drafts' }
  | { kind: 'save-draft'; chatId: string; text: string }
  // B530: what a draft last matched of its cloud copy (cloud-drafts.ts).
  | { kind: 'draft-sync'; chatId: string }
  | { kind: 'draft-synced'; chatId: string; synced: string; replyTo?: string | null }
  | { kind: 'adopt-draft'; chatId: string; text: string; replyTo?: string | null; selectionId: string }
  | { kind: 'unsynced-drafts' }
  // #166 G16: every chat's draft and reply target on this device gone at once; answers the chats that had one.
  | { kind: 'drafts-clear'; mark: number | null }
  | { kind: 'channel-drafts-forget'; channelId: string; postId: string | null }
  | { kind: 'channel-drafts-listed'; ids: string[] }
  // Review 12-03 16:2x: the mark of a clear made before the account's first listing, once that listing answers.
  | { kind: 'drafts-clear-mark'; at: number }
  // The time of the last «모든 초안 지우기» on this device (null: never).
  | { kind: 'drafts-cleared-at' }
  // Review 12-04 09:1x ⓑ: whether that time is this device's own for now (the mark not found yet).
  | { kind: 'drafts-clear-pending' }
  // Review 12-03 15:3x ★2: a server switch's last «on» (a row while on; none while off or never read).
  | { kind: 'switch-remembered'; name: string }
  | { kind: 'switch-remember'; name: string; on: boolean }
  | { kind: 'text-known'; wire: TextSendWire }
  | { kind: 'enqueue'; wire: TextSendWire; expectedDraft: string; reply: ReplyBinding | null }
  | import('./notice-reply-table').NoticeReplyCommand
  | import('./poll-send-table').PollSendCommand
  | { kind: 'claim'; id: string }
  | { kind: 'release-unemitted'; id: string }
  | { kind: 'sent-times' }
  | { kind: 'state'; id: string; state: 'queued' | 'failed' | 'uncertain' | 'uploading' | 'upload-failed'; reason: string }
  | { kind: 'finish'; id: string; discarded: boolean }
  // #551: a cancelled send that went out — off the list, kept until the server has its revoke.
  | { kind: 'revoke'; id: string }
  // Review ③: a cancel decided in the worker (intent-cancel.ts).
  | { kind: 'cancel'; id: string; unemitted?: true }
  | { kind: 'revoke-list' }
  | { kind: 'revoke-done'; id: string }
  // Answers with what it dropped (DroppedMessages): the messages of a chat that is gone, still waiting to go.
  | { kind: 'prune'; allowed: string[] }
  | { kind: 'close'; purge: boolean }
