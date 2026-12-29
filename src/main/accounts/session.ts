// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { ownText } from '../../shared/own-words'
import { inquiryCopyId } from './inquiry-copy-id'
import { stickerPackLinkURL, stickerPackShareText } from '../../shared/sticker-pack-link'
import { secretChatIdPattern } from '../../shared/chat-folders'
import { speakerTextLimit } from '../../shared/voice-transcript-locale'
import { registerAutoDownload } from './auto-download-limits'
import { autoDownloadAllows, autoDownloadPhotoBytes, autoDownloadSource, autoDownloadVideoBytes, roundLoopLimit, type AutoDownloadSettings, type AutoDownloadSource } from '../../shared/auto-download'
import { AccountToolsApi } from '../api/account-tools'
import { canPinForAll } from '../../shared/pin-permission'
import { StickerFileFailure, stickerWords } from '../network/sticker-files'
import { TwoStepSettingsApi } from '../api/two-step-settings'
import { VoiceDraftStorage } from './voice-draft-storage'
import { StoryReplyDraft } from './story-reply-draft'
import { PeerStories } from './peer-stories'
import { PeerStoryPhoto, PeerStoryPhotoAudio, PeerStoryVideo } from './peer-story-media'
import { StoryPreloader, maxPreloadBytes } from './story-preloader'
import { VideoFrames } from '../media/video-frames'
import { ChannelFilms } from '../media/channel-films'
import { RoundLoops } from '../media/round-loops'
import { type ForgottenRoom, mediaCacheFor } from './media-cache'
import { autoDownloadFor } from './auto-download-limits'
import { downloadOwnStoryPhoto } from '../network/own-story-photo'
import { recordStoryStep } from '../platform/story-diagnostics'
import { memberServiceText } from '../../shared/member-service'
import { defaultMemberLimits, memberLimitsFrom, roomMembersMax, type MemberLimits } from '../../shared/member-limits'
import { discussionOwner, groupCountedByServer, groupOnlinePeers } from '../../shared/presence'
import { StoryVideoUpload } from './story-video-upload'
import { StoryPublication } from './story-publication'
import type { StoryComposerPhotoTarget, StoryComposerPhotoWrite, StoryComposerPhotoReference, StoryComposerPhotoRecord } from '../../shared/story-composer-photo'
import type { BackgroundPhotoOwner } from '../platform/background-photos'
import type { StoryComposerDraftRecord, StoryComposerDraftRow, StoryComposerDraftTarget, StoryComposerDraftWrite } from '../../shared/story-composer-drafts'
import { StoryViewRecords } from './story-view-records'
import { StoryHiddenChange } from './story-hidden-change'
import { StoryHiddenAudience } from './story-hidden-audience'
import { StoryPrivacyMove } from './story-privacy-move'
import { StoryRemoval } from './story-removal'
import { StoryCaptionSave } from './story-caption-save'
import type { StoryCaptionDraftStart, StoryCaptionDraftTarget, StoryCaptionDraftRecord, StoryCaptionDraftRow, StoryCaptionDraftWrite } from '../../shared/story-caption-drafts'
import { OwnStories } from './own-stories'
import { NoteTextSaves } from './space-note-text-save'
import { NoteEditComparison } from './space-note-edit-comparison'
import { createHash, randomUUID } from 'node:crypto'
import type { NoteEditDraftCarry, NoteEditDraftStart, NoteEditDraftTarget, NoteEditDraftRecord, NoteEditDraftRow, NoteEditDraftWrite } from '../../shared/space-note-edit-drafts'
import { NoteCreation } from './space-note-creation'
import type { NoteDraftRecord, NoteDraftTarget, NoteDraftWrite } from '../../shared/space-note-drafts'
import { SpaceNotesReader, noteFromDocument } from './space-notes'
import { ChannelPublicPreview } from './channel-public-preview'
import { ChannelDiscovery } from './channel-discovery'
import { ChannelHome } from './channel-home'
import { HiddenPosts, hiddenPostsPort } from './hidden-posts'
import { WiderBlocks } from './wider-blocks'
import { FolderChanges } from './folder-changes'
import { writeFolderChange } from '../api/account-tools'
import { NoteChanges } from './note-changes'
import { writeNoteChange } from '../network/note-change-write'
import type { NoteChange } from '../../shared/note-changes'
import type { ChatFolder, FolderChange } from '../../shared/chat-folders'
import { LeftNames } from './left-names'
import { LocalReads, remainingAfter, type PartialRead } from './local-reads'
import { ChannelCreation } from './channel-creation'
import { ChannelPostCreation } from './channel-post-creation'
import { ChannelCommentCreation } from './channel-comment-creation'
import { channelVoiceOf } from './channel-comments'
import type { PostDraftRecord, PostDraftTarget, PostDraftWrite } from '../../shared/channel-post-drafts'
import type { FieldDraft, FieldDraftKind } from '../../shared/field-drafts'
import type { CommentDraftParent, CommentDraftRecord, CommentDraftTarget, CommentDraftWrite } from '../../shared/channel-comment-drafts'
import { ChannelDiscussionJoin } from './channel-discussion-join'
import type { DiscussionLeaveWork, DiscussionLeaveWorkClear, DiscussionLeaveWorkDismiss } from '../../shared/channel-discussion-leave-work'
import type { GroupLeaveRequest } from '../../shared/group-leave'
import { draftText, identifier, object } from '../../shared/validation'
import { wordsAfter } from '../../shared/insert-text'
import { ChannelDiscussionHistory, laterPosition } from './channel-discussion-history'
import type { ChannelDiscussionNavigation, ChannelDiscussionDestination } from '../../shared/channel-discussion-navigation'
import { ChannelJoinDecisions } from './channel-join-decisions'
import { ChannelAccessEditor } from './channel-access-edit'
import { ChannelPhotoUpload } from './channel-photo-upload'
import type { ChannelPhotoBinding } from '../../shared/channel-photo-upload'
import type { AccountProfile, ChatMessage, ConnectionState, DialogSummary, HistorySnapshot, LinkState, MediaSendWire, MessagePosition, Preferences, ReadStatus } from '../../shared/model'
import { notifyKindFields, withNotifyKinds, type NotifyKind, type NotifyKinds } from '../../shared/notify-kinds'
import { linkState, listRetryDelay } from './link-state'
import { comparePosition, compareTop, positionMilliseconds, withinCutoff } from '../../shared/model'
import type { PollDraft } from '../../shared/poll-draft'
import { messageReaders, readByMaxMembers, readByShown, readTimeOf } from '../../shared/read-by'
import { noReadPosition, readCovers, readCursor } from '../../shared/read-receipts'
import type { ChatBackgroundEdit, ChatBackgroundRecord } from '../../shared/chat-background'
import { BackgroundStorage } from './background-storage'
import type { BackgroundStorageRecord } from '../../shared/background-storage'
import { isPatternBackground } from '../platform/pattern-background'
import { GroupPhoto } from './group-photo'
import { DialogAvatars } from './dialog-avatars'
import { GroupPhotoUpload } from './group-photo-upload'
import type { GroupPhotoBinding } from '../../shared/group-photo-upload'
import { GroupPhotoEditor } from './group-photo-editor'
import type { GroupPhotoRequest, GroupPhotoClear, GroupPhotoResult } from '../../shared/group-photo'
import { GroupApi } from '../api/groups'
import { CloseFriendsApi } from '../api/close-friends'
import { ChannelMembershipApi } from '../api/channel-membership'
import { ChannelDeletionApi, firestoreChannelDeletion } from '../api/channel-deletion'
import { StoryBarApi } from '../api/story-bar'
import type { StoryBarResult } from '../../shared/story-bar'
import type { StoryViewRecordsResult } from '../../shared/story-view-records'
import type { GroupCreateRequest } from '../../shared/group-create'
import type { GroupMembersRequest } from '../../shared/group-members'
import type { GroupRemovalRequest } from '../../shared/group-removal'
import { GroupNameEditor } from './group-name'
import type { GroupNameEdit, GroupNameResult } from '../../shared/group-name'
import { GroupAnnouncementEditor } from './group-announcement'
import { MemberRightsEditor } from './member-rights'
import type { MemberRightsEdit, MemberRightsResult } from '../../shared/group-member-rights'
import type { GroupAnnouncementEdit, GroupAnnouncementResult } from '../../shared/group-announcement'
import type { TextForwardBatchRequest } from '../../shared/forward-text-batch'
import { forwardBatchRequest, type ForwardBatchRequest } from '../../shared/forward-batch'
import { prepareForwardBatch } from '../media/forward-batch'
import type { ParticipantAddRequest, ParticipantAddResult, ParticipantsSnapshot } from '../../shared/participants'
import { participantSnapshot, roomContactFields } from './participants'
import { ParticipantContactAdd, type ChatContactTarget } from './participant-contact-add'
import { DialogPins } from './dialog-pins'
import type { DialogPinOrderRequest, DialogPinRequest } from '../../shared/dialog-pins'
import { ManualUnread } from './manual-unread'
import { clearsUnreadMark, effectiveUnreadCount, type ManualUnreadRequest } from '../../shared/manual-unread'
import type { ContactCreateFields } from '../network/participant-contact-write'
import { FirestoreReader, takeLine } from '../network/firestore-rpc'
import { SendSuspension } from '../messaging/send-suspension'
import { ownChannels } from '../network/own-channels'
import { beforeMyLine, boolField, childId, decodeDialog, readMovesOf, decodeMessage, expiry, messagesQuery, readDialogs, historyReadable, documents, positionValue, roomMedia, timestamp, documentVersion, mapField, numberField, stringField, ReadFailure, type FirestoreDocument, type ReadDialog, type WireObject } from '../network/firestore-values'
import { decodeHiddenMessages } from './hidden-messages'
import { HiddenMessageUploads, type HideAnswer, type HideRoute } from './hidden-message-uploads'
import { ExpiredRowLines, HiddenRowLines, type HiddenRowLine, type OpenRowLines } from './hidden-row-lines'
import { HistoryReader, JumpFailure } from './history-reader'
import { EntryWait, entryNetworkFailure } from './entry-wait'
import { OutboxPump, type AccountAuthorization } from '../messaging/outbox'
import type { OutgoingSnapshot } from '../../shared/delivery'
import { ReadSync } from '../messaging/read-sync'
import { ContentReadList, ContentReads, voiceListenedReader } from '../messaging/content-read'
import { listenedRoom, type VoiceListenedSnapshot } from '../../shared/voice-listened'
import { canApplyAction, MessageActions } from '../messaging/message-actions'
import type { MessageActionRequest, MessageActionsSnapshot } from '../../shared/message-actions'
import { messageContent } from '../../shared/message-content'
import type { MediaRequest } from '../../shared/media'
import { MediaSession } from '../media/media-session'
import { OpenedFiles, type OpenedFileSystem } from '../media/opened-files'
import type { FileState } from '../../shared/media'
import { join } from 'node:path'
import type { AttachmentPickMode, AttachmentDropMode } from '../../shared/uploads'
import { AccountNotifications, type NotificationHost } from '../messaging/notifications'
import { ChannelInquiries, inquiryHasLater, inquiryLaterQuery, inquiryRoomNow, refuseInquiryForward } from './channel-inquiries'
import { InquirySends } from './inquiry-sends'
import type { NotificationHint } from '../../shared/notifications'
import { chatSearchSpace, MessageSearch } from './message-search'
import { ViewedMessage } from './viewed-message'
import { MediaFailure } from '../media/download-media'
import { PreviewInterrupted } from '../media/preview-interrupted'
import { stickerToSend } from '../media/capture-metadata'
import { OpeningRooms } from './opening-rooms'
import { localMediaVersion, previewInterrupted } from '../../shared/media'
import { RoomMedia } from './room-media'
import type { RoomMediaEnds, RoomMediaSnapshot, StripSide } from '../../shared/media-strip'
import { KeptSharedMedia } from './kept-shared-media'
import { sharedMediaSearchable, type SearchSnapshot, type SharedMediaFilter } from '../../shared/search'
import { notifyView } from '../../shared/notify-view'
import { SelfProfileSession } from './self-profile'
import { ContactsSession } from './contacts'
import { ChannelsSession, channelDocumentType } from './channels'
import { channelContentProtected } from '../../shared/copy-protection'
import { ContactDiscovery } from './contact-discovery'
import { ReplyDraft } from './reply-draft'
import { AccountPresence } from './presence'
import { PeerReadActivity } from './peer-read-activity'
import { serverNow } from '../network/server-clock'
import { recentlyDeletedMost, type RecentlyDeletedChat } from '../../shared/recently-deleted'
import { ChannelPeoplePhotos, listedPeoplePhotos } from './channel-people-photos'
import { PinnedMessages, pinForAllFailureText } from './pinned-messages'
import { DeferredMessages, deferredCollections, deferredFields, type DeferredCheck, type LocalDeferred } from './deferred-messages'
import { ChatTyping, DialogTyping, typingFollowed, type ListTypingEntry } from './chat-typing'
import { ChannelPostNotices } from './channel-post-notices'
import { ChannelNewPosts } from './channel-new-posts'
import { ChatTopNotices, chatTopsOf } from './chat-top-notices'
import { contactJoinedMutedOf, defaultReactionSettings, ReactionNotices, ReactionNotifications, reactionNoticesEnabled, reactionSettingsOf, type ReactionSettings } from '../messaging/reaction-notifications'
import type { ReactionSettingsPatch } from '../../shared/reaction-settings'
import { reactionSeenAllowed } from '../../shared/reaction-seen'
import type { NotificationCommand } from '../storage/notification-protocol'
import { callMorseFunction } from '../network/morse-callable'
import type { InquiryBanEdit } from '../../shared/inquiry-bans'
import { DirectStartMemory, directStartAnswer, type DirectStart, type BlockTarget } from '../../shared/account-tools'
import { PhotoAddresses, registerPhotoAddresses, sharedSwitch } from './photo-addresses'
// MorseAppConfig MorseOfficialSupport.uid: the customer support account every app opens a chat with.
import { FirstList } from './first-list'
import { InquiryRows } from './inquiry-rows'
import { ChannelJoinApprovals } from './channel-join-approvals'
import { ChatFolderWatch } from './chat-folder-watch'
import { DialogPreferenceWatch } from './dialog-preference-watch'
import { DialogPreferenceSends } from './dialog-preference-sends'
import { CloudDrafts, firestoreCloudDrafts } from './cloud-drafts'
import { ChannelStories } from './channel-stories'
import { DiscussionAvatars } from './discussion-avatars'
import { PersonalChannels } from './personal-channel'
import { PostCards } from './post-cards'
import { forgetDeletedPostDrafts } from './comment-draft-sweep'
import { PhotoPreviews } from '../media/photo-previews'
import { DeletedPhotoCache } from '../media/deleted-photo-cache'
import { HeldMessages, readMessage, takeHeldLine, takeOwnWords } from './held-messages'
import { HiddenChats, decodeHistoryClears, emptyRevokedDirect, markClearedTop, unwrittenDirect, withLocalDeletion } from './hidden-chats'
import { millisDown } from '../../shared/history-clears'
import { HiddenMessages } from './hidden-messages'
import { ChatFlags } from './chat-flags'
import { StickerPacks } from './sticker-packs'
import { stickerPackItemURL } from '../../shared/sticker-packs'
import { StickerLibrary } from './sticker-library'
import { ServerTranslator } from '../messaging/server-translation'
import { menuTranslatable, translationRoom, translationTarget, translationText, type TranslationResult } from '../../shared/translation'
import { featureAccessPath, featureOn, type FeatureSwitchName } from '../api/feature-switch'
import { downloadMedia, storageRange } from '../media/download-media'
import { VideosAhead } from '../media/videos-ahead'
import { ContactFlags } from './contact-flags'
import type { PostLiker, PostLikersRequest, PostLikersSnapshot } from '../../shared/post-likers'
import { maxStickerBytes, stickerContentType, stickerKind, stickerLibraryURL, type StickerDraw, type StickerItem, type StickerKind } from '../../shared/stickers'
import { SendingMedia } from '../messaging/sending-media'
import type { ContactFlagCommand } from '../storage/contact-flag-table'
import { generalCategoryId, type ForumCategory } from '../../shared/forum'
import { deleteTopicMessages, TopicDeletions, TopicDeletionStop } from './forum-topic-deletion'
import { ChatListTops, expiredTop } from './chat-list-tops'
import { messageListPreview, rowSender } from '../../shared/chat-list-preview'
import { ChannelReadMarks } from './channel-read-marks'
import type { ChatFlagCommand } from '../storage/chat-flag-table'
import { maxHiddenMessagesPerCall, type HiddenMessageCommand } from '../storage/hidden-message-table'
import { roundVideoSide, type RoundVideoSendRequest } from '../../shared/round-video'
import { channelDiscussionReference } from './channel-discussion-reference'
import type { HiddenChatCommand } from '../storage/hidden-chat-table'
import { recordDeferredStep } from '../platform/deferred-diagnostics'
import { recordHistoryStep } from '../platform/history-diagnostics'
import { recordConnectionStep } from '../platform/connection-diagnostics'
import { EventReminders } from './event-reminders'
import type { EventReminderRequest } from '../../shared/chat-event'
import { scheduleWindow, withLate, type DeferredKind, type DeferredWhen, type DeferredMessagesSnapshot, type DeferredSendRequest, type ForwardScheduleRequest, type ForwardScheduleResult } from '../../shared/deferred-send'
import { copiesWritable, copyStateOf, draftSourcesLeft, forwardCopyId, forwardQueueFields, leftForSendNow, prepareForwardCopies, writeForwardCopies, type CopyState, type ForwardCopyEntry } from './scheduled-forward'
import { blockedPeerOf, hideReadTimeOf, roomMarkShown } from '../../shared/account-tools'
import { serverDoes } from '../../shared/server-parts'
import { NotEmitted } from '../network/contracts'
import type { StoredIntent } from '../storage/delivery-protocol'
import type { QueuedSend } from '../storage/upload-protocol'
import { onlineSendRefusal, onlineSendRefusalText, type ForwardSheetScheduleRequest } from '../../shared/forward-sheet'
import { freePinLimit, premiumPinLimit, type PinMessageRequest, type PinnedMessagesSnapshot } from '../../shared/pinned-messages'
import { canReply, type ReplyBinding, type ReplyDraftSnapshot } from '../../shared/reply-draft'
import { canForwardMessage, canForwardMedia, canForwardText, forwardComment, forwardedCopy, forwardHeaderOf, savedMessagesFirst, type ForwardDrop, type ForwardProgress, type ForwardRequest, type ForwardSource, type ForwardTarget } from '../../shared/forward'
import { channelShareText, type ChannelPostForwardRequest, type ChannelShareRequest } from '../../shared/channel-share'
import { prepareForwardMedia, type ForwardMediaSource } from '../media/forward-media'
import { ForwardDrafts, ForwardPreviewKey, readDraftSources, type HeldForwardDraft } from './forward-drafts'
import { groupInviteLinkAllowed, reusableGroupInvite, type GroupInviteSendRequest } from '../../shared/group-add-privacy'
import type { GroupInviteJoin } from '../../shared/group-invite'
import { openWords, planPostShare, postToShare, type PostToShare } from './channel-post-share'
import { ChannelForwardShare, ForwardMediaShare, channelForwardMediaSwitch, channelPostShareSwitch, groupAddPrivacySwitch, groupInviteLinksSwitch, newMemberHistorySwitch, switchRead, chatMediaGsSwitch, channelPostCopies, channelPostCopyable, channelPostWords, forwardShareSwitch, gsCopiesSwitch, type ShareStep } from './forward-media-share'
import { forwardedText, shownWords, type EventFields } from '../../shared/event-date'
import type { NoteFields } from '../../shared/note-message'
import { forwardDraftSources, forwardPreviewBase, type ForwardDraftItem, type ForwardDraftView } from '../../shared/forward-draft'
import { inquiryChatMessage, inquiryIdentifier, ownerRowId, subscriberRowId, inquiryOfQueueChatId, inquiryQueueChatId, type InquiryContactRequest, type InquiryForwardOutcome, type InquiryForwardRequest, type InquiryForwardRoom, forwardWireSource } from '../../shared/channel-inquiries'
import { outgoingText, trimChatInput } from '../../shared/validation'
import { tr } from '../../shared/i18n'
import { closeMessagePoll, listPollVoters } from '../network/attachment-api'
import type { DialogPreferenceChange } from '../network/dialog-preference-write'
import { muteForever, preferenceState } from '../network/dialog-preference-write'
import type { ChoiceBefore } from '../storage/dialog-choice-table'
import { muteUntilFor } from '../../shared/mute-for'
import type { VideoEdit } from '../media/attachment-staging'
import { rememberedImage, restorePictures } from './userpic-images'
import { avatarDisplayLimits, signedKey } from './profile-photo'
import { registerUserpicCache, UserpicCache } from './userpic-cache'
import { MediaCache, registerMediaCache } from './media-cache'
import { InquiryNotifications } from './inquiry-notifications'
import { PeerPhotoAlbum } from './peer-photo-album'
import { peerProfilesFor, publicProfilePath } from './peer-profiles'
import { StoryMediaCache } from './story-media-cache'
import { reachability, systemNetwork } from '../network/reachability'
import { RoomPresence } from './room-presence'
import { ChannelOperations } from './channel-operations'
import { chatDeleteRoute, HistoryClears, type HistoryClearSession } from './history-clears'
import { KeptHistories } from './kept-histories'
import { HistoriesAhead } from './rooms-ahead'
import type { LeftPlace } from '../../shared/left-place'
import { supportConfigPath, supportTarget, supportUidOf } from './support-account'
import { directChatId } from '../messaging/direct-chat-id'
import { cutWhole } from '../../shared/cut-whole'

// A3: a duration as one of a few bands, so the diagnostic line repeats per band rather than per millisecond.
export function unreadJumpTime(ms: number): string { return ms < 500 ? '<0.5s' : ms < 1000 ? '0.5-1s' : ms < 2000 ? '1-2s' : ms < 5000 ? '2-5s' : '>5s' }

export interface AccountEvents {
  storyStealth(): boolean
  canRead(): boolean
  // #989: whether this is the account the window shows; only its rooms are read ahead.
  inWindow?(): boolean
  // Self-review 4 S3: the window really left (blurred, hidden, minimized, screen locked, another account) — not a menu over it.
  windowAway?(): boolean
  // The banner host, plus the way a 1:1 inquiry room is opened from one (a chat opens by its id).
  notifications: Omit<NotificationHost, 'foreground'> & { openInquiry(channelId: string, inquiryId: string): void; openChannel(channelId: string): void
    // Decide-73 Q7: an inquiry row (sub_inq_<inquiry> · own_inq_<channel>, inquiry-row-state.ts) this account muted in the window.
    mutedInquiryRow?(id: string): boolean }
  changed(): void
  // #716: this account's store was damaged and a new one was started.
  storeStartedAnew?(): void
  // #841: a chat that is gone took messages still waiting to go with it.
  droppedWithChat?(title: string, count: number): void
  // #861: what became of a profile save whose answer never came.
  profileAnswered?(saved: boolean, message: string): void
  history(chatId: string, snapshot: HistorySnapshot): void
  search(chatId: string, snapshot: SearchSnapshot): void
  roomMedia(chatId: string, snapshot: RoomMediaSnapshot): void
  outgoing(chatId: string, snapshot: OutgoingSnapshot): void
  reply(chatId: string, snapshot: ReplyDraftSnapshot): void
  // B530: another device's draft of an open chat; the field takes it only while empty (compose.tsx).
  cloudDraft(chatId: string, text: string, previous: string | null, offer?: boolean): void
  actions(chatId: string, snapshot: MessageActionsSnapshot): void
  mediaProgress(requestId: string, loaded: number, total: number | null): void
  // F2: a file bubble's fetching, and the system that opens what it fetched.
  fileState(chatId: string, messageId: string, index: number, state: FileState): void
  files: OpenedFileSystem
  forwardProgress(progress: ForwardProgress): void
  // F-forward: the forward waiting in a chat's field was set, changed or taken away.
  forwardDraftChanged?(chatId: string): void
  // Review 11:3x Q6: a scheduled attachment of this chat went up past its time and goes at once.
  queuedLate?(chatId: string): void
  widerBlockLimited?(): void
  folderChangeRefused?(change: FolderChange['kind']): void
  noteChangeRefused?(change: NoteChange['kind']): void
  // B277 ②: the stories row changed (story-bar.ts listens to it).
  storyBar?(result: StoryBarResult): void
  // B550: the own story's counts and open viewer list changed.
  storyViewRecords?(result: StoryViewRecordsResult): void
  // B488: this account's own name or userId as its profile was just read (tdesktop Session's user, main_session.cpp:205).
  ownProfile?(profile: AccountProfile): void
}

// Authentication alone owns Socket.IO registration. Server history remains
// separate from the durable local send-intent ledger.
// B534: an entry jump waits for the chat's live listen (HistoryReader.whenLive), but not for ever — a listen that does
// not answer within 15 s leaves the jump to try with the page there is. B598 gap 2 (나-2): nor when that listen has
// ended with an error since it resumed (whenLive answers at once then).
function liveOrLater(history: { whenLive(): Promise<void> }): Promise<void> {
  return Promise.race([history.whenLive(), new Promise<void>(done => { setTimeout(done, 15000).unref?.() })])
}

// Where a queued send goes (AccountSession.deferredTarget).
type DeferredTarget = { reader: FirestoreReader; dialog: DialogSummary; recipientId: string }
// gRPC ALREADY_EXISTS, as a Firestore write under currentDocument exists:false answers a document already there.
const grpcAlreadyExists = 6
// A scheduled forward's failure as the composer shows it: a lost result says so; a write's code only goes to the log
// (review 11-05 16:2x); a refusal of this app's own («지금 보내기로만» · the draft gone) keeps its words.
function forwardScheduleFailure(error: unknown, kind: DeferredKind): Error {
  const failure = error as { uncertain?: boolean; code?: number }
  recordDeferredStep('forward-failed', `${kind} grpc-${failure.code ?? 0}`)
  return new Error(failure.uncertain ? tr('예약 결과를 확인하지 못했습니다. 예약된 메시지 목록을 확인해 주세요.') : (failure.code === undefined ? ownText(error) : null) ?? tr('메시지를 보내지 못했어요.'))
}
// How long after a room was had back a file the server refuses is asked for again rather than taken as gone.
const filesSettleMs = 2 * 60_000
export class AccountSession {
  private reader: FirestoreReader | null = null
  // Decide-86c U1 · U2: reads and marks decided here, shown before the server's recount.
  private readonly localReads: LocalReads
  private generation = 0
  private revision = 0
  private closed = false
  private readonly stopReachability: () => void
  // chats/{id}/watchers/{uid}: the room this account is in, as iOS publishes it (room-presence.ts).
  private readonly roomPresence: RoomPresence
  private connection: ConnectionState = 'offline'
  // A15-5: the message server's socket, shown in the list and the chat title; nothing waits for it.
  private socket: ConnectionState = 'offline'
  private status: ReadStatus = 'loading'
  private message = ''
  private chatRows = new Map<string, FirestoreDocument>()
  private pinRows = new Map<string, FirestoreDocument>()
  private chatsCurrent = false
  // B100: the chat list has been current once since the account opened (before that it is catching up: «업데이트 중…»).
  private listEverCurrent = false
  // #811: the inquiry rows and what this account cleared of them, which a list shown from nothing waits a moment for (first-list.ts); #906: so do the
  // messages kept for this account alone, whose rooms are among the rows.
  private clearsKnown = false
  private readonly firstList = new FirstList(() => this.clearsKnown && this.inquiryRows.known && this.held.told, () => { if (!this.closed) this.events.changed() })
  get firstListHeld(): boolean { return this.firstList.held }
  // B100: a list that stopped on an error listens again by itself, a little later each time (listRetryDelay).
  private listRetry: ReturnType<typeof setTimeout> | undefined
  private listAttempts = 0
  // P2 gaps-20 #12: when the stopped list listens again (the window counts down to it, tdesktop lng_reconnecting).
  private listRetryAt: number | null = null
  private pinsCurrent = false
  private index = new Map<string, ReadDialog>()
  private list: DialogSummary[] = []
  // A dialog that is open without being in the list. Telegram keeps a History per peer whether or not it is in the
  // chat list (tdesktop Data::Session::history(peer), History::inChatList), so a chat deleted here, or one with no
  // message left, still opens from the contact as an empty chat and returns to the list with its next message.
  private unlistedOpen: string | null = null
  private selected: HistoryReader | null = null
  // B598 gap 2: a notice's message not reached for the network, gone to once the room is live again (entry-wait.ts).
  private readonly entryWait = new EntryWait(() => this.selected)
  // B87: the last messages of the chats opened last, shown again at once when one opens (kept-histories.ts).
  private readonly keptHistories = new KeptHistories()
  // #989: what comes to a closed room is read as it comes and put with what is kept of it (rooms-ahead.ts).
  private readonly ahead = new HistoriesAhead({
    uid: () => this.profile.uid, kept: this.keptHistories, reader: () => this.reader,
    room: (chatId, open) => this.closed || this.locked || this.status !== 'ready' || (!open && this.selected?.dialog.summary.id === chatId) || this.events.inWindow?.() === false ? null : this.index.get(chatId) ?? null,
    hidden: (chatId, messageId) => this.hiddenMessages.has(chatId, messageId)
  })
  private readAhead(): void { if (!this.closed && !this.locked && this.status === 'ready') this.ahead.listed(this.list) }
  nearRoom(chatId: string): void { if (!this.closed && !this.locked && this.status === 'ready') this.ahead.near(chatId) }
  // The window came to this account: what waited in its rooms is read as they stand.
  enterWindow(): void { this.readAhead(); if (!this.closed && !this.locked) this.channelInquiries.roomsListed(this.inquiryRows.newest()) }
  private search: MessageSearch | null = null
  // #387: the open room's photos and videos the viewer has read past the window; gone with the room, the lock or the session.
  private roomMedia: RoomMedia | null = null
  private readonly keptSharedMedia = new KeptSharedMedia()
  private readonly delivery: OutboxPump
  // Per chat, the ids its messages still on their way answer (B46: quoted by the history like sent replies).
  private readonly localReplies = new Map<string, string[]>()
  readonly voiceDraftStorage:VoiceDraftStorage
  readonly backgroundStorage: BackgroundStorage
  // B408 S2: anyone's stories this account may see, and their media.
  readonly peerStories: PeerStories
  readonly peerStoryPhoto: PeerStoryPhoto
  readonly peerStoryVideo: PeerStoryVideo
  readonly peerStoryPhotoAudio: PeerStoryPhotoAudio
  // B416 B: the row's to-open stories fetched ahead while the row is on screen (story-preloader.ts).
  readonly storyPreloader: StoryPreloader
  private storyRowShown = false
  readonly storyViewRecords: StoryViewRecords
  readonly storyHiddenAudience: StoryHiddenAudience
  readonly noteEditComparison: NoteEditComparison
  readonly storyPublication: StoryPublication
  readonly storyVideoUpload: StoryVideoUpload
  readonly storyReplyDraft: StoryReplyDraft
  readonly presence: AccountPresence
  // B467d: a 1:1 read that a live list snapshot brings is the other person's activity (peer-read-activity.ts).
  private readonly peerReads: PeerReadActivity
  readonly channelPeople: ChannelPeoplePhotos
  readonly userpics: UserpicCache
  private readonly videosAhead: VideosAhead
  // #170 C: other people's pictures by the server's rule (profilePhotosFor), reached by the loaders through the credentials.
  readonly photoAddresses: PhotoAddresses
  private readonly photoPrivacyRead: () => Promise<boolean | null>
  // #173: the server's switch for the «메시지» row (one shared read; «could not read» is not «on»).
  private readonly messagePrivacyRead: () => Promise<boolean | null>
  private readonly widerBlockRead: () => Promise<boolean | null>
  private readonly inquiryBlockRead: () => Promise<boolean | null>
  private readonly recentlyDeletedRead: () => Promise<boolean | null>
  private readonly recentlyDeletedBothRead: () => Promise<boolean | null>
  private readonly channelIdentityRead: () => Promise<boolean | null>
  private readonly noteChecklistsRead: () => Promise<boolean | null>
  private readonly noteShelfRead: () => Promise<boolean | null>
  private readonly discussionSizeRead: () => Promise<boolean | null>
  private readonly pollMakingRead: () => Promise<boolean | null>
  private readonly seoulUploadRead: () => Promise<boolean | null>
  readonly mediaFiles: MediaCache
  // A room's new message shows the banner a chat's message shows; this window has no push of its own.
  private readonly inquiryNotifications: InquiryNotifications
  // The profile pictures this device has seen of each person, and the one the viewer is showing now.
  readonly peerPhotos: PeerPhotoAlbum
  private readonly pins: PinnedMessages
  private readonly deferred: DeferredMessages
  private readonly typing: ChatTyping
  private readonly listTyping: DialogTyping
  private eventReminders: EventReminders | null = null
  readonly storyHiddenChange: StoryHiddenChange
  readonly storyPrivacyMove: StoryPrivacyMove
  readonly storyRemoval: StoryRemoval
  readonly storyCaptionSave: StoryCaptionSave
  readonly noteTextSaves: NoteTextSaves
  readonly noteCreation: NoteCreation
  readonly channelCreation: ChannelCreation
  readonly postCreation: ChannelPostCreation
  readonly commentCreation: ChannelCommentCreation
  readonly discussionJoin: ChannelDiscussionJoin
  readonly groups: GroupApi
  readonly closeFriendsApi: CloseFriendsApi
  readonly channelMembershipApi: ChannelMembershipApi
  readonly channelDeletionApi: ChannelDeletionApi
  readonly storyBarApi: StoryBarApi
  readonly accountTools: AccountToolsApi
  readonly twoStep: TwoStepSettingsApi
  /// The account's new-chat auto-delete default, read once per session; null until that read lands.
  private accountAutoDeleteSeconds: number | null = null
  // "나에게만 삭제": the moment each room was deleted on this device (hidden_chats).
  private readonly hiddenChats: HiddenChats
  private readonly hiddenMessages: HiddenMessages
  private readonly hiddenUploads: HiddenMessageUploads
  private readonly hiddenRowLines: HiddenRowLines
  private readonly expiredRowLines: ExpiredRowLines
  // #1182 («앱이 알 것» 3): which time each room was had back, and until when its files may still be refused; one that was so when the list came has none.
  private backRooms = new Map<string, { which: string; until: number }>()
  private readonly chatFlags: ChatFlags
  private readonly contactFlags: ContactFlags
  private readonly stickerLibrary: StickerLibrary
  private serverTranslation = false
  private readonly serverTranslator: ServerTranslator
  private readonly stickerMessageBytes: (chatId: string, messageId: string, version: string, signal: AbortSignal) => Promise<Buffer>
  // A sticker message's bytes hashed once, so its menu knows at once the next time whether it is a favourite.
  private readonly stickerMessageIds = new Map<string, string>()
  private readonly stickerPacks: StickerPacks
  private likers: (Omit<PostLikersSnapshot, 'items'> & { items: (Omit<PostLiker, 'photo'> & { photoURL: string | null })[] }) | null = null
  // markMorseReactionSeen acknowledgements sent (chatId -> messageId:reactionVersion), hidden from the list at once.
  private readonly seenReactions = new Map<string, string>()
  private readonly topicDeletions: TopicDeletions
  private readonly chatListTops = new ChatListTops()
  private readonly unarchivedNotices = new Set<string>()
  // #172: chats the server archived and muted as new chats from strangers (contracts/archive-unknown.md §3).
  private readonly autoArchived = new Set<string>()
  private rowExpiryTimer: ReturnType<typeof setTimeout> | null = null
  private readonly channelReadMarks: ChannelReadMarks
  readonly channelInquiries: ChannelInquiries
  // The chat list's 1:1 inquiry rooms, watched for the whole session.
  readonly inquiryRows: InquiryRows
  // Messages sent into inquiry rooms that the server has not accepted yet, kept on the device (inquiry-sends.ts).
  readonly inquirySends: InquirySends
  private readonly sendSuspension: SendSuspension
  // B269: what each message this device sends is drawn from, and its server copy after it (B264's stickers among them).
  private readonly sendingMedia = new SendingMedia()
  // Likes, new words and deletes of channel posts and comments, kept until the server shows them (channel-operations.ts).
  readonly channelOperations: ChannelOperations
  readonly historyClears: HistoryClears
  // The account's chat folders, followed for the whole session.
  private readonly folders: ChatFolderWatch
  private readonly joinApprovals: ChannelJoinApprovals
  private readonly dialogPreferences: DialogPreferenceWatch
  // #906: what the server keeps for this account alone (held-messages.ts).
  private readonly held: HeldMessages
  private readonly dialogPreferenceSends: DialogPreferenceSends
  private readonly cloudDrafts: CloudDrafts
  // A channel discussion row's picture, read from the channel itself.
  readonly discussionAvatars: DiscussionAvatars
  // Telegram's automatic media download: the pictures of the photo messages on screen.
  readonly photoPreviews: PhotoPreviews
  // Review 12-02 15:3x ① (P3 ③): the pictures of messages gone from the open room leave the cache (deleted-photo-cache.ts).
  private readonly deletedPhotos: DeletedPhotoCache
  readonly videoFrames: VideoFrames
  readonly roundLoops: RoundLoops
  readonly channelFilms: ChannelFilms
  private readonly draftReply: ReplyDraft
  private readonly reads: ReadSync
  // #179: «played» of voice and round video messages — what this device played (told once, the device first), the open
  // group's own list, and the switch with its `since` (content-read.ts).
  private readonly contentReads: ContentReads
  private readonly contentReadList: ContentReadList
  private voiceListened: { on: boolean; since: number | null } = { on: false, since: null }
  private voiceListenedRead: (() => Promise<{ on: boolean; since: number | null }>) | null = null
  private contentReadOpen: string | null = null
  private readonly actions: MessageActions
  private readonly notifications: AccountNotifications
  private readonly channelPosts: ChannelPostNotices
  private readonly channelNewPosts: ChannelNewPosts
  private readonly chatTops: ChatTopNotices
  // B545: the unseen reactions' notices (null while reactionNoticesEnabled is off) and users/{uid}/settings/notify.reactions.
  private readonly reactionNotices: ReactionNotices | null
  private reactionSettings: ReactionSettings = defaultReactionSettings
  // Release security pass 12-01 P3: until the account's own choice is read once (the watch's first snapshot — sent even when
  // the document is missing), a reaction notice says only that one came: the defaults would name who reacted and quote it.
  private reactionSettingsRead = false
  private reactionSettingsWatch: { reader: FirestoreReader; stop(): void } | null = null
  readonly media: MediaSession
  private readonly viewed: ViewedMessage
  readonly files: OpenedFiles
  readonly selfProfile: SelfProfileSession
  // B488: the account's name as Settings::AccountsList draws it — its session's own user as last read (tdesktop
  // settings_information.cpp:803-818; a user keeps its name through a reconnect), else what its sign-in saved. The one
  // rule for every list of accounts.
  private ownName: AccountProfile | null = null
  get account(): AccountProfile { return { ...(this.ownName ?? this.profile) } }
  private tellOwnProfile(): void {
    // Its first callbacks can come while it is still being made, before it is this session's.
    const own = (this.selfProfile as SelfProfileSession | undefined)?.snapshot
    if (!own || own.status !== 'ready' || !own.profile) return
    if (this.ownName?.userId === own.profile.userId && this.ownName.displayName === own.profile.displayName) return
    this.ownName = { uid: this.profile.uid, userId: own.profile.userId, displayName: own.profile.displayName }
    this.events.ownProfile?.({ ...this.ownName })
  }
  readonly contacts: ContactsSession
  private readonly discussionHistory: ChannelDiscussionHistory
  readonly channels: ChannelsSession
  readonly channelPublicPreview: ChannelPublicPreview
  readonly ownStories: OwnStories
  readonly spaceNotes: SpaceNotesReader
  readonly channelDiscovery: ChannelDiscovery
  // The channel a profile shows (users/{uid}.personalChannelId) and the chooser's list of this account's channels.
  readonly personalChannels: PersonalChannels
  // #993: the posts shared as cards that are on screen (shared/post-card.ts).
  readonly postCards: PostCards
  readonly channelHome: ChannelHome
  readonly hiddenPosts: HiddenPosts
  // #704: the names of people no longer in a group, and in which rooms they were asked for — those hold them from then on.
  private readonly leftNames = new LeftNames({
    read: uid => {
      if (this.closed || this.locked || !this.reader) return Promise.reject(new Error('No line'))
      return this.reader.getDocument(publicProfilePath(uid), AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35000)]))
    },
    store: command => this.delivery.leftNameState(command),
    changed: () => { if (!this.closed && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() } }
  })
  private readonly leftIn = new Map<string, Set<string>>()
  // #1079: what was changed in the chat folders, until the server has it.
  private readonly folderChanges = new FolderChanges({
    store: command => this.delivery.folderChangeState(command),
    ready: () => !this.closed && !this.locked,
    write: change => { const reader = new FirestoreReader(this.credentials); return writeFolderChange(reader, this.profile.uid, change, AbortSignal.timeout(35000)).finally(() => reader.close()) },
    changed: () => { if (!this.closed) this.events.changed() },
    refused: change => { if (!this.closed) this.events.folderChangeRefused?.(change.kind) }
  })
  // #1148: what was done to the notes and their folders, until the server has it.
  private readonly noteChanges = new NoteChanges({
    store: command => this.delivery.noteChangeState(command),
    ready: () => !this.closed && !this.locked,
    write: async change => {
      // A save still on its way of words that go with the note ends first: it would find the note gone and make a new one of them.
      if (change.kind === 'trash') await Promise.all(change.notes.filter(note => note.draft || note.sent).map(note => this.noteTextSaves.stop(note.noteId)))
      const reader = new FirestoreReader(this.credentials)
      return writeNoteChange(reader, this.profile.uid, change, AbortSignal.timeout(120000)).finally(() => reader.close())
    },
    changed: () => { if (!this.closed) this.events.changed() },
    // A deleted note's unsaved words are its draft's again, and go from there.
    refused: change => { if (!this.closed) { void this.noteTextSaves.resume(); this.events.noteChangeRefused?.(change.kind) } }
  })
  // #1003: blocks that take in the person's other accounts, until the server has taken each.
  private readonly widerBlocks = new WiderBlocks({
    store: command => this.delivery.widerBlockState(command),
    widen: peerUid => this.closed || this.locked ? Promise.reject(new Error('Locked'))
      : callMorseFunction(this.credentials, 'widenMorseBlock', { peerUid }, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35000)])),
    limitedLate: () => this.events.widerBlockLimited?.()
  })
  // The people who saw one's own story and are no contacts, read while «조회한 사람» is open. Who they were is not kept on this device.
  private readonly viewerNames = new LeftNames({
    read: uid => {
      if (this.closed || this.locked || !this.reader) return Promise.reject(new Error('No line'))
      return this.reader.getDocument(publicProfilePath(uid), AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35000)]))
    },
    store: async () => [] as never,
    changed: () => { if (!this.closed && !this.locked) this.storyViewRecords.named() }
  }, 8)
  // Contract §5 (#561): never the person behind a channel — the owner of its discussion room, and nobody at all there while
  // the room does not say who that is.
  private mayNameLeft(dialog: ReadDialog, uid: string): boolean {
    const { kind, id, discussion } = dialog.summary, voice = dialog.channelVoice?.uid
    return kind === 'group' && Boolean(uid) && uid !== this.profile.uid && uid !== voice && (Boolean(voice) || !(discussion || id.startsWith('channel_discuss_')))
  }
  private leftName(dialog: ReadDialog, uid: string): string {
    if (!this.mayNameLeft(dialog, uid)) return ''
    const room = this.leftIn.get(dialog.summary.id) ?? new Set<string>()
    this.leftIn.set(dialog.summary.id, room.add(uid))
    return this.contacts.personName(uid) || this.leftNames.name(uid)
  }
  readonly channelStories: ChannelStories
  readonly contactDiscovery: ContactDiscovery
  private readonly participantAdd: ParticipantContactAdd
  private readonly groupName: GroupNameEditor
  readonly channelJoinDecisions: ChannelJoinDecisions
  readonly channelAccess: ChannelAccessEditor
  readonly channelPhotoUpload: ChannelPhotoUpload
  readonly groupPhotoUpload: GroupPhotoUpload
  private readonly groupPhoto: GroupPhoto
  readonly storyMedia = new StoryMediaCache()
  readonly dialogAvatars: DialogAvatars
  private readonly groupPhotoEditor: GroupPhotoEditor
  private readonly groupAnnouncement: GroupAnnouncementEditor
  // #100 ③: the creator's «멤버 권한» saves, and whether the server takes them (group_member_rights; last answer kept for the
  // public group's name rule — off until read).
  private readonly memberRightsEditor: MemberRightsEditor
  private readonly memberRightsRead: () => Promise<boolean | null>
  private memberRightsOn = false
  readonly dialogPins: DialogPins
  readonly manualUnread: ManualUnread
  private locked = false
  private readonly forwardPreview = new ForwardPreviewKey()
  private readonly forwardDrafts = new ForwardDrafts(chatId => { if (!this.closed) this.events.forwardDraftChanged?.(chatId) })
  private forwardPreparation: { request: ForwardRequest | ForwardBatchRequest; validate(): void; abort: AbortController; committing: boolean; task: Promise<void> | null; draft?: true } | null = null
  // #655: the field's forward on its way, from the press until its copies are queued.
  private draftSend: { chatId: string; revision: number; abort: AbortController; stopped: boolean } | null = null
  // A forward into rooms, which is sent rather than queued: one at a time, as the queued ones are.
  private inquiryForward: Promise<void> | null = null
  private participantSelection: { chatId: string; requestId: string } | null = null

  constructor(readonly profile: AccountProfile, private readonly credentials: AccountAuthorization, private readonly events: AccountEvents,
    directory: string, previousClose: Promise<void>) {
    this.localReads = new LocalReads(profile.uid)
    // Every picture loader of this account reaches the account's cache file through its credentials.
    this.userpics = new UserpicCache(command => this.delivery.userpicState(command))
    registerUserpicCache(credentials, this.userpics)
    // Bundle 0315 security pass P2: one shared read; «could not read» (null) is never «off».
    this.photoPrivacyRead = sharedSwitch(switchRead(credentials, profile.uid, 'profile_photo_privacy'))
    this.messagePrivacyRead = sharedSwitch(switchRead(credentials, profile.uid, 'message_privacy'))
    this.widerBlockRead = sharedSwitch(switchRead(credentials, profile.uid, 'wider_block'))
    this.inquiryBlockRead = sharedSwitch(switchRead(credentials, profile.uid, 'inquiry_block_hide'))
    this.recentlyDeletedRead = sharedSwitch(switchRead(credentials, profile.uid, 'recently_deleted'))
    this.recentlyDeletedBothRead = sharedSwitch(switchRead(credentials, profile.uid, 'recently_deleted_both'))
    this.channelIdentityRead = sharedSwitch(switchRead(credentials, profile.uid, 'channel_identity'))
    this.noteChecklistsRead = sharedSwitch(switchRead(credentials, profile.uid, 'note_checklists'))
    this.noteShelfRead = sharedSwitch(switchRead(credentials, profile.uid, 'note_shelf'))
    this.discussionSizeRead = sharedSwitch(switchRead(credentials, profile.uid, 'discussion_size'))
    this.pollMakingRead = sharedSwitch(switchRead(credentials, profile.uid, 'poll_making'))
    this.seoulUploadRead = sharedSwitch(switchRead(credentials, profile.uid, 'seoul_media_upload'))
    this.memberRightsRead = sharedSwitch(switchRead(credentials, profile.uid, 'group_member_rights'))
    this.photoAddresses = new PhotoAddresses(profile.uid, uids => callMorseFunction(credentials, 'profilePhotosFor', { uids }, AbortSignal.any([credentials.signal, AbortSignal.timeout(30000)]), { limit: 512 * 1024 }),
      () => this.closed || this.locked ? Promise.resolve(null) : this.photoPrivacyRead(), Date.now, this.switchMemory('profile_photo_privacy'), (uid, address) => this.userpics.keepRule(uid, address))
    registerPhotoAddresses(credentials, this.photoAddresses)
    this.peerPhotos = new PeerPhotoAlbum(credentials, command => this.delivery.peerPhotoState(command), () => { if (!this.closed) events.changed() })
    // Every media loader of this account reaches the account's file cache the same way.
    this.mediaFiles = new MediaCache(command => this.delivery.mediaCacheState(command))
    registerMediaCache(credentials, this.mediaFiles)
    this.videosAhead = new VideosAhead(credentials, this.mediaFiles)
    // B360: the loaders that decide by themselves (channel pictures) read the person's limits as they are now.
    registerAutoDownload(credentials, () => events.notifications.preferences().autoDownload)
    this.channelReadMarks = new ChannelReadMarks((channelId, position, postId) => {
      const reader = this.reader
      if (this.closed || this.locked || !reader) return Promise.reject(new Error('Account not ready'))
      return reader.writeChannelReadMark(this.profile.uid, channelId, position, postId, this.credentials.signal)
    })
    this.topicDeletions = new TopicDeletions((chatId, categoryId, stop) => this.deleteTopic(chatId, categoryId, stop),
      () => !this.closed && !this.locked && this.connection === 'ready' && Boolean(this.reader),
      () => { if (this.closed) return; if (this.chatsCurrent && this.pinsCurrent) this.rebuild(); else this.events.changed() })
    this.discussionHistory = new ChannelDiscussionHistory(profile.uid, credentials.signal, () => { if (!this.closed && this.chatsCurrent && this.pinsCurrent) this.rebuild() })
    this.selfProfile = new SelfProfileSession(profile.uid, credentials, () => { if (!this.closed) { this.kindsLooked(); this.tellOwnProfile(); this.roomMarkChanged(); events.changed() } }, (command, validate) => this.delivery.profilePhotoState(command, validate),
      (peer, raw) => this.peerPhotos.remember(peer, raw), (saved, message) => { if (!this.closed) events.profileAnswered?.(saved, message) })
    this.contacts = new ContactsSession(profile.uid, credentials, () => { if (!this.closed) { this.renameDialogs(); this.roomMarkChanged(); if (this.contacts.blocked) this.widerBlocks.listed(this.contacts.blocked); this.dialogAvatars?.prune(); events.changed() } }, (command, validate) => this.delivery.contactState(command, validate), (peer, raw) => this.peerPhotos.remember(peer, raw))
    this.channels = new ChannelsSession(profile.uid, credentials, () => { this.channelJoinDecisions?.prune(); this.channelAccess?.prune(); this.channelPhotoUpload?.prune(); this.channelHome?.listChanged(); if (!this.closed) events.changed() },
      ids => this.channelsListed(ids))
    this.ownStories = new OwnStories(profile.uid, credentials, () => !this.closed && !this.locked, () => { if (!this.closed) events.changed() })
    this.spaceNotes = new SpaceNotesReader(profile.uid, credentials, () => !this.closed && !this.locked, () => { if (!this.closed) events.changed() }, this.noteChanges, () => this.switchSoon('note_shelf', this.noteShelfRead))
    this.channelDiscovery = new ChannelDiscovery(credentials, () => !this.closed && !this.locked, () => { if (!this.closed) events.changed() })
    this.personalChannels = new PersonalChannels(profile.uid, credentials, () => { if (!this.closed) events.changed() })
    this.postCards = new PostCards(profile.uid, credentials, () => { if (!this.closed) events.changed() }, id => this.channels.owns(id), () => this.photoSizesSince())
    this.hiddenPosts = new HiddenPosts(hiddenPostsPort(profile.uid, credentials, command => this.delivery.hiddenPostState(command)), () => !this.closed && !this.locked,
      channelId => { if (!this.closed) { this.channelHome.hiddenChanged(channelId); events.changed() } })
    this.channelHome = new ChannelHome(profile.uid, credentials, { items: () => this.channels.snapshot.items, status: () => this.channels.listStatus, document: id => this.channels.currentDocument(id) },
      () => !this.closed && !this.locked, () => { if (!this.closed) events.changed() }, () => this.photoSizesSince(), this.hiddenPosts)
    // B408 S2: followed channels' stories are in this account's feed (the stories row's), and its owner or admins read a
    // channel's own.
    this.channelStories = new ChannelStories(profile.uid, credentials, () => !this.closed && !this.locked, () => { if (!this.closed) events.changed() }, {
      feedStories: (ownerType, ownerId) => this.storyBarApi.feedStories(ownerType, ownerId), mark: (ownerType, ownerId) => this.storyBarApi.mark(ownerType, ownerId),
      noteRead: story => this.storyBarApi.noteRead(story), inFeed: storyPath => this.storyBarApi.inFeed(storyPath),
      storyDeleted: storyPath => this.storyDeleted(storyPath, 'channel')
    }, channelId => this.channelStoryRole(channelId), undefined, () => events.storyStealth())
    this.channelPublicPreview = new ChannelPublicPreview(profile.uid, credentials, () => !this.closed && !this.locked, request => this.channelDiscovery.selection(request), () => { if (!this.closed) events.changed() })
    this.contactDiscovery = new ContactDiscovery(profile.uid, credentials, () => !this.closed && !this.locked,
      () => { if (!this.closed) events.changed() }, () => this.contacts.refresh())
    this.participantAdd = new ParticipantContactAdd(profile.uid, credentials, (target, doc) => this.resolveChatContact(target, doc), () => this.contacts.refresh())
    this.groupName = new GroupNameEditor(credentials, (request, exact) => this.groupNameSource(request, exact))
    this.groupPhoto = new GroupPhoto(profile.uid, credentials, (request, exact) => this.groupPhotoSource(request, exact), () => { if (!this.closed) events.changed() })
    this.presence = new AccountPresence(profile.uid, credentials, () => { if (!this.closed) events.changed() })
    this.peerReads = new PeerReadActivity(profile.uid, (peer, at) => this.presence.messageSeen(peer, at), serverNow)
    this.channelPeople = new ChannelPeoplePhotos(credentials, () => { if (!this.closed) events.changed() })
    this.pins = new PinnedMessages(credentials.signal, command => this.delivery.bookmarkState(command), () => { if (!this.closed) events.changed() },
      (chatId, messageId) => this.hiddenMessages.has(chatId, messageId), (chatId, messageId) => this.selected?.dialog.summary.id === chatId ? this.selected.mediaDocument(messageId) : null)
    this.deferred = new DeferredMessages(profile.uid, credentials.signal, () => { if (!this.closed) events.changed() })
    this.typing = new ChatTyping(profile.uid, credentials.signal, () => { if (!this.closed) events.changed() })
    this.listTyping = new DialogTyping(profile.uid, credentials.signal, () => { if (!this.closed) events.changed() },
      () => recordConnectionStep('list-typing-refused'))
    this.dialogAvatars = new DialogAvatars(profile.uid, credentials, chatId => this.dialogAvatarSource(chatId), () => { if (!this.closed) events.changed() },
      chatId => this.directAvatarSource(chatId), async (raw, request) => {
        const url = new URL(raw), prefix = '/__contact-personal/'
        if (url.protocol !== 'morse:' || url.hostname !== 'app' || !url.pathname.startsWith(prefix) || url.search || url.hash || url.port || url.username || url.password) return new Response(null, { status: 403 })
        return this.contacts.personalPhotos.response(url.pathname.slice(prefix.length), request)
      })
    this.groupPhotoEditor = new GroupPhotoEditor(credentials, (request, exact) => this.groupPhotoSource(request, exact, true))
    this.groupAnnouncement = new GroupAnnouncementEditor(credentials, (request, exact) => this.groupAnnouncementSource(request, exact))
    this.memberRightsEditor = new MemberRightsEditor(credentials, (request, exact) => this.memberRightsSource(request, exact))
    this.dialogPins = new DialogPins(profile.uid, credentials, (request, exact) => this.pinSource(request, exact), () => { if (!this.closed) events.changed() },
      request => this.pinOrderSource(request))
    // The account's value once it has been read; until then this device's old preference, which the read adopts.
    const newChatAutoDelete = (): { seconds: number } => {
      return { seconds: this.accountAutoDeleteSeconds ?? events.notifications.preferences().autoDeleteDefaultSeconds }
    }
    this.delivery = new OutboxPump(profile.uid, directory, credentials, previousClose,
      () => ({ ready: this.status === 'ready' && !this.closed, reader: this.reader,
        dialogs: new Map([...this.index].map(([id, value]) => [id, value.summary])), heldKnown: this.held?.known ?? true,
        gone: (chatId, error) => beforeMyLine(this.index.get(chatId), error) }),
      (chatId, snapshot) => {
        if (this.closed) return
        // The ids this chat's messages on their way answer: the open history quotes them as it quotes sent ones.
        const replies = [...new Set(snapshot.items.flatMap(item => item.replyToId ? [item.replyToId] : []))].sort()
        if ((this.localReplies.get(chatId) ?? []).join('\n') !== replies.join('\n')) {
          if (replies.length) this.localReplies.set(chatId, replies); else this.localReplies.delete(chatId)
          if (this.selected?.dialog.summary.id === chatId) this.selected.localRepliesChanged()
        }
        events.outgoing(chatId, snapshot)
      }, () => { if (!this.closed) { this.followPeople(); this.relistUnwritten(); events.changed() } }, newChatAutoDelete, async () => await this.chatMediaSwitch() ? 'gs' : 'token',
      () => events.storeStartedAnew?.(), (title, count) => { if (!this.closed) events.droppedWithChat?.(title, count) })
    this.delivery.seoulUpload = () => this.seoulUploadOn()
    // #161: the person's cache size and time, from the start (contracts/cache-limits.md) — once the pump that keeps the cache
    // exists (P1 12-05: set before it, the constructor threw and no account opened).
    this.mediaFiles.limits(events.notifications.preferences().cacheLimits)
    void this.userpics.load().then(() => { if (!this.closed) { this.dialogAvatars.prune(); this.contacts.listAvatars.prune(); this.contacts.namesLoaded(); events.changed() } })
    this.draftReply = new ReplyDraft(credentials.signal, command => this.delivery.replyState(command),
      (chatId, snapshot) => { if (!this.closed) events.reply(chatId, snapshot) }, (chatId, messageId) => this.hiddenMessages.has(chatId, messageId), chatId => { void this.replyKept(chatId) })
    this.voiceDraftStorage=new VoiceDraftStorage((command,validate)=>this.delivery.voiceDraftStorageState(command,validate),()=>{
      const generation=this.generation
      const validate=():void=>{if(this.closed || this.locked || this.credentials.signal.aborted || this.connection!=='ready' || this.status!=='ready' || generation!==this.generation)throw new Error(tr('계정 연결과 대화 목록을 확인해 주세요.'))}
      validate();return{validate,title:chatId=>{validate();const dialog=this.index.get(chatId)?.summary;return dialog && dialog.kind!=='secret' && dialog.participantUids.includes(this.profile.uid)?dialog.title:null}}
    })
    this.backgroundStorage = new BackgroundStorage((command, validate) => this.delivery.backgroundState(command, validate), () => {
      const generation = this.generation
      const validate = (): void => {
        if (this.closed || this.locked || this.credentials.signal.aborted || this.connection !== 'ready' || this.status !== 'ready' || generation !== this.generation) throw new Error(tr('계정 연결과 대화 목록을 확인해 주세요.'))
      }
      validate()
      return { validate, title: chatId => {
        validate()
        const dialog = this.index.get(chatId)?.summary
        return dialog && dialog.kind !== 'secret' && dialog.participantUids.includes(this.profile.uid) ? dialog.title : null
      } }
    })
    // The user's decision 12-06 18:2x (review 18:4x (나)): a chat background once chosen from «Morse 패턴» goes back, as the account opens.
    void this.resetPatternBackgrounds().catch(() => {})
    this.channelJoinDecisions = new ChannelJoinDecisions(profile.uid, credentials, () => {
      if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('계정 연결과 화면 잠금을 확인해 주세요.'))
    }, request => this.channels.joinDecisionSource(request), channelId => { this.channels.uploadSource(channelId) }, (command, validate) => this.delivery.channelJoinDecisionState(command, validate), () => { if (!this.closed) events.changed() })
    this.channelAccess = new ChannelAccessEditor(profile.uid, credentials, () => {
      if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('계정 연결과 화면 잠금을 확인해 주세요.'))
    }, (channelId, version) => this.channels.uploadSource(channelId, version), (command, validate) => this.delivery.channelAccessState(command, validate), () => { if (!this.closed) events.changed() })
    this.channelPhotoUpload = new ChannelPhotoUpload(profile.uid, credentials, () => {
      if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('계정 연결과 화면 잠금을 확인해 주세요.'))
    }, (channelId, version) => this.channels.uploadSource(channelId, version), (command, validate) => this.delivery.channelPhotoUploadState(command, validate), () => { if (!this.closed) events.changed() })
    this.groupPhotoUpload = new GroupPhotoUpload(profile.uid, credentials, () => {
      if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('계정 연결과 화면 잠금을 확인해 주세요.'))
    }, (chatId, version) => this.groupPhotoUploadSource(chatId, version), (command, validate) => this.delivery.groupPhotoUploadState(command, validate), () => { if (!this.closed) events.changed() })
    // B408 S2: a person's stories come from this account's feed (story-bar.ts), else getMorsePeerStories; their media
    // from the addresses those name, and a view or reaction goes straight to the story's views/{me}.
    this.peerStories = new PeerStories(profile.uid, credentials, {
      feedStories: (ownerType, ownerId) => this.storyBarApi.feedStories(ownerType, ownerId), mark: (ownerType, ownerId) => this.storyBarApi.mark(ownerType, ownerId),
      noteRead: story => this.storyBarApi.noteRead(story), inFeed: storyPath => this.storyBarApi.inFeed(storyPath), gone: storyPath => this.storyBarApi.gone(storyPath)
    }, () => { if (this.closed || this.locked) throw new Error(tr('현재 계정과 연결을 확인해 주세요.')) }, () => events.storyStealth())
    const peerStoryGone = (storyPath: string): void => this.storyDeleted(storyPath, 'viewer')
    this.peerStoryPhoto = new PeerStoryPhoto(profile.uid, credentials, target => this.peerStories.detail(target), this.storyMedia, () => { if (!this.closed) events.changed() }, peerStoryGone)
    this.peerStoryVideo = new PeerStoryVideo(profile.uid, credentials, target => this.peerStories.detail(target), this.storyMedia, () => { if (!this.closed) events.changed() }, peerStoryGone)
    this.peerStoryPhotoAudio = new PeerStoryPhotoAudio(profile.uid, credentials, target => this.peerStories.detail(target), () => { if (!this.closed) events.changed() }, undefined, peerStoryGone)
    // #562: the reply says whose story it answers, and its owner reads that: their public name, never the one this account
    // saved for them (info-panel.tsx: «상대에게 보이지 않습니다»).
    const publicOwner = (uid: string): string => this.contacts.publicName(uid) || tr('알 수 없는 사용자')
    this.storyReplyDraft = new StoryReplyDraft(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, request => {
      const story = this.peerStories.story(request)
      if (story.privacy === 'channel') throw new Error(tr('현재 타인 스토리를 확인해 주세요.'))
      return { ownerId: story.ownerId, ownerName: publicOwner(story.ownerId), privacy: story.privacy, version: story.version, expiresAt: story.expiresAt, caption: story.caption }
    }, pending => {
      if (!this.contacts.ready || !this.contacts.has(pending.ownerId)) throw new Error(tr('현재 연락처를 확인해 주세요.'))
      // P2 gaps-83 B1 (iOS AppState.swift:5154; contract Y1): a reply to a blocked person is refused before it is written.
      if (blockedPeerOf(null, this.profile.uid, this.contacts.snapshot.blocked ?? null, pending.ownerId)) throw new Error(tr('차단한 사용자입니다. 차단을 해제한 뒤 메시지를 보낼 수 있어요.'))
    },
    (id, validate) => this.delivery.storyReplySendKnown(id, validate), (pending, validate) => this.delivery.enqueueStoryReply({ ...pending, ownerName: publicOwner(pending.ownerId) }, validate),
    (pending, validate) => this.delivery.detachStoryReply(pending, validate),
    (command, validate) => this.delivery.storyReplyDraftState(command, validate), () => { if (!this.closed) events.changed() })
    void Promise.resolve().then(() => this.storyReplyDraft.refresh()).catch(() => {})
    this.storyViewRecords = new StoryViewRecords(profile.uid, credentials, request => { this.ownStories.captionDraftSource(request) },
      result => { if (!this.closed && !this.locked) this.events.storyViewRecords?.(result) }, undefined, undefined,
      { name: uid => this.contacts.personName(uid) || this.viewerNames.name(uid), leave: () => this.viewerNames.rest() })
    this.storyHiddenAudience = new StoryHiddenAudience(profile.uid, credentials, request => { this.ownStories.captionDraftSource(request) })
    this.noteEditComparison = new NoteEditComparison(profile.uid, credentials, () => {
      if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, (noteId, validate) => this.delivery.noteEditDraftState({ kind: 'note-edit-draft-read', target: { noteId } }, validate),
    (request, validate) => this.delivery.noteEditDraftState({ kind: 'note-edit-draft-rebase', request }, validate))
    this.storyVideoUpload = new StoryVideoUpload(profile.uid,credentials,() => { if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('현재 계정과 연결을 확인해 주세요.')) },(command,validate) => this.delivery.storyVideoPublicationState(command,validate))
    this.storyPublication = new StoryPublication(profile.uid, credentials, () => {
      if (this.closed || this.locked) throw new Error(tr('현재 계정과 잠금을 확인해 주세요.'))
    }, () => { if (this.connection !== 'ready') throw new Error(tr('계정 연결을 확인해 주세요.')) }, (command, validate) => this.delivery.storyPublicationState(command, validate), () => { if (!this.closed) events.changed() })
    void Promise.resolve().then(() => this.storyPublication.refresh()).catch(() => {})
    this.storyHiddenChange = new StoryHiddenChange(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, target => {
      this.ownStories.captionDraftSource(target)
      if (target.mode === 'add') { const contact = this.contacts.closeFriendCandidate(target.peerUid); return { displayName: contact.displayName, contactVersion: contact.version } }
      let displayName = target.peerUid
      if (this.contacts.has(target.peerUid)) displayName = this.contacts.closeFriendCandidate(target.peerUid).displayName
      return { displayName, contactVersion: null }
    }, request => { if (this.contacts.closeFriendCandidate(request.peerUid).version !== request.contactVersion) throw new Error(tr('숨김 대상으로 검토한 연락처가 변경되었습니다.')) },
    (command, validate) => this.delivery.storyHiddenChangeState(command, validate), () => { if (!this.closed) events.changed() })
    void Promise.resolve().then(() => this.storyHiddenChange.refresh()).catch(() => {})
    this.storyPrivacyMove = new StoryPrivacyMove(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, target => this.ownStories.privacyMoveSource(target), (command, validate) => this.delivery.storyPrivacyMoveState(command, validate), () => { if (!this.closed) events.changed() })
    void Promise.resolve().then(() => this.storyPrivacyMove.refresh()).catch(() => {})
    this.storyRemoval = new StoryRemoval(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, target => this.ownStories.removalSource(target), (command, validate) => this.delivery.storyRemovalState(command, validate), () => { if (!this.closed) events.changed() })
    void Promise.resolve().then(() => this.storyRemoval.refresh()).catch(() => {})
    this.storyCaptionSave = new StoryCaptionSave(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, (command, validate) => this.delivery.storyCaptionSaveState(command, validate), () => { if (!this.closed) events.changed() })
    void Promise.resolve().then(() => this.storyCaptionSave.refresh()).catch(() => {})
    // #360: the notes' text goes by itself. Like a message's, its saves need no socket and no unlocked window.
    const accountOpen = (): void => { if (this.closed) throw new Error(tr('계정이 변경되었습니다.')) }
    const noteReads = <T>(work: (reader: FirestoreReader) => Promise<T>): Promise<T> => { const reader = new FirestoreReader(credentials); return work(reader).finally(() => reader.close()) }
    this.noteTextSaves = new NoteTextSaves(profile.uid, command => this.delivery.noteTextSaveState(command, accountOpen), {
      online: () => systemNetwork.online,
      write: (request, signal) => noteReads(reader => reader.saveSpaceNoteText(profile.uid, request, signal, accountOpen)),
      read: (noteId, signal) => noteReads(async reader => {
        const doc = await reader.getDocument(`${documents}/users/${profile.uid}/spaceNotes/${noteId}`, signal, accountOpen)
        if (!doc) return null
        const { version, title, body } = noteFromDocument(doc, profile.uid)
        return { version, title, body }
      }),
      create: ({ id, ownerId, draft: { title, body } }, signal) => noteReads(reader => reader.createSpaceNote(profile.uid, { id, ownerId, title, body, pinned: false, draftId: randomUUID(), draftRevision: randomUUID() }, signal, accountOpen))
    })
    void Promise.resolve().then(() => this.noteTextSaves.resume())
    this.noteCreation = new NoteCreation(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, (command, validate) => this.delivery.noteCreationState(command, validate), () => { if (!this.closed) events.changed() }, undefined, noteId => { void this.noteTextSaves.save(noteId).catch(() => {}) })
    void Promise.resolve().then(() => this.noteCreation.refresh()).catch(() => {})
    this.channelCreation = new ChannelCreation(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, () => this.selfProfile.channelCreationOwner(), (command, validate) => this.delivery.channelCreationState(command, validate), () => { if (!this.closed) events.changed() },
      () => this.switchSoon('channel_identity', this.channelIdentityRead))
    void Promise.resolve().then(() => this.channelCreation.refresh()).catch(() => {})
    this.postCreation = new ChannelPostCreation(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, channelId => this.channels.posts.authoringSource(channelId), (channelId, doc) => this.channels.posts.postObservationScope(channelId, doc), (command, validate) => this.delivery.postCreationState(command, validate), () => { if (!this.closed) events.changed() })
    void Promise.resolve().then(() => this.postCreation.refresh()).catch(() => {})
    this.commentCreation = new ChannelCommentCreation(profile.uid, credentials, network => {
      if (this.closed || this.locked || (network && this.connection !== 'ready')) throw new Error(tr('현재 계정과 연결을 확인해 주세요.'))
    }, target => target.surface === 'public-preview' ? this.channelPublicPreview.creationSource(target) : this.channels.posts.creationSource(target), () => this.selfProfile.commentAuthor(), (target, parent) => target.surface === 'public-preview' ? this.channelPublicPreview.comments.replySource(target, parent) : this.channels.posts.comments.replySource(target, parent),
    (command, validate) => this.delivery.commentCreationState(command, validate), () => { if (!this.closed) events.changed() }, undefined,
    target => target.surface === 'public-preview' ? this.channelPublicPreview.currentDocument(target.channelId) : this.channels.currentDocument(target.channelId))
    this.commentCreation.written = pending => { this.lookAtComment(pending.channelId, pending.postId, pending.id) }
    this.commentCreation.removed = pending => { void this.channelOperations.enqueue({ kind: 'comment-delete', id: randomUUID(), channelId: pending.channelId, postId: pending.postId, commentId: pending.id }).catch(() => {}) }
    this.channels.posts.comments.waiting = this.channelPublicPreview.comments.waiting = (channelId, postId) => this.commentCreation.waiting(channelId, postId)
    void Promise.resolve().then(() => this.commentCreation.refresh()).catch(() => {})
    this.discussionJoin = new ChannelDiscussionJoin(profile.uid, credentials, () => {
      if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('계정 연결을 확인해 주세요.'))
    }, request => {
      const doc = this.channels.discussionNavigationSource(request)
      if (stringField(doc.fields, 'name', 512).trim() !== request.title) throw new Error(tr('최신 채널 이름을 확인해 주세요.'))
      this.delivery.requireLeaveReady(request.chatId)
    }, (command, validate) => this.delivery.discussionJoinState(command, validate), () => { if (!this.closed) events.changed() })
    const host = { ...events.notifications, preferences: () => this.accountPreferences(), foreground: (chatId: string) => events.canRead() && this.selected?.dialog.summary.id === chatId,
      channelOnView: (chatId: string) => events.canRead() && this.channelScreenOf(chatId) }
    // Backlog #56: a chat notification's reply and «읽음» (notifications.ts notificationActions).
    const noticeReplies = {
      canReply: (chatId: string) => { const dialog = this.index.get(chatId); return Boolean(dialog && dialog.summary.composeAccess !== false && dialog.summary.kind !== 'secret' && dialog.summary.participantUids.includes(this.profile.uid)) },
      reply: (chatId: string, message: { id: string; position: MessagePosition; categoryId?: string }, text: string, readTo: MessagePosition) => this.notificationReply(chatId, message, text, readTo),
      read: (chatId: string, position: MessagePosition) => { void this.notificationRead(chatId, position).catch(() => {}) },
      // P2 gaps #6: the chat's picture, when this account already holds it.
      picture: (chatId: string) => this.noticePicture(chatId) }
    const claim = (command: NotificationCommand) => this.delivery.notificationState<boolean>(command)
    // B545: reaction notices from the list's unseen reactions, off until the three apps turn them on together.
    const reactions = reactionNoticesEnabled ? new ReactionNotifications(profile.uid, credentials.signal,
      () => ({ ready: this.status === 'ready' && !this.closed, reader: this.reader, dialogs: this.index, reactions: this.reactionSettingsRead ? this.reactionSettings : { ...this.reactionSettings, showSender: false }, name: uid => this.contacts.personName(uid), hidden: (chatId, messageId) => this.hiddenMessages.has(chatId, messageId) }), host, claim) : undefined
    this.reactionNotices = reactions ? new ReactionNotices(hint => reactions.receive(hint)) : null
    this.notifications = new AccountNotifications(profile.uid, credentials.signal,
      () => ({ ready: this.status === 'ready' && !this.closed, reader: this.reader, dialogs: this.index }), { ...host, ...noticeReplies }, claim, reactions)
    this.channelPosts = new ChannelPostNotices((chatId, id) => this.notifications.receive({ chatId, id }))
    // #818: the posts of channels whose discussion room this account is not in, from the channels themselves.
    this.channelNewPosts = new ChannelNewPosts(profile.uid, credentials, { ...events.notifications, preferences: () => this.accountPreferences(),
      foreground: channelId => events.canRead() && this.channels.reading(channelId), open: channelId => events.notifications.openChannel(channelId) }, claim)
    // F-RT-004: a chat's newest message from the list, as the socket's hint gives it (chat-top-notices.ts). This account's own
    // newest message is read only when it may be a scheduled one sent for it (tdesktop showForMuted) and its chat is not the
    // one open here, where it was just written.
    this.chatTops = new ChatTopNotices(top => {
      if (top.fromMe && events.canRead() && this.selected?.dialog.summary.id === top.chatId) return
      this.notifications.receive({ chatId: top.chatId, id: top.messageId! })
    })
    this.reads = new ReadSync(profile.uid, credentials, command => this.delivery.readState(command),
      () => ({ ready: this.status === 'ready' && !this.closed, foreground: events.canRead(), dialogs: this.index }),
      () => { if (!this.closed) events.changed() },
      (chatId, target) => { this.localReads.record(chatId, target, this.partialRead(chatId, target)); if (!this.closed) events.changed() },
      (chatId, through) => { this.localReads.refuse(chatId, through); if (!this.closed) events.changed() })
    this.contentReads = new ContentReads({ store: command => this.delivery.contentReadState(command),
      send: (chatId, messageId, signal) => credentials.sender.markContentRead ? credentials.sender.markContentRead(chatId, messageId, signal)
        : Promise.reject(new Error('No content read path')),
      changed: () => { if (!this.closed) events.changed() } })
    this.contentReadList = new ContentReadList(credentials, profile.uid, () => { if (!this.closed) events.changed() })
    this.manualUnread = new ManualUnread(profile.uid, credentials, (request, exact) => this.manualUnreadSource(request, exact),
      (chatId, signal, operation) => this.reads.withManualChange(chatId, signal, operation), () => { if (!this.closed) events.changed() })
    // #414: whether an edit goes as one command to the server (message_edit_command); read when one is about to go. A read that
    // fails leaves the answer before it, and with none before it is not «off» (null): the server is asked.
    const editSwitch = sharedSwitch(switchRead(credentials, profile.uid, 'message_edit_command', true)); let editsAsked: boolean | null = null
    const editCommand = async (): Promise<boolean | null> => editsAsked = await editSwitch() ?? editsAsked
    // Decide-86c U2: «읽음으로 표시» (through the newest — «모두 읽음» too, chat by chat) and «읽지 않음 표시» show at once.
    this.manualUnread.onSet = request => {
      if (request.markedUnread) this.localReads.mark(request.chatId, true)
      else if (request.readToEnd !== false) { const room = this.index.get(request.chatId)?.summary; if (room) this.localReads.recordTop(request.chatId, room) }
      else this.localReads.mark(request.chatId, false)
      if (!this.closed) events.changed()
    }
    this.manualUnread.onRefused = chatId => { this.localReads.forget(chatId); if (!this.closed) events.changed() }
    this.actions = new MessageActions(profile.uid, credentials, command => this.delivery.actionState(command),
      () => ({ ready: this.status === 'ready' && !this.closed, reader: this.reader, dialogs: this.index }),
      (chatId, snapshot) => {
        if (this.closed) return
        // Review 11-30 15:3x: a refused delete brings the message back (message-overlay.ts) and the list line it moved.
        const refused = snapshot.items.filter(item => item.kind === 'delete' && item.state === 'failed'), held = refused.filter(item => this.goneHeld.delete(`${chatId}/${item.messageId}`))
        if (refused.length && (this.chatListTops.forget(chatId) || held.length) && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); events.changed() }
        events.actions(chatId, snapshot)
      }, editCommand)
    this.media = new MediaSession(credentials, (chatId, request) => this.mediaResourceFor(chatId, request) ?? this.mediaResourceNow(chatId, request),
      (requestId, loaded, total) => { if (!this.closed) events.mediaProgress(requestId, loaded, total) },
      chatId => { const dialog = this.index.get(chatId)?.summary; return !dialog || !this.roomContentProtected(dialog) },
      (chatId, request, resource) => {
        // #1211: read to its end wherever the person goes next, while the chat is still in the list and the message is not deleted for this person.
        const path = resource.path!, listed = this.index.has(chatId), video = { path, range: storageRange(credentials, path, undefined, resource.shared) }
        this.videosAhead.toEnd(`${chatId}/${request.messageId}/${request.index}`, () => this.closed || this.hiddenMessages.has(chatId, request.messageId)
          || (listed && this.status === 'ready' && this.chatsCurrent && !this.index.has(chatId)) ? null : video)
      })
    this.viewed = new ViewedMessage(chatId => this.index.get(chatId) ?? null, (chatId, messageId) => this.hiddenMessages.has(chatId, messageId),
      () => this.reader, credentials.signal, () => { if (!this.closed) this.media.prune() })
    this.files = new OpenedFiles(credentials, (chatId, request) => this.mediaResourceFor(chatId, request), join(directory, 'opened-files'),
      (chatId, messageId, index, state) => { if (!this.closed) events.fileState(chatId, messageId, index, state) }, events.files,
      chatId => { const dialog = this.index.get(chatId)?.summary; return !dialog || !this.roomContentProtected(dialog) },
      (chatId, resource) => !this.locked && autoDownloadAllows(events.notifications.preferences().autoDownload, 'file', this.autoDownloadSourceOf(chatId), resource.summary.size)
        ? events.notifications.preferences().autoDownload.file.limit : null)
    this.photoPreviews = new PhotoPreviews(credentials, (chatId, request) => this.mediaResourceFor(chatId, request), this.mediaFiles,
      { since: () => this.photoSizesSince() }, (chatId, messageId) => this.messageVersionNow(chatId, messageId))
    this.videoFrames = new VideoFrames(credentials, (chatId, request) => this.mediaResourceFor(chatId, request), this.mediaFiles)
    this.roundLoops = new RoundLoops(credentials, (chatId, request) => this.mediaResourceFor(chatId, request) ?? this.mediaResourceNow(chatId, request), this.mediaFiles)
    this.channelFilms = new ChannelFilms(credentials, this.mediaFiles, path => this.videosAhead.makeWay(path))
    this.deletedPhotos = new DeletedPhotoCache(this.mediaFiles, this.photoPreviews)
    this.hiddenChats = new HiddenChats(<T,>(command: HiddenChatCommand) => this.delivery.hiddenChatState<T>(command),
      () => {
        if (this.closed) return
        void this.uploadLocalClears()
        if (this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() }
      })
    this.contactFlags = new ContactFlags(<T,>(command: ContactFlagCommand) => this.delivery.contactFlagState<T>(command), () => { if (!this.closed) this.events.changed() })
    this.chatFlags = new ChatFlags(<T,>(command: ChatFlagCommand) => this.delivery.chatFlagState<T>(command), () => this.flagsChanged(), undefined, undefined, () => this.dialogPreferenceSends.retryNow())
    // The bytes of a sticker message, read again through the message's own attachment so the sheet can
    // hash them (iOS reuses the bubble's loaded bytes; a Desktop media session holds one attachment at a time).
    this.stickerMessageBytes = async (chatId, messageId, version, signal) => {
      const resource = this.mediaResourceFor(chatId, { requestId: randomUUID(), messageId, version, index: 0 })
      if (!resource || resource.summary.kind !== 'sticker') throw new Error(tr('스티커를 다시 선택해 주세요.'))
      // B359: the disk cache first (the bubble put it there), and what is fetched is kept there.
      const kept = resource.path ? await this.mediaFiles.read(resource.path, maxStickerBytes) : null
      if (kept) return Buffer.from(kept)
      const bytes = await downloadMedia(credentials, resource, signal, () => { if (this.closed || this.locked) throw new StickerFileFailure('Account changed') }, () => {}, maxStickerBytes)
      if (resource.path) this.mediaFiles.write(resource.path, bytes, 'sticker')
      return bytes
    }
    this.stickerPacks = new StickerPacks(profile.uid, credentials, () => this.reader, () => { if (!this.closed) this.events.changed() }, this.stickerMessageBytes)
    this.serverTranslator = new ServerTranslator(profile.uid, (name, data) => callMorseFunction(credentials, name, data, AbortSignal.any([credentials.signal, AbortSignal.timeout(65000)])))
    this.stickerLibrary = new StickerLibrary(profile.uid, credentials,
      (name, data) => callMorseFunction(credentials, name, data, AbortSignal.any([credentials.signal, AbortSignal.timeout(65000)])),
      () => { if (!this.closed) this.events.changed() },
      () => { const own = this.selfProfile.snapshot.profile; return own ? Boolean(own.premium) : null },
      { list: () => this.delivery.stickerState<{ id: string; kind: StickerKind }[]>({ kind: 'stickers-list' }),
        read: id => this.delivery.stickerState<{ kind: StickerKind; data: Uint8Array } | null>({ kind: 'sticker-read', id }),
        remove: id => this.delivery.stickerState({ kind: 'sticker-remove', id }),
        clear: () => this.delivery.stickerState({ kind: 'stickers-clear' }) })
    this.delivery.stickerRefused = (chatId, id, reason, ref) => { void this.stickerReferenceRefused(chatId, id, reason, ref).catch(() => {}) }
    this.delivery.sendingMedia = this.sendingMedia
    this.delivery.queueAttachment = intent => this.writeQueuedAttachment(intent)
    this.delivery.queuedChanged = () => { if (!this.closed) this.events.changed() }
    this.hiddenMessages = new HiddenMessages(<T,>(command: HiddenMessageCommand) => this.delivery.hiddenMessageState<T>(command),
      () => this.hiddenArrived(), Date.now, () => this.hiddenUploads.kick())
    // B327b: «나에게만 삭제» to the account's other devices (hideMorseMessagesForMe), and a row whose line was deleted for me.
    this.hiddenUploads = new HiddenMessageUploads(this.hiddenMessages, chatId => this.hideRoute(chatId), () => this.closed ? null : {
      call: (name, data, signal) => callMorseFunction(credentials, name, data, AbortSignal.any([signal, AbortSignal.timeout(65000)]))
    }, profile.uid)
    this.expiredRowLines = new ExpiredRowLines(this.hiddenMessages, chatId => this.readRowLines(chatId), () => { if (this.chatsCurrent && this.pinsCurrent && !this.closed) { this.rebuild(); this.events.changed() } })
    this.hiddenRowLines = new HiddenRowLines(this.hiddenMessages, chatId => this.readRowLines(chatId),
      () => { if (!this.closed && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() } })
    const connected = (): void => { if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('계정 연결을 확인해 주세요.')) }
    this.groups = new GroupApi(profile.uid, credentials, connected, {
      create: request => this.groupCreateSource(request), members: request => this.groupMembersSource(request),
      leave: request => this.groupLeaveSource(request), leaving: (chatId, leaving) => this.delivery.leavingChat(chatId, leaving), removal: request => this.groupRemovalSource(request)
    }, newChatAutoDelete)
    this.closeFriendsApi = new CloseFriendsApi(profile.uid, credentials, connected, uid => this.contacts.closeFriendCandidate(uid),
      uid => { try { return this.contacts.has(uid) ? this.contacts.closeFriendCandidate(uid).displayName : null } catch { return null } })
    this.channelMembershipApi = new ChannelMembershipApi(profile.uid, credentials, connected)
    this.channelDeletionApi = new ChannelDeletionApi(connected, () => firestoreChannelDeletion(credentials, connected))
    this.storyBarApi = new StoryBarApi(profile.uid, credentials, () => { if (this.closed || this.locked) throw new Error(tr('계정 연결을 확인해 주세요.')) },
      result => { if (!this.closed && !this.locked) { this.events.storyBar?.(result); this.storyPreloader?.poke() } })
    this.storyPreloader = new StoryPreloader({
      candidates: () => this.storyBarApi.preloadCandidates(),
      // Off while nothing would show the row; waiting while the person is busy with something of their own.
      idle: () => this.closed || this.locked || !this.storyRowShown ? 'off'
        : this.connection !== 'ready' || this.peerStories.isOpen || this.delivery.uploading || this.media.busy ? 'wait' : 'go',
      limit: () => autoDownloadFor(credentials, 'user', maxPreloadBytes),
      cached: path => mediaCacheFor(credentials)?.has(path) ?? Promise.resolve(false),
      fetch: (candidate, maxBytes, weighFirst, signal) => downloadOwnStoryPhoto(credentials, candidate.path, candidate.storyId, candidate.ownerId, signal,
        () => { if (this.closed || this.locked || !this.storyRowShown) throw new Error('Story preload stopped') }, maxBytes, () => {}, weighFirst),
      keep: (path, bytes) => mediaCacheFor(credentials)?.write(path, bytes, 'story'),
      gone: storyPath => this.storyDeleted(storyPath, 'row'),
      record: (step, detail) => recordStoryStep(step, detail)
    }, credentials.signal)
    this.accountTools = new AccountToolsApi(profile.uid, credentials, connected)
    this.twoStep = new TwoStepSettingsApi(profile.uid, credentials, connected)
    this.inquirySends = new InquirySends(profile.uid, credentials, connected, command => this.delivery.inquirySendState(command), () => { if (!this.closed) events.changed() })
    this.inquirySends.seoulUpload = () => this.seoulUploadOn()
    this.inquirySends.stickerBytes = ref => this.stickerReferenceBytes(ref)
    this.reads.usable = this.actions.usable = this.inquirySends.usable = () => this.delivery.storageUsable
    // Review 11-22 22:5x: one reader of the account's send suspension for the outbox and the inquiry room.
    this.sendSuspension = new SendSuspension(signal => {
      const reader = this.reader
      if (this.closed || !reader) return Promise.reject(new Error('Account not ready'))
      return reader.getDocument(`${documents}/users/${profile.uid}`, signal)
    })
    this.delivery.suspension = this.sendSuspension
    this.inquirySends.suspension = this.sendSuspension
    this.inquirySends.sendingMedia = this.sendingMedia
    this.inquirySends.stickerReferenceOff = () => this.stickerLibrary.referenceSendRefused()
    void Promise.resolve().then(() => this.inquirySends.load()).catch(() => {})
    this.channelOperations = new ChannelOperations(profile.uid, credentials, connected, command => this.delivery.channelOperationState(command), () => { if (!this.closed) events.changed() },
      (request, over) => {
        if (this.closed) return
        if (request.kind === 'post-delete' && over !== 'refused') this.forgetChannelDrafts(request.channelId, request.postId)
        this.channelHome.refreshPost(request.channelId, request.postId)
        if (request.kind === 'comment-delete') this.lookAtComment(request.channelId, request.postId, request.commentId)
      })
    void Promise.resolve().then(() => this.channelOperations.load()).catch(() => {})
    // A4: a history cleared for everyone goes with the boundary fixed when it was pressed, again until answered.
    this.historyClears = new HistoryClears(connected, command => this.delivery.historyClearState(command), () => this.historyClearSession(credentials),
      (request, cutoff, done) => {
        if (this.closed) return
        // B327: a boundary kept here before goes up once; it counts as gone up only when the server has it.
        if (request.kind === 'chat-clear-me' && done && request.upTo?.messageId === null) void this.hiddenChats.markUploaded(request.targetId)
        if (request.kind !== 'chat-clear') return
        this.hiddenChats.endClear(request.targetId)
        // B154: an emptied official notice chat leaves the list (no mark that keeps a cleared chat listed).
        if (done && cutoff !== null && !this.index.get(request.targetId)?.summary.service) void this.hiddenChats.noteCleared(request.targetId, cutoff)
        if (this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() }
      })
    this.hiddenChats.waiting = chatId => !this.historyClears.known || this.historyClears.waits('chat-clear-me', chatId)
    void Promise.resolve().then(() => this.historyClears.load()).then(() => { if (!this.closed && this.hiddenChats.dropUndone() && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() } }).catch(() => {})
    void Promise.resolve().then(() => this.widerBlocks.load()).catch(() => {})
    void Promise.resolve().then(() => this.folderChanges.load()).catch(() => {})
    void Promise.resolve().then(() => this.noteChanges.load()).catch(() => {})
    // The network is back (reachability.ts): messages, reads, reactions, votes, posts, comments and inquiry messages waiting out a wait
    // go now, and their waits start over (Telegram SessionPrivate::restartNow).
    this.roomPresence = new RoomPresence(() => this.reader ? {
      enter: (chatId, signal) => this.reader!.enterChatWatcher(chatId, this.profile.uid, signal),
      leave: (chatId, signal) => this.reader!.leaveChatWatcher(chatId, this.profile.uid, signal)
    } : null, credentials.signal)
    this.stopReachability = reachability.subscribe(() => {
      if (this.closed) return
      if (this.status === 'error' && !this.locked) this.refresh()
      this.delivery.retryNow(); this.reads.retryNow(); this.actions.retryNow(); this.contentReads.resume(); this.inquirySends.retryNow(); this.channelOperations.retryNow(); this.historyClears.retryNow(); this.widerBlocks.retryNow(); this.folderChanges.retryNow(); this.noteChanges.retryNow(); this.hiddenUploads.retryNow(); this.contacts.retryNow(); this.postCreation.resume(); this.commentCreation.resume(); this.cloudDrafts.retryNow(); this.noteCreation.resume(); void this.noteTextSaves.resume(); this.dialogPreferenceSends.retryNow()
    })
    this.channelInquiries = new ChannelInquiries(profile.uid, credentials, connected, () => this.selfProfile.commentAuthor(), () => events.canRead(), () => { if (!this.closed) events.changed() },
      async request => { await this.historyClears.withdraw('inquiry-delete', request.inquiryId); return this.inquirySends.enqueue(request) }, inquiryId => this.inquirySends.forgetRoom(inquiryId),
      (inquiryId, messageId) => this.hiddenMessages.has(inquiryQueueChatId(inquiryId), messageId), request => this.historyClears.enqueue(request),
      () => events.windowAway?.() ?? !events.canRead(),
      // Review 18:1x ③: the list's copy of a room whose own read met no network (made just below; asked only later).
      inquiryId => this.inquiryRows?.room(inquiryId) ?? null, editCommand)
    this.inquiryNotifications = new InquiryNotifications({ ...events.notifications, preferences: () => this.accountPreferences(),
      foreground: inquiryId => events.canRead() && this.channelInquiries.openThreadId === inquiryId,
      muted: (inquiryId, channelId) => [subscriberRowId(inquiryId), ownerRowId(channelId)].some(id => events.notifications.mutedInquiryRow?.(id)),
      // Backlog #56 (review 11-27 13:1x ②): an inquiry room's notification answers and reads as a chat's.
      // Release security pass 12-01 P3: refused while locked, as a chat's notification reply (notificationReply).
      reply: (inquiryId, text) => { if (this.closed || this.locked) throw new Error(tr('화면 잠금을 해제해 주세요.')); return this.channelInquiries.noticeReply(inquiryId, text) },
      read: inquiryId => this.inquiryRows.readRoom(inquiryId),
      open: (channelId, inquiryId) => events.notifications.openInquiry(channelId, inquiryId) })
    // F-RT-004: the inquiry rooms are listened to under a lock as well (their banners hide their words, InquiryNotifications);
    // the rows themselves stay out of sight until the unlock (InquiryRows.setLocked).
    const listening = (): void => { if (this.closed || this.connection !== 'ready') throw new Error(tr('계정 연결을 확인해 주세요.')) }
    this.inquiryRows = new InquiryRows(profile.uid, credentials, listening, () => { if (!this.closed) { this.firstList.answered(); events.changed(); this.channelInquiries.roomsListed(this.inquiryRows.newest()) } },
      rooms => { if (!this.closed) this.inquiryNotifications.observe(rooms) },
      { count: inquiryId => this.hiddenMessages.count(inquiryQueueChatId(inquiryId)), has: (inquiryId, messageId) => this.hiddenMessages.has(inquiryQueueChatId(inquiryId), messageId) })
    // B484: a room the lists no longer hold and the server says is gone takes what this device was still sending into it.
    this.inquiryRows.listed = (ids, exists) => { if (!this.closed && !this.locked) void this.inquirySends.forgetGoneRooms(ids, exists).catch(() => {}) }
    // #479: the channel's inquiry list is drawn from the owner rooms the chat list already listens to, and follows them.
    this.channelInquiries.ownerRooms = () => this.inquiryRows.ownerRooms()
    this.channelInquiries.mayBlock = () => this.inquiryBlockOn()
    this.channelInquiries.inWindow = () => events.inWindow?.() !== false; this.channelInquiries.aheadReader = () => this.reader
    this.inquiryRows.ownerRowsChanged = () => this.channelInquiries.ownerRoomsChanged()
    this.folders = new ChatFolderWatch(profile.uid, credentials, connected, () => { if (this.closed) return; const now = this.folders.snapshot(); if (now) this.folderChanges.seen(now); events.changed() })
    // B515: a join request approved meanwhile, told as the phones' channelJoinApproved push (channel-join-approvals.ts).
    this.joinApprovals = new ChannelJoinApprovals(profile.uid, credentials, connected, { ...events.notifications, preferences: () => this.accountPreferences(), open: channelId => events.notifications.openChannel(channelId) })
    this.held = new HeldMessages(profile.uid, credentials, listening, chatIds => {
      if (this.closed) return
      for (const key of [...this.goneHeld]) { const [chatId, id] = key.split('/'); if (!this.held.has(chatId!, id!)) this.goneHeld.delete(key) }
      this.dropHiddenHeld()
      // #626: those of inquiry rooms.
      const inquiries = chatIds.map(inquiryOfQueueChatId).filter(Boolean)
      if (inquiries.length) { for (const id of inquiries) this.channelInquiries.heldChanged(id); this.inquiryRows.heldChanged(); if (inquiries.length === chatIds.length) return }
      const open = this.selected
      if (open && chatIds.includes(open.dialog.summary.id)) open.heldChanged()
      if (this.search && chatIds.includes(this.search.dialog.summary.id)) this.search.heldChanged()
      if (this.roomMedia && chatIds.includes(this.roomMedia.dialog.summary.id)) this.roomMedia.hiddenChanged()
      if (this.chatsCurrent && this.pinsCurrent) { this.rebuild(); events.changed() }
    })
    this.channelInquiries.held = inquiryId => this.held.room(inquiryQueueChatId(inquiryId))
    this.channelInquiries.pinsHere = { read: async inquiryId => await this.delivery.bookmarkState<string[] | null>({ kind: 'bookmarks-read', chatId: inquiryQueueChatId(inquiryId), all: true }) ?? [],
      set: async (inquiryId, messageId, on) => { await this.delivery.bookmarkState({ kind: 'bookmark-set', chatId: inquiryQueueChatId(inquiryId), messageId, on, all: true }) } }
    this.inquiryRows.held = { rooms: () => this.held.inquiries(), of: inquiryId => this.held.of(inquiryQueueChatId(inquiryId)) }
    this.held.settled = () => { if (!this.closed) { this.firstList.answered(); this.draftReply.heldSettled() } }
    // A mute or archive chosen on another device of this account replaces what this device holds.
    this.dialogPreferences = new DialogPreferenceWatch(profile.uid, credentials, connected, (chatId, patch) => {
      if (this.closed) return
      // gaps-3 #10: the chat's own sound off, as any device set it — kept on this device with its other flags (review 11-30
      // 18:0x ③), so a restart or a start without a line keeps it until the document says otherwise.
      // #172: the server's auto-archive mark (dialog-preference-watch.ts autoArchivedPreference) — the bar shows it.
      const mine = (change: DialogPreferenceChange): boolean => patch.kept?.includes(change) === true, auto = patch.autoArchived === true && !mine('archived')
      if (auto !== this.autoArchived.has(chatId)) {
        if (auto) this.autoArchived.add(chatId); else this.autoArchived.delete(chatId)
        if (this.chatsCurrent && this.pinsCurrent) { this.rebuild(); events.changed() }
      }
      // #1161: what this device chose and has still to tell stays as it is; the rest is followed.
      const current = this.chatFlags.current(chatId), silent = mine('sound') ? current.silent : patch.silent === true
      const muted = mine('muted') ? current.muted : patch.muted, until = mine('muted') ? current.mutedUntil : patch.until ?? 0, archived = mine('archived') ? undefined : patch.archived
      if (current.muted === muted && (!muted || current.mutedUntil === until) && current.silent === silent && (archived === undefined || current.archived === archived)) return
      void this.chatFlags.set(chatId, { muted, ...(until ? { mutedUntil: until } : {}), silent, ...(archived === undefined ? {} : { archived }) }).catch(() => {})
    }, undefined, undefined,
      // backlog #255 · #338 ①: a secret chat's document — its earlier archive mark taken off once; its mute (iOS's) stays.
      chatId => { const reader = this.reader; if (reader && !this.closed && !this.locked) void reader.forgetSecretDialogArchive(this.profile.uid, chatId, this.credentials.signal).catch(() => {}) },
      (chatId, account) => this.dialogPreferenceSends.overtaken(chatId, account))
    this.dialogPreferenceSends = new DialogPreferenceSends(() => Boolean(this.reader) && !this.closed && !this.locked && this.chatFlags.known, async (chatId, write) => {
      const flags = this.chatFlags.current(chatId)
      await this.reader!.writeDialogPreference(this.profile.uid, { chatId, ...preferenceState(flags), ...write }, this.credentials.signal,
        () => { if (this.closed || this.locked) throw new Error('Account changed before the preference write') })
    }, this.dialogPreferences, undefined, { read: () => this.delivery.dialogChoiceState({ kind: 'dialog-choices-read' }),
      put: choice => this.delivery.dialogChoiceState({ kind: 'dialog-choice-put', ...choice }), drop: chatId => this.delivery.dialogChoiceState({ kind: 'dialog-choice-drop', chatId }) })
    this.dialogPreferences.after(Promise.resolve().then(() => this.dialogPreferenceSends.load()))
    // B530: the chats' unsent texts, kept on the account for its other devices (cloud-drafts.ts).
    this.cloudDrafts = new CloudDrafts(profile.uid, firestoreCloudDrafts(profile.uid, credentials, () => { if (this.closed || this.locked) throw new Error('Account changed before the draft write') }), connected, {
      state: chatId => this.delivery.draftSync(chatId),
      adopt: async (chatId, text, replyTo) => {
        await this.delivery.adoptDraft(chatId, text, replyTo)
        // The open chat's reply bar follows (reply-draft.ts).
        if ((this.draftReply.snapshot(chatId).selection?.messageId ?? null) !== replyTo) await this.draftReply.refresh(chatId)
      },
      markSynced: (chatId, text, replyTo) => this.delivery.markDraftSynced(chatId, text, replyTo),
      unsynced: () => this.delivery.unsyncedDrafts(),
      open: chatId => this.selected?.dialog.summary.id === chatId,
      show: (chatId, text, previous, offer) => { if (!this.closed) events.cloudDraft(chatId, text, previous, offer) },
      reachable: (chatId, messageId) => !this.hiddenMessages.has(chatId, messageId),
      eligible: chatId => this.index.get(chatId)?.summary.kind !== 'secret',
      clearedAt: () => this.delivery.draftsClearedAt(),
      markCleared: at => this.delivery.markDraftsCleared(at),
      clearPending: () => this.delivery.draftsClearPending()
    })
    this.discussionAvatars = new DiscussionAvatars(credentials, () => { if (!this.closed) events.changed() })
    const people = (uid: string, raw: string | null) => this.channelPeople.image(uid, raw)
    this.channels.posts.comments.people = people
    this.channelInquiries.people = this.channels.admins.people = this.channels.subscribers.people = this.channels.joinRequests.people = listedPeoplePhotos(this.profile.uid, uid => this.contacts.contactPhoto(uid), people)
    this.channels.subscribers.idShown = this.channels.joinRequests.idShown = uid => this.contacts.showsId(uid)
    this.channels.subscribers.idOf = this.channels.joinRequests.idOf = uid => this.contacts.shownId(uid)
    this.channels.joinRequests.blocked = () => this.contacts.blocked
    this.channelPublicPreview.comments.people = people
    this.channels.posts.comments.picture = id => this.channels.avatars.snapshot(id); this.channelPublicPreview.comments.picture = id => this.channelPublicPreview.avatars.snapshot(id)
    const contactPhoto = (uid: string) => this.contacts.contactPhoto(uid)
    this.channels.posts.comments.authors.contactPhoto = contactPhoto; this.channelPublicPreview.comments.authors.contactPhoto = contactPhoto
  }
  get state(): ConnectionState { return this.connection }
  get socketState(): ConnectionState { return this.socket }
  // B100: what the list and the chat title say about the connection (link-state.ts).
  // Decide-86b C1 (iOS AppState.swift:1012-1020): the system's own «offline» is no network at once, before a request fails.
  get link(): LinkState { return linkState(reachability.down || !systemNetwork.online, this.status, this.chatsCurrent, this.listEverCurrent) }
  // B100: Telegram never stops reconnecting its update connection; a chat list stopped by an error (a refused read, a
  // reply it could not read) listens again after 5 s, doubling to a minute, and at once when the network is back.
  private retryList(): void {
    clearTimeout(this.listRetry)
    if (this.closed) return
    const delay = listRetryDelay(this.listAttempts++)
    this.listRetryAt = Date.now() + delay
    this.listRetry = setTimeout(() => { if (!this.closed && !this.locked && this.status === 'error') this.refresh() }, delay)
    this.listRetry.unref?.()
    this.events.changed()
  }
  get linkRetryAt(): number | null { return this.status === 'error' ? this.listRetryAt : null }
  // P2 gaps-20 #12 (tdesktop «Try now», window_connecting_widget.cpp:636-644 → mtp().restart()): the person's press listens
  // again once, now — only while a stopped list waits for its next try; nothing runs by itself (reconnect-now: no probe).
  retryListNow(): void {
    if (this.closed || this.locked || this.status !== 'error' || this.listRetryAt === null) return
    clearTimeout(this.listRetry)
    this.refresh()
  }
  setSocket(state: ConnectionState): void {
    if (this.closed || this.socket === state) return
    this.socket = state
    this.events.changed()
  }
  // byApp: the app's own lock is on, not the computer's alone.
  setLocked(locked: boolean, byApp = locked): void {
    // An app locked holds no selection, not even one being sent (it is refused at its next check). #745: the computer's lock
    // leaves the send box open under it, and what the box shows is still there after it.
    if (byApp) { this.delivery.discardAttachment(undefined, true); this.channelInquiries.dropAttachments() }
    if (this.locked === locked) return
    // B590: what the list draws is taken before anything below runs — once `locked` is set, the rebuild's prune finds no
    // source for a row (directAvatarSource and dialogAvatarSource refuse while locked) and drops its entry, so taken
    // after it the list had nothing left to put back (the app check of 8000b06: «ready 0 of 3»).
    const lockedDialogPictures = locked ? this.dialogAvatars.drawnPictures() : [], lockedRows = locked ? this.dialogAvatars.visibleIds() : []
    const lockedChannelPictures = locked ? this.discussionAvatars.drawnPictures() : []
    // Day security pass 12-02 (P3): a lock stops the video coming ahead; unlocked, the open room's tiles may ask again.
    this.locked = locked
    if (locked) { this.keptHistories.clear(); this.keptSharedMedia.clear(); this.pins.forget() }
    if (locked) this.dropRoomMedia()
    // 1-07 release review ③: a channel post forward still waiting for the server's copies ends with the lock (its box stays
    // under the lock screen, so the box's own cancel does not come).
    if (locked) this.channelForwardWait?.abort.abort()
    // #179: a lock lets go of the open group's «played» list watch.
    if (locked) this.followContentReads(null)
    // Bundle 0315 security pass P3 (#163): the automatic file downloads stop with the lock, as the videos coming ahead do.
    if (locked) this.files.stopAutomatic()
    this.syncPresence()
    if (locked) this.channelPeople.clear()
    this.channels.setLocked(locked)
    if (!locked) this.topicDeletions.connectionChanged()
    if (!locked) this.rebindPendingDeferred()
    if (locked) this.channelHome.pause(true); else this.channelHome.resume()
    this.channelStories.setLocked(locked)
    this.storyBarApi.setLocked(locked)
    if (locked) this.storyPreloader.pause(); else this.storyPreloader.poke()
    this.channelInquiries.setLocked(locked)
    this.inquiryRows.setLocked(locked)
    this.inquiryNotifications.lockChanged()
    this.channelNewPosts.lockChanged()
    this.eventReminders?.lockChanged()
    this.folders.setLocked(locked)
    this.joinApprovals.setLocked(locked)
    this.dialogPreferences.setLocked(locked)
    this.cloudDrafts.setLocked(locked)
    this.discussionAvatars.setLocked(locked)
    this.personalChannels.setLocked(locked); this.postCards.setLocked(locked)
    if (locked) { this.photoPreviews.clear(); this.videoFrames.clear(); this.roundLoops.clear(); this.channelFilms.clear(); this.forwardPreview.close() }
    this.videosAhead.lock(locked)
    if (this.chatsCurrent && this.pinsCurrent) this.rebuild()
    if (locked) { this.lockedPictures = [...lockedDialogPictures, ...lockedChannelPictures]; this.lockedVisible = lockedRows; this.dialogAvatars.clear(); this.storyMedia.clear() }
    this.voiceDraftStorage.invalidate();this.backgroundStorage.invalidate()
    if (locked) { this.discussionJoin.pause(); this.commentCreation.pause(); this.postCreation.pause(); this.inquirySends.pause(); this.channelOperations.pause(); this.historyClears.pause(); this.hiddenUploads.pause(); this.channelCreation.pause(); this.noteCreation.pause(); this.storyCaptionSave.pause(); this.storyRemoval.pause(); this.storyPrivacyMove.pause(); this.storyHiddenChange.pause(); this.storyReplyDraft.pause(); this.storyPublication.pause(); this.storyVideoUpload.pause(); this.noteEditComparison.pause(); this.storyHiddenAudience.pause(); this.storyViewRecords.pause(); this.peerStories.pause(); this.peerStoryPhoto.pause(); this.peerStoryVideo.pause(); this.peerStoryPhotoAudio.pause(); this.groupName.pause(); this.groupAnnouncement.pause(); this.memberRightsEditor.pause(); this.groupPhoto.clear(); this.groupPhotoEditor.pause(); this.groupPhotoUpload.pause(); this.channelPhotoUpload.pause(); this.channelAccess.pause(); this.channelJoinDecisions.pause() }
    if (locked) { this.ownStories.pause(); this.spaceNotes.pause(); this.channelPublicPreview.pause(); this.channelPublicPreview.comments.forget(); this.channelDiscovery.pause(); this.contactDiscovery.pause(); this.participantAdd.pause(); this.dialogPins.pause(); this.manualUnread.pause(); this.draftReply.clear(); this.cancelForwardPreparation() }
    else if (this.selected && this.reader) this.draftReply.bind(this.selected.dialog, this.reader)
    // A post or a comment on its way goes on once the screen is open again.
    if (!locked) { this.widerBlocks.retryNow(); this.folderChanges.retryNow(); this.noteChanges.retryNow(); this.postCreation.resume(); this.commentCreation.resume(); this.noteCreation.resume(); void this.noteTextSaves.resume(); this.inquirySends.resume(); this.channelOperations.resume(); this.historyClears.resume(); this.hiddenUploads.resume() }
  }
  // B288: tdesktop's passcode lock only covers the window (MainWindow::setupPasscodeLock hides _main, mainwindow.cpp:182-204),
  // so its list comes back as it was. Morse takes every picture out of memory while locked (userpic-images forgetImages)
  // and keeps only the addresses of those the list was drawing; unlocked, they are read back from this account's cache
  // file — only what is already there, nothing new is stored — so the rows draw them in their first frame.
  // B590: the entries were dropped with the pictures, so putting the bytes back was not enough — the rows came back as
  // initials until the window sent its rows again. The rows that were on screen are kept too and given their entries
  // once the pictures are back, before the first list after the unlock (index.ts waits for this, 300 ms at most).
  private lockedPictures: string[] = []
  private lockedVisible: string[] = []
  async restoreLockedPictures(): Promise<void> {
    const raws = this.lockedPictures, visible = this.lockedVisible
    this.lockedPictures = []; this.lockedVisible = []
    try { await restorePictures(raws, raw => this.userpics.read(raw, avatarDisplayLimits.maxBytes), () => !this.closed && !this.locked) }
    finally {
      if (!this.closed && !this.locked) { this.dialogAvatars.restoreVisible(visible); this.discussionAvatars.resume() }
    }
  }
  pendingDirects() { return this.delivery.pendingDirects() }
  // The account's default for new chats, as iOS reads it from users/{uid}/private/chatSettings and Telegram reads
  // its own with messages.getDefaultHistoryTTL. The device preference stands in until the read lands.
  // #161: the setting changed in Settings — this account's cache takes it now (index.ts preferencesApplied).
  cacheLimitsChanged(): void { this.mediaFiles.limits(this.events.notifications.preferences().cacheLimits) }
  async autoDeleteDefault(): Promise<number> {
    if (this.accountAutoDeleteSeconds === null || this.autoDeleteUnsure) await this.refreshAutoDeleteDefault()
    return this.accountAutoDeleteSeconds ?? this.events.notifications.preferences().autoDeleteDefaultSeconds
  }
  // #832: not known whether it was kept — the value before goes on, and is asked again with the next list or the next look at the setting.
  private autoDeleteUnsure = false
  // Counts its writes, at both ends: what was read across one is older than its answer.
  private autoDeleteWrites = 0
  async setAutoDeleteDefault(seconds: number): Promise<number | 'unconfirmed'> {
    this.autoDeleteWrites++
    const stands = await this.accountTools.setAccountAutoDeleteDefault(seconds, this.events.notifications.preferences().autoDeleteDefaultSeconds)
    this.autoDeleteWrites++
    this.autoDeleteUnsure = stands === 'unconfirmed'
    if (stands !== 'unconfirmed') this.accountAutoDeleteSeconds = stands
    return stands
  }
  private async refreshAutoDeleteDefault(): Promise<void> {
    const writes = this.autoDeleteWrites
    try {
      const seconds = await this.accountTools.accountAutoDeleteDefault(this.events.notifications.preferences().autoDeleteDefaultSeconds)
      if (writes !== this.autoDeleteWrites) return
      this.accountAutoDeleteSeconds = seconds; this.autoDeleteUnsure = false
    } catch { /* the device value stands until a later read succeeds */ }
  }
  // B266: the open profile's person, contact or not — iOS and Android open a 1:1 with anyone from a profile, the server
  // making the room with its first message (peerUid, chatType 'direct'); the window refuses a person it blocked first.
  async startContactChat(requestId: string): Promise<string> {
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready') throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    const peer = this.contacts.chatPeer(requestId)
    // Any dialog with the peer, listed or not: one that is out of the list ("나에게만 삭제", or nothing left after a
    // delete for everyone) opens as the empty chat it is (openUnlisted). B88 §28: which one is the pair document's
    // word (findDirect); a new room is made only when it names none.
    return this.openUnlisted(await this.delivery.findDirect(peer.uid, this.isOpenChat) ?? await this.delivery.openDirect(peer, true))
  }
  // B49 (Telegram keeps a History for every peer — Data::Session::history is find-or-create, data_session.cpp:1681-1683
  // — and its chat-list search shows contacts whose chat left the list, data_session.cpp:5771-5775): the 1:1 rooms that
  // are not rows of the list (nothing left after a delete for everyone, or hidden on this device), contact or not, so
  // the search can bring them back.
  unlistedDirects(): import('../../shared/dialog-search').UnlistedDirect[] {
    if (this.closed || this.locked) return []
    const listed = new Set(this.list.map(dialog => dialog.id))
    return [...this.index.values()].flatMap(({ summary, neverWritten }) => {
      if (listed.has(summary.id) || summary.kind !== 'direct' || summary.participantUids.length !== 2 || summary.id === `memo_${this.profile.uid}`) return []
      // #906: a room someone else made and has sent nothing in is not told of anywhere — it may be of someone this account blocked.
      // One whose messages went is found as before, whoever made it.
      if (neverWritten && summary.createdBy !== this.profile.uid) return []
      const peerUid = summary.participantUids.find(uid => uid !== this.profile.uid)
      return peerUid ? [{ chatId: summary.id, peerUid, title: summary.title }] : []
    }).slice(0, 500)
  }
  openUnlistedDirect(chatId: string): string {
    const dialog = this.index.get(chatId)?.summary
    if (this.closed || this.locked || !dialog || dialog.kind !== 'direct') throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.openUnlisted(chatId)
  }
  // B49: a group member, contact or not, opened as their 1:1 — the pair's room, listed or not, else a new one — as a
  // Telegram profile's «Message» opens any peer (info_profile_top_bar.cpp:1001-1004).
  async startMemberChat(groupChatId: string, peerUid: string): Promise<string> {
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready') throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    const group = this.index.get(groupChatId)
    // #445b: a discussion room's owner is the channel there, not a person to write to.
    if (!group || group.summary.kind !== 'group' || !group.summary.participantUids.includes(peerUid) || peerUid === this.profile.uid || peerUid === group.channelVoice?.uid) throw new Error(tr('멤버를 다시 선택해 주세요.'))
    const displayName = this.contacts.personName(peerUid) || group.participantNames[peerUid] || tr('멤버')
    return this.openUnlisted(await this.delivery.findDirect(peerUid, this.isOpenChat) ?? await this.delivery.openDirect({ uid: peerUid, displayName }, true))
  }
  private openUnlisted(chatId: string): string {
    const listed = this.list.some(dialog => dialog.id === chatId)
    const next = !listed && this.index.has(chatId) ? chatId : this.unlistedOpen === chatId ? null : this.unlistedOpen
    if (next !== this.unlistedOpen) { this.unlistedOpen = next; this.events.changed() }
    return chatId
  }
  // Decide-86c U1 · U2 rule 2: a read short of the newest, in the chat on screen whose window holds the rest — what is left.
  private partialRead(chatId: string, target: MessagePosition): PartialRead | undefined {
    const room = this.index.get(chatId)?.summary, top = room?.top
    if (!top || compareTop(room, target) <= 0 || this.selected?.dialog.summary.id !== chatId) return undefined
    const remaining = remainingAfter(this.selected.snapshot, target, this.profile.uid)
    return remaining === undefined ? undefined : { remaining, top }
  }
  // The open dialogs that are not rows of the list (see unlistedOpen).
  openDialogs(): DialogSummary[] {
    const dialog = this.unlistedOpen ? this.index.get(this.unlistedOpen)?.summary : undefined
    return dialog ? [{ ...this.localReads.apply(dialog, this.connection === 'ready'), readSync: this.reads.state(dialog.id), avatar: this.dialogAvatars.snapshot(dialog.id) }] : []
  }
  // SupportCenterView.openSupportChatTapped: a 1:1 chat with the account the server names for support (B86 · §25,
  // support-account.ts), opened like any new chat, created by the first message. The app's own name for it, «Morse
  // 고객센터», is used for that account only. None named: chat support is not offered now (the three apps' words).
  async openSupportChat(): Promise<string> {
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready' || !this.reader) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    const uid = supportUidOf(await this.reader.getDocument(supportConfigPath, this.credentials.signal))
    if (!uid || uid === this.profile.uid) throw new Error(tr('지금은 채팅 문의를 쓸 수 없어요.'))
    return this.openUnlisted(await this.delivery.findDirect(uid, this.isOpenChat) ?? await this.delivery.openDirect({ uid, displayName: tr('Morse 고객센터') }, true))
  }
  // app_config/{name} read as this account (the version gate, when the app's own proof is refused before sign-in).
  async appConfig(name: string): Promise<{ fields?: unknown } | null> {
    if (this.closed || !this.reader) return null
    return this.reader.getDocument(`${documents}/app_config/${name}`, this.credentials.signal)
  }
  // B581 (contract §1 · §7-4): app_config/limits, read each time a group box opens so a changed cap shows at once. A
  // read that fails or times out keeps the last value read, else the defaults (a group 100, a discussion no cap) — as
  // Android's MemberLimitsGate does; the server's refusal stays the last word either way.
  private memberLimitsValue: MemberLimits = defaultMemberLimits
  async memberLimits(): Promise<MemberLimits> {
    if (this.closed || !this.reader) return this.memberLimitsValue
    try { this.memberLimitsValue = memberLimitsFrom(await this.reader.getDocument(`${documents}/app_config/limits`, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(10000)]))) }
    catch { /* The last value read stands. */ }
    return this.memberLimitsValue
  }
  // B364 §4-5 1: app_config/photo_sizes.since, read once for this account — at the first photo that could use a copy,
  // once the account reads. Messages before it have no server copies; while it cannot be read a photo is the original,
  // and the next photo reads it again (#619 S4: one failed read had left every photo of the run the original).
  private photoSizesRead: Promise<number | null> | null = null
  private photoSizesSince(): Promise<number | null> {
    if (this.photoSizesRead) return this.photoSizesRead
    if (this.closed || !this.reader) return Promise.resolve(null)
    this.photoSizesRead = this.appConfig('photo_sizes').then(doc => {
      const raw = (doc?.fields as Record<string, { timestampValue?: unknown }> | undefined)?.since?.timestampValue
      if (raw === undefined) return null
      const at = timestamp(raw, '')
      return at.seconds * 1000 + Math.floor(at.nanoseconds / 1e6)
    }).catch(() => { this.photoSizesRead = null; return null })
    return this.photoSizesRead
  }
  discardDirectDraft(chatId: string) { return this.delivery.discardDirect(chatId) }
  private groupCreateSource(request: GroupCreateRequest): void {
    if (!this.contacts.ready || this.status !== 'ready' || this.index.has(request.chatId) || request.participantUids.some(uid => uid === this.profile.uid || !this.contacts.has(uid))) throw new Error(tr('현재 연락처와 대화 목록에서 멤버를 다시 확인해 주세요.'))
  }
  private groupMembersSource(request: GroupMembersRequest): void {
    const doc = this.chatRows.get(`${documents}/chats/${request.chatId}`), group = this.index.get(request.chatId)?.summary
    if (!this.contacts.ready || this.status !== 'ready' || !doc || !group || group.kind !== 'group' || group.version !== request.version || group.title !== request.title ||
      boolField(doc.fields, 'isChannelDiscussion') || stringField(doc.fields, 'channelId', 160) || group.id.startsWith('channel_discuss_') ||
      !group.participantUids.includes(this.profile.uid) || group.participantUids.length + request.addUids.length > this.memberLimitsValue.groupMembersMax ||
      request.addUids.some(uid => uid === this.profile.uid || group.participantUids.includes(uid) || !this.contacts.has(uid))) throw new Error(tr('그룹 정보와 연락처가 변경되었습니다. 최신 그룹에서 다시 선택해 주세요.'))
  }
  private groupLeaveSource(request: GroupLeaveRequest): void {
    const doc = this.chatRows.get(`${documents}/chats/${request.chatId}`), dialog = this.index.get(request.chatId)
    if (this.status !== 'ready' || !doc || !dialog || dialog.summary.kind !== 'group' || dialog.summary.version !== request.version || dialog.summary.title !== request.title ||
      !dialog.summary.participantUids.includes(this.profile.uid) || dialog.summary.participantUids.length !== request.participantCount ||
      (stringField(doc.fields, 'createdBy', 160) === this.profile.uid) !== request.owner) throw new Error(tr('현재 참여 중인 그룹 정보를 다시 확인해 주세요.'))
    if (request.discussion) {
      const current = this.resolveDiscussionDeparture({ channelId: request.discussion.channelId, version: request.discussion.version, chatId: request.chatId })
      if (current.version !== request.version || current.title !== request.title || current.discussion?.title !== request.discussion.title || current.owner !== request.owner || current.participantCount !== request.participantCount) throw new Error(tr('토론방 정보가 변경되었습니다.'))
    } else {
      const info = participantSnapshot('group-leave', doc, dialog, () => false)
      if (info.discussion || !info.members.some(member => member.self && !member.withdrawn)) throw new Error(tr('그룹 참여 상태가 변경되었습니다.'))
    }
  }
  private groupRemovalSource(request: GroupRemovalRequest): void {
    const doc = this.chatRows.get(`${documents}/chats/${request.chatId}`), dialog = this.index.get(request.chatId)
    if (this.status !== 'ready' || !doc || !dialog || dialog.summary.kind !== 'group' || dialog.summary.version !== request.version || dialog.summary.title !== request.title ||
      request.removeUid === this.profile.uid || !dialog.summary.participantUids.includes(this.profile.uid) || stringField(doc.fields, 'createdBy', 160) !== this.profile.uid) throw new Error(tr('현재 방장인 그룹에서 멤버를 다시 선택해 주세요.'))
    const info = participantSnapshot('group-removal', doc, dialog, () => false)
    if (info.discussion || !info.members.some(member => member.self && member.owner && !member.withdrawn) ||
      !info.members.some(member => member.uid === request.removeUid && !member.self && member.displayName === request.displayName)) throw new Error(tr('멤버 정보가 변경되었습니다. 다시 선택해 주세요.'))
  }
  get readStatus(): ReadStatus { return this.status }
  get readMessage(): string { return this.message }
  get participants(): ParticipantsSnapshot | null {
    const selection = this.participantSelection
    if (!selection) return null
    const empty = (status: ParticipantsSnapshot['status'], message: string): ParticipantsSnapshot => ({ ...selection, status, message, version: '', discussion: false, groupName: null, groupPhoto: null, groupAnnouncement: null, canEditGroupAnnouncement: false, canChangeGroupName: false, memberRights: null, members: [] })
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready') return empty(this.status === 'error' ? 'error' : 'loading', tr('대화와 연결이 준비되면 멤버를 다시 표시합니다.'))
    if (this.selected?.dialog.summary.id !== selection.chatId) return empty('unavailable', tr('선택한 대화의 멤버를 다시 열어 주세요.'))
    const dialog = this.index.get(selection.chatId), doc = this.chatRows.get(`${documents}/chats/${selection.chatId}`)
    if (!dialog || !doc || !dialog.summary.participantUids.includes(this.profile.uid)) return empty('unavailable', tr('현재 참여 중인 대화를 확인할 수 없습니다.'))
    if (dialog.summary.kind === 'secret') return empty('unsupported', tr('비밀 대화의 멤버 프로필은 아직 지원하지 않습니다.'))
    try {
      const value = participantSnapshot(selection.requestId, doc, dialog, uid => this.contacts.has(uid), this.contacts.ready, this.memberRightsOn)
      if (value.groupPhoto) value.groupPhoto = { ...value.groupPhoto, ...this.groupPhoto.snapshot }
      return value
    }
    catch { return empty('error', tr('멤버 정보를 확인하지 못했습니다. 대화를 다시 불러와 주세요.')) }
  }
  openParticipants(chatId: string, requestId: string): void {
    if (this.closed || this.locked || !this.contextDialog(chatId) || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화가 준비된 뒤 멤버를 열어 주세요.'))
    this.groupName.open(requestId)
    this.groupPhoto.clear(); this.groupPhotoEditor.open(requestId)
    this.groupAnnouncement.open(requestId)
    this.memberRightsEditor.open(requestId)
    this.participantSelection = { chatId, requestId }; this.events.changed()
    // #100 ③ (security read P2): the switch read here too, so a public group's name rule follows it for every member.
    void this.groupMemberRightsOn().catch(() => {})
  }
  closeParticipants(requestId: string): void {
    if (this.participantSelection?.requestId !== requestId) return
    this.groupName.dismiss(requestId)
    this.groupPhoto.clear(); this.groupPhotoEditor.dismiss(requestId)
    this.groupAnnouncement.dismiss(requestId)
    this.memberRightsEditor.dismiss(requestId)
    this.participantSelection = null
    if (!this.closed) this.events.changed()
  }
  private groupPhotoUploadSource(chatId: string, version?: string): FirestoreDocument {
    const doc = this.chatRows.get(`${documents}/chats/${chatId}`), dialog = this.index.get(chatId)
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready' || !doc || !doc.updateTime || !dialog || dialog.summary.kind !== 'group' ||
      !dialog.summary.participantUids.includes(this.profile.uid) || (version !== undefined && documentVersion(doc) !== version)) throw new Error(tr('최신 그룹과 방장 권한을 확인해 주세요.'))
    const info = participantSnapshot('group-photo-upload', doc, dialog, () => false)
    if (info.discussion || !info.members.some(member => member.self && member.owner && !member.withdrawn)) throw new Error(tr('현재 방장인 일반 그룹에서 사진을 준비해 주세요.'))
    return doc
  }
  channelPhotoPreparation(binding: ChannelPhotoBinding) {
    const generation = this.generation, channelLifetime = this.channels.uploadLifetime
    const validate = (): void => {
      const doc = this.channels.uploadSource(binding.channelId, binding.version)
      if (this.channelPhotoUpload.blocked || generation !== this.generation || channelLifetime !== this.channels.uploadLifetime || stringField(doc.fields, 'name', 512) !== binding.title) throw new Error(tr('사진 기록을 확인한 뒤 최신 채널에서 다시 선택해 주세요.'))
    }
    validate()
    return { key: JSON.stringify(['channel-photo', this.profile.uid, generation, channelLifetime, binding.channelId, binding.version, binding.kind]), validate, load: async () => null }
  }
  // gaps-4 #13: a photo chosen in the new-group step, before the group exists — tdesktop's GroupInfoBox holds the image and
  // uploads it once the group is made (add_contact_box.cpp ChatCreateDone :100-104). Held for this account and the chat id
  // the step made; after the group is listed it goes through the group photo queue as any group photo does.
  newGroupPhotoPreparation(chatId: string) {
    const generation = this.generation
    const validate = (): void => { if (this.closed || this.locked || generation !== this.generation) throw new Error(tr('사진을 다시 선택해 주세요.')) }
    validate()
    return { key: JSON.stringify(['new-group-photo', this.profile.uid, generation, chatId]), validate, load: async () => null }
  }
  groupPhotoPreparation(binding: GroupPhotoBinding) {
    const generation = this.generation
    const validate = (): void => {
      const doc = this.groupPhotoUploadSource(binding.chatId, binding.version)
      if (this.groupPhotoUpload.blocked(binding.chatId) || generation !== this.generation || decodeDialog(doc, this.profile.uid).summary.title !== binding.title) throw new Error(tr('사진 기록을 확인한 뒤 최신 그룹에서 다시 선택해 주세요.'))
    }
    validate()
    return { key: JSON.stringify(['group-photo', this.profile.uid, generation, binding.chatId, binding.version]), validate, load: async () => null }
  }
  loadGroupPhoto(request: GroupPhotoRequest): Promise<void> { return this.groupPhoto.load(request) }
  private directAvatarSource(chatId: string) {
    const doc = this.chatRows.get(`${documents}/chats/${chatId}`), dialog = this.index.get(chatId), reader = this.reader
    if (!dialog) {
      // A new 1:1 chat has no chat document until its first message; its row, header and info
      // follow the peer's live profile like Telegram's UserData instead of the name saved when it was opened.
      const pending = this.delivery.pendingDirects().find(item => item.chatId === chatId)
      // B180: anyone, contact or not (a «채팅으로 문의하기» chat with the support account) — the picture follows B153's rule.
      if (this.closed || this.locked || !reader || !pending || pending.peerUid === this.profile.uid) throw new Error(tr('현재 새 대화를 확인해 주세요.'))
      return { uid: pending.peerUid, reader, personalURL: this.contacts.personalPhotos.url(pending.peerUid), contact: this.contacts.has(pending.peerUid) }
    }
    if (this.closed || this.locked || this.status !== 'ready' || !doc?.updateTime || !dialog || !reader ||
      dialog.summary.kind !== 'direct' || chatId === `memo_${this.profile.uid}` || dialog.summary.participantUids.length !== 2 ||
      !dialog.summary.participantUids.includes(this.profile.uid)) throw new Error(tr('현재 개인 대화를 확인해 주세요.'))
    const uid = dialog.summary.participantUids.find(uid => uid !== this.profile.uid)
    // B180: a 1:1 with someone not on the contact list (the official notice account, the support account) has its picture
    // too, by B153's rule: only what they show to everyone (PeerProfiles.photoFor).
    if (!uid) throw new Error(tr('현재 연락처를 확인해 주세요.'))
    const info = participantSnapshot('direct-avatar', doc, dialog, () => false)
    if (info.discussion || !info.members.some(member => member.self && !member.withdrawn) || !info.members.some(member => member.uid === uid && !member.withdrawn)) throw new Error(tr('현재 멤버를 확인해 주세요.'))
    return { uid, reader, personalURL: this.contacts.personalPhotos.url(uid), contact: this.contacts.has(uid) }
  }
  // The people whose public profile this account follows besides its contacts: the other side of every 1:1 (B48), and
  // of a new chat before its first message (B180 — its name, picture and official mark, contact or not).
  private followPeople(): void {
    if (this.closed) return
    this.contacts.followPeers([...[...this.index.values()].flatMap(value => value.summary.kind === 'direct' ? value.summary.participantUids.filter(uid => uid !== this.profile.uid) : []),
      ...this.delivery.pendingDirects().map(item => item.peerUid)])
  }
  // P2 gaps #6 (tdesktop attaches the history peer's userpic it has, mac_un.mm:406-428): the chat's picture from memory or
  // this device's userpic cache — never a download for a notification. Nothing while locked (the sources refuse).
  private async noticePicture(chatId: string): Promise<{ bytes: Buffer; mime: string } | null> {
    if (this.closed || this.locked) return null
    const raw = this.dialogAvatars.noticeRaw(chatId)
    if (!raw) return null
    // Bundle 0315 security pass P2: a person's picture follows the server's rule here too — the signed answer's picture,
    // none when hidden or not known; the document's address only while the rule is not in force.
    let key = raw
    const dialog = this.index.get(chatId)?.summary, peerUid = dialog?.kind === 'direct' ? dialog.participantUids.find(uid => uid !== this.profile.uid) : undefined
    if (peerUid) {
      const rule = this.photoAddresses.peek(peerUid)
      if (rule !== 'off') { if (rule === 'unknown' || rule.kind !== 'signed') return null; key = signedKey(rule) }
    }
    const picture = rememberedImage(key, avatarDisplayLimits) ?? await this.userpics.read(key, avatarDisplayLimits.maxBytes)
    return picture && !this.closed && !this.locked ? picture : null
  }
  private dialogAvatarSource(chatId: string): FirestoreDocument {
    const doc = this.chatRows.get(`${documents}/chats/${chatId}`), dialog = this.index.get(chatId)
    if (this.closed || this.locked || this.status !== 'ready' || !doc?.updateTime || !dialog || dialog.summary.kind !== 'group' ||
      !dialog.summary.participantUids.includes(this.profile.uid)) throw new Error(tr('현재 그룹을 확인해 주세요.'))
    const info = participantSnapshot('dialog-avatar', doc, dialog, () => false)
    if (!info.groupPhoto || !info.members.some(member => member.self && !member.withdrawn)) throw new Error(tr('현재 그룹 사진을 확인해 주세요.'))
    return doc
  }
  clearGroupPhoto(request: GroupPhotoClear): Promise<GroupPhotoResult> { return this.groupPhotoEditor.save(request) }
  groupPhotoResponse(token: string, request: Request): Response { return this.groupPhoto.response(token, request) }
  private groupPhotoSource(request: GroupPhotoRequest, exact: boolean, owner = false): FirestoreDocument {
    const selection = this.participantSelection, dialog = this.index.get(request.chatId), doc = this.chatRows.get(`${documents}/chats/${request.chatId}`)
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready' || !selection || selection.requestId !== request.requestId || selection.chatId !== request.chatId ||
      this.selected?.dialog.summary.id !== request.chatId || !dialog || !doc || !doc.updateTime || dialog.summary.kind !== 'group' || !dialog.summary.participantUids.includes(this.profile.uid) ||
      (exact && documentVersion(doc) !== request.version)) throw new Error(tr('최신 그룹과 참여 상태를 다시 확인해 주세요.'))
    const info = participantSnapshot(request.requestId, doc, dialog, () => false)
    if (!info.groupPhoto || !info.members.some(member => member.self && !member.withdrawn) || (owner && (!info.members.some(member => member.self && member.owner && !member.withdrawn) || (exact && !info.groupPhoto.hasPhoto)))) throw new Error(tr('현재 그룹 사진과 변경 권한을 확인해 주세요.'))
    return doc
  }
  saveGroupAnnouncement(request: GroupAnnouncementEdit): Promise<GroupAnnouncementResult> { return this.groupAnnouncement.save(request) }
  private groupAnnouncementSource(request: GroupAnnouncementEdit, exact: boolean): FirestoreDocument {
    const current = this.participants
    if (!current || current.status !== 'ready' || current.requestId !== request.requestId || current.chatId !== request.chatId ||
      !current.canEditGroupAnnouncement || current.groupAnnouncement === null) throw new Error(tr('현재 방장인 일반 그룹 정보를 확인해 주세요.'))
    const doc = this.chatRows.get(`${documents}/chats/${request.chatId}`)
    if (!doc || !doc.updateTime || (exact && (documentVersion(doc) !== request.version || current.groupAnnouncement === request.text))) throw new Error(tr('그룹 정보가 변경되었습니다. 최신 정보에서 다시 편집해 주세요.'))
    return doc
  }
  saveGroupName(request: GroupNameEdit): Promise<GroupNameResult> { return this.groupName.save(request) }
  // #100 ③: whether the server takes memberRights — the creator's row shows only then (contracts/group-permissions.md §6).
  async groupMemberRightsOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    const on = (await this.memberRightsRead().catch(() => null)) === true
    if (on !== this.memberRightsOn && !this.closed) { this.memberRightsOn = on; this.events.changed() }
    return on
  }
  // Security read P3: the switch read again before a save — a box opened while it was on does not write after it went off.
  async saveMemberRights(request: MemberRightsEdit): Promise<MemberRightsResult> {
    if (!await this.groupMemberRightsOn()) throw new Error(tr('현재 방장인 일반 그룹 정보를 확인해 주세요.'))
    return this.memberRightsEditor.save(request)
  }
  private memberRightsSource(request: MemberRightsEdit, exact: boolean): FirestoreDocument {
    const current = this.participants, dialog = this.index.get(request.chatId)
    if (!current || current.status !== 'ready' || current.requestId !== request.requestId || current.chatId !== request.chatId || current.discussion ||
      current.memberRights === null || !this.memberRightsOn || !dialog || dialog.summary.publicGroup ||
      !current.members.some(member => member.self && member.owner && !member.withdrawn)) throw new Error(tr('현재 방장인 일반 그룹 정보를 확인해 주세요.'))
    const doc = this.chatRows.get(`${documents}/chats/${request.chatId}`)
    if (!doc || !doc.updateTime || (exact && (documentVersion(doc) !== request.version ||
      (current.memberRights.pinMessages === request.pinMessages && current.memberRights.changeInfo === request.changeInfo)))) throw new Error(tr('그룹 정보가 변경되었습니다. 최신 정보에서 다시 편집해 주세요.'))
    return doc
  }
  private groupNameSource(request: GroupNameEdit, exact: boolean): FirestoreDocument {
    const current = this.participants
    if (!current || current.status !== 'ready' || current.requestId !== request.requestId || current.chatId !== request.chatId ||
      current.discussion || current.groupName === null || !current.canChangeGroupName || !current.members.some(member => member.self && !member.withdrawn)) throw new Error(tr('현재 참여 중인 일반 그룹 정보를 확인해 주세요.'))
    const doc = this.chatRows.get(`${documents}/chats/${request.chatId}`)
    if (!doc || !doc.updateTime || (exact && (documentVersion(doc) !== request.version || current.groupName === request.name))) throw new Error(tr('그룹 정보가 변경되었습니다. 최신 정보에서 다시 편집해 주세요.'))
    return doc
  }
  // Review 11-30 15:3x ③ · 14:0x (contracts/invite-check.md §3): «연락처에 추가» uses the link (add: true) and adds the person it
  // answered with — a private account too, whom a public ID lookup would not find. A maker with no name is named by their ID.
  async addInviteContact(token: string): Promise<ParticipantAddResult> {
    if (this.closed || this.locked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    // A one-time link is used only when its maker can be written here at once (2-18 -13 review, finding 1).
    if (!this.contacts.ready) throw new Error(tr('연락처 목록을 불러온 뒤 다시 선택해 주세요.'))
    const before = this.contacts.uids(), maker = await this.accountTools.useInviteLink(token)
    return this.contacts.addFromInvite({ uid: maker.uid, userId: maker.userId, displayName: maker.displayName.trim() || maker.userId, photoURL: maker.photoURL }, before.has(maker.uid))
  }
  addParticipantContact(request: ParticipantAddRequest): Promise<ParticipantAddResult> {
    return this.addChatContact({ id: request.id, chatId: request.chatId, uid: request.uid })
  }
  deleteInquiryRoom(inquiryId: string): Promise<'done' | 'unconfirmed'> { return this.channelInquiries.deleteRoom(inquiryId) }
  addInquiryContact(request: InquiryContactRequest): Promise<ParticipantAddResult> {
    return this.addChatContact({ id: request.id, chatId: request.inquiryId, uid: request.uid, kind: 'inquiry' })
  }
  addChatContact(target: ChatContactTarget): Promise<ParticipantAddResult> {
    if (!this.contacts.ready) throw new Error(tr('연락처 목록을 불러온 뒤 다시 선택해 주세요.'))
    return this.participantAdd.add(target)
  }
  // The person must still be a member of this chat (not a discussion, not secret) with a name in
  // its participant info. The chat's version is not compared: read receipts and new messages
  // change the chat document all the time and do not change who can be added.
  private resolveChatContact(target: ChatContactTarget, fresh?: FirestoreDocument): ContactCreateFields {
    if (target.kind === 'inquiry') return this.channelInquiries.contactSource(target.chatId, target.uid)
    const path = `${documents}/chats/${target.chatId}`, doc = fresh ?? this.chatRows.get(path)
    if (this.closed || this.locked || !doc || doc.name !== path) throw new Error(tr('대화 정보를 확인할 수 없습니다.'))
    const dialog = decodeDialog(doc, this.profile.uid)
    if (dialog.summary.kind === 'secret' || target.uid === this.profile.uid || !dialog.summary.participantUids.includes(this.profile.uid) || !dialog.summary.participantUids.includes(target.uid)) throw new Error(tr('현재 멤버를 확인할 수 없습니다.'))
    const info = participantSnapshot('contact-add', doc, dialog, () => false)
    if (info.discussion || !info.members.some(member => member.uid === target.uid && !member.withdrawn)) throw new Error(tr('현재 멤버를 확인할 수 없습니다.'))
    return roomContactFields(doc, target.uid)
  }
  private discussionDestination(request: ChannelDiscussionNavigation) {
    this.credentials.signal.throwIfAborted()
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready' || !this.reader) throw new Error(tr('최신 대화 목록과 연결 상태를 확인해 주세요.'))
    const channel = this.discussionChannelSource(request), owner = identifier(stringField(channel.fields, 'ownerId', 160))
    const path = `${documents}/chats/${request.chatId}`, doc = this.chatRows.get(path), dialog = this.index.get(request.chatId)
    if (!doc || doc.name !== path || !doc.updateTime || !dialog || !dialog.summary.version || dialog.summary.kind !== 'group' ||
      stringField(doc.fields, 'type', 32) !== 'group' || doc.fields.isChannelDiscussion?.booleanValue !== true ||
      stringField(doc.fields, 'channelId', 160) !== request.channelId || stringField(doc.fields, 'createdBy', 160) !== owner ||
      !dialog.summary.participantUids.includes(this.profile.uid) || boolField(mapField(mapField(doc.fields, 'participantInfo'), this.profile.uid), 'accountDeleted') ||
      documentVersion(doc) !== dialog.summary.version) throw new Error(tr('현재 참여 중인 이 채널의 토론방을 확인할 수 없습니다.'))
    return { channel, owner, dialog }
  }
  // The channel behind a discussion room: the channel list's copy when that list is open, otherwise
  // the one the chat list reads for the room's picture - so the room can be left from the chat list,
  // as iOS commitPendingLocalChatDeletion leaves a discussion room deleted for me.
  private discussionChannelSource(request: ChannelDiscussionNavigation): FirestoreDocument {
    try { return this.channels.discussionNavigationSource(request) }
    catch (error) {
      const doc = this.discussionAvatars.document(request.channelId)
      if (!doc) throw error
      const reference = channelDiscussionReference(doc)
      if (!doc.updateTime || documentVersion(doc) !== request.version || reference.status !== 'known' || reference.chatId !== request.chatId) throw new Error(tr('채널 토론방 연결 정보가 변경되었습니다.'))
      return doc
    }
  }
  discussionRowDeparture(chatId: string): ChannelDiscussionNavigation {
    const dialog = this.index.get(chatId)?.summary
    if (this.closed || this.locked || !dialog?.discussion || !dialog.channelId) throw new Error(tr('토론방을 다시 선택해 주세요.'))
    const doc = this.channels.currentDocument(dialog.channelId) ?? this.discussionAvatars.document(dialog.channelId)
    if (!doc?.updateTime) throw new Error(tr('채널 정보를 아직 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'))
    const selection = { channelId: dialog.channelId, version: documentVersion(doc), chatId }
    this.resolveDiscussionDeparture(selection)
    return selection
  }
  resolveChannelDiscussion(request: ChannelDiscussionNavigation): ChannelDiscussionDestination {
    const { dialog } = this.discussionDestination(request)
    if (dialog.summary.historyAccess !== 'ready') throw new Error(tr('토론방 기록 공개 범위를 먼저 확인해 주세요.'))
    return { chatId: request.chatId, version: dialog.summary.version }
  }
  resolveDiscussionDeparture(request: ChannelDiscussionNavigation): Omit<GroupLeaveRequest, 'id'> {
    const { channel, owner, dialog } = this.discussionDestination(request), group = dialog.summary
    if (group.participantUids.length > roomMembersMax) throw new Error(tr('현재 참여 인원은 서버의 나가기 처리 범위를 넘습니다.'))
    return { chatId: request.chatId, version: group.version, title: group.title, owner: owner === this.profile.uid, participantCount: group.participantUids.length,
      discussion: { channelId: request.channelId, version: request.version, title: stringField(channel.fields, 'name', 512).trim() } }
  }
  async discussionLeaveWork(target: ChannelDiscussionNavigation, clear?: DiscussionLeaveWorkClear): Promise<DiscussionLeaveWork> {
    const validate = (): void => { this.resolveDiscussionDeparture(target) }
    validate()
    const work = await this.delivery.discussionLeaveWorkState<Omit<DiscussionLeaveWork, 'selectedAttachment'>>(clear ? { kind: 'discussion-leave-clear-drafts', request: clear } : { kind: 'discussion-leave-work', chatId: target.chatId }, validate)
    validate()
    return { ...work, selectedAttachment: this.delivery.hasLeaveAttachment(target.chatId) }
  }
  async dismissDiscussionLeaveWork(request: DiscussionLeaveWorkDismiss): Promise<DiscussionLeaveWork> {
    const validate = (): void => { this.resolveDiscussionDeparture(request.target) }
    validate()
    if (request.kind === 'outgoing') await this.delivery.discard(request.target.chatId, request.id, request, validate)
    else await this.delivery.discussionLeaveWorkState({ kind: 'discussion-leave-dismiss-record', request }, validate)
    validate()
    return this.discussionLeaveWork(request.target)
  }
  // Backlog #80: a discussion group of a channel that is not public — or not yet known to be — is protected: left out of
  // screenshots, its words not copied, its messages not forwarded and its media not saved, as tdesktop decides all of them
  // with one !allowsForwarding() (shared/copy-protection.ts).
  private roomContentProtected(dialog: DialogSummary): boolean {
    if (!dialog.discussion || !dialog.channelId) return false
    const channel = this.channels.currentDocument(dialog.channelId) ?? this.discussionAvatars.document(dialog.channelId)
    try { return !channel || channelContentProtected(channelDocumentType(channel.fields)) } catch { return true /* An unreadable type protects, as a failed read does on iOS. */ }
  }
  dialogs(): DialogSummary[] {
    return this.list.map(dialog => {
      // Decide-86c U1 · U2: the count every surface reads — rows, tabs, the badge, the title — with this device's reads.
      const shown = this.localReads.apply(dialog, this.connection === 'ready')
      // A discussion group whose copied address is missing falls back to the channel's own picture.
      const own = this.dialogAvatars.snapshot(dialog.id)
      const avatar = own ?? (dialog.discussion && dialog.channelId ? this.discussionAvatars.snapshot(dialog.channelId) : null)
      const sends = this.delivery.chatSendState(dialog.id, dialog.top ? positionMilliseconds(dialog.top) : null)
      const draft = this.delivery.chatDraft(dialog.id)
      if (!dialog.discussion || !dialog.channelId) return { ...shown, readSync: this.reads.state(dialog.id), avatar, sends, draft }
      const contentProtected = this.roomContentProtected(dialog)
      return { ...shown, readSync: this.reads.state(dialog.id), avatar, contentProtected, sends, draft }
    })
  }
  private pinSource(request: DialogPinRequest, exact: boolean): FirestoreDocument | undefined {
    const current = this.contextDialog(request.chatId)
    if (this.locked || !current || current.kind === 'secret' || current.id === `memo_${this.profile.uid}` || !current.participantUids.includes(this.profile.uid)) throw new Error(tr('현재 대화와 연결 상태를 확인해 주세요.'))
    const doc = this.pinRows.get(`${documents}/users/${this.profile.uid}/dialogStates/${request.chatId}`)
    if (exact && ((doc && !documentVersion(doc)) || (doc ? documentVersion(doc) : '') !== request.version || current.pinned === request.pinned)) throw new Error(tr('고정 상태가 변경되었습니다. 최신 목록에서 다시 선택해 주세요.'))
    return doc
  }
  // B502: every chat of a new pin order is one of mine, still pinned, from the same pin copy the order was made on.
  private pinOrderSource(request: DialogPinOrderRequest): FirestoreDocument[] {
    return request.chats.map(chat => {
      const current = this.contextDialog(chat.chatId)
      if (this.locked || !current || current.kind === 'secret' || current.id === `memo_${this.profile.uid}` || !current.participantUids.includes(this.profile.uid)) throw new Error(tr('현재 대화와 연결 상태를 확인해 주세요.'))
      const doc = this.pinRows.get(`${documents}/users/${this.profile.uid}/dialogStates/${chat.chatId}`)
      if (!doc || !current.pinned || documentVersion(doc) !== chat.version) throw new Error(tr('고정 상태가 변경되었습니다. 최신 목록에서 다시 선택해 주세요.'))
      return doc
    })
  }
  private manualUnreadSource(request: ManualUnreadRequest, exact: boolean): void {
    const current = this.contextDialog(request.chatId)
    if (this.locked || !current || current.kind === 'secret' || current.id === `memo_${this.profile.uid}` || !current.participantUids.includes(this.profile.uid)) throw new Error(tr('현재 대화와 연결 상태를 확인해 주세요.'))
    // Marking the open chat unread would be read straight back; clearing its mark is what opening it does (B104).
    if (exact && (current.version !== request.version || !current.version || (request.markedUnread && this.selected?.dialog.summary.id === request.chatId) ||
      request.markedUnread === (effectiveUnreadCount(current) > 0))) throw new Error(tr('최신 목록에서 읽음 표시를 다시 선택해 주세요.'))
  }
  private empty(status: HistorySnapshot['status'], message = ''): HistorySnapshot {
    return { revision: ++this.revision, messages: [], before: null, hasMore: false, newerAvailable: false, status, message }
  }
  // keepPicked: the list came apart, not the chat left — an open send box keeps its files (#745).
  private clearHistory(status: ReadStatus = 'loading', message = '', keepPicked = false): void {
    this.presence?.setPeers('chat', []); this.presence?.setPeers('group', []); this.presence?.setGroupCount(null)
    this.pins?.clear(status === 'loading' && !message && !this.locked && !this.closed)
    this.deferred?.clear(); this.pendingDeferred = null
    this.stopTyping(); this.typing?.clear()
    this.groupAnnouncement.pause(); this.memberRightsEditor.pause(); this.groupPhoto.clear(); this.groupPhotoEditor.pause(); this.groupPhotoUpload.pause(); this.channelPhotoUpload.pause(); this.channelAccess.pause(); this.channelJoinDecisions.pause()
    this.groupName.pause()
    this.participantAdd.pause()
    // #654: one sent from a field is the account's from the press (tdesktop queues it at once): only the others read the chat that closes.
    if (!this.forwardPreparation?.draft) this.cancelForwardPreparation()
    this.draftReply.clear()
    this.cancelSearch(); this.dropRoomMedia()
    if (!keepPicked) this.delivery.discardAttachment()
    this.delivery.historyClosed()
    this.media.clear(); this.openingMedia = ''; this.viewed.clear()
    this.videosAhead.hold(false)
    const old = this.selected
    this.selected = null
    this.syncPresence()
    // A chat left in the ordinary way is kept; one that failed, went away or closed under the lock is not.
    const kept = old && status === 'loading' && !message && !this.locked && !this.closed ? old.keep() : null
    if (old && kept) this.keptHistories.keep(old.dialog.summary.id, kept)
    old?.close()
    if (old) this.events.history(old.dialog.summary.id, this.empty(status, message))
  }
  private clearVisible(status: ReadStatus, message = ''): void {
    this.dialogAvatars.clear()
    this.voiceDraftStorage.invalidate();this.backgroundStorage.invalidate()
    this.dialogPins.pause()
    this.manualUnread.pause()
    this.firstList.cleared()
    this.status = status; this.message = message; this.list = []; this.index.clear(); this.keptHistories.clear()
    this.delivery.pause()
    this.reads.pause()
    this.actions.pause()
    this.notifications.pause()
    this.channelNewPosts.clearShown()
    this.cancelForwardPreparation()
    this.clearHistory(status, message, true); this.pins?.forget(); this.events.changed()
  }
  private stop(): void {
    this.discussionHistory.clear()
    this.ahead.clear()
    this.dialogAvatars.clear()
    this.groupAnnouncement.pause(); this.memberRightsEditor.pause(); this.groupPhoto.clear(); this.groupPhotoEditor.pause(); this.groupPhotoUpload.pause(); this.channelPhotoUpload.pause(); this.channelAccess.pause(); this.channelJoinDecisions.pause()
    this.groupName.pause()
    this.voiceDraftStorage.invalidate();this.backgroundStorage.invalidate()
    this.participantAdd.pause()
    this.dialogPins.pause()
    this.manualUnread.pause()
    this.inquiryRows.pause()
    this.folders.pause()
    this.joinApprovals.pause()
    this.channelNewPosts.pause()
    this.dialogPreferences.pause()
    this.cloudDrafts.pause()
    this.held.pause()
    this.hiddenPosts.pause()
    this.discussionAvatars.pause()
    this.photoPreviews.clear(); this.videoFrames.clear(); this.roundLoops.clear(); this.channelFilms.clear(); this.forwardPreview.close()
    this.listTyping.clear()
    this.generation++; this.reader?.close(); this.reader = null
    this.chatsCurrent = false; this.pinsCurrent = false; this.chatRows.clear(); this.pinRows.clear()
  }
  setConnection(state: ConnectionState): void {
    if (this.closed) return
    this.connection = state
    // A contact's stories are read from Firestore and their reaction and view receipt are written there, so
    // they are not stopped by the socket going down; only what is sent through the socket waits for it.
    if (state !== 'ready') { this.groupPhotoUpload.pause(); this.channelPhotoUpload.pause(); this.channelAccess.pause(); this.channelJoinDecisions.pause(); this.discussionJoin.pause(); this.commentCreation.pause(); this.postCreation.pause(); this.inquirySends.pause(); this.channelOperations.pause(); this.historyClears.pause(); this.hiddenUploads.pause(); this.channelCreation.pause(); this.noteCreation.pause(); this.storyCaptionSave.pause(); this.storyRemoval.pause(); this.storyPrivacyMove.pause(); this.storyHiddenChange.pause(); this.storyReplyDraft.pause(); this.storyPublication.pause(); this.storyVideoUpload.pause(); this.noteEditComparison.pause(); this.storyHiddenAudience.pause(); }
    else { void this.channelJoinDecisions.refresh().catch(() => {}); void this.channelAccess.refresh().catch(() => {}); void this.channelPhotoUpload.refresh().catch(() => {}); void this.groupPhotoUpload.refresh().catch(() => {}); void this.discussionJoin.refresh().catch(() => {}); this.postCreation.resume(); this.commentCreation.resume(); this.noteCreation.resume(); void this.noteTextSaves.resume(); this.inquirySends.resume(); this.channelOperations.resume(); this.historyClears.resume(); this.hiddenUploads.resume() }
    // What is read and shown — the contacts, the profiles, their pictures — is not told about a socket that went
    // down: telling them would throw away what is on screen (Contacts.invalidate clears the pictures) and Telegram
    // keeps its userpics through a reconnect. They are started again when the connection is back.
    if (state === 'ready') {
      this.selfProfile.connection(true); this.contacts.connection(true); this.channels.connection(true); this.channelHome.resume(); this.personalChannels.resume(); this.postCards.resume()
      this.stickerLibrary.connection(true); this.leftNames.retryNow(); this.viewerNames.retryNow(); this.widerBlocks.retryNow(); this.folderChanges.retryNow(); this.noteChanges.retryNow()
    }
    // My own stories, the notes, a public channel's preview and the searches are read from Firestore too:
    // Dialogs::Stories keeps the row it has while the connection comes back, and the list beside it keeps
    // its rows. Emptying them here is what made the story row and the notes page go blank on a blip.
    // Telegram keeps the chats list, the open history and every topic while it reconnects (the title only says
    // «Connecting...»); nothing is thrown away because a socket went down. The server drops this socket when the
    // login token expires and on every network blip, so what was read stays: the reads retry on their own and keep
    // their last snapshot meanwhile, and only what sends waits for the connection.
    if (state === 'ready') {
      if (!this.reader) this.refresh()
      else if (this.chatsCurrent && this.pinsCurrent) this.rebuild()
      this.topicDeletions.connectionChanged(); this.videosAhead.again()
    } else {
      // #744: the notifications shown stay, and what waits to be shown goes on: they are read from Firestore, and the list stands.
      this.dialogPins.pause(); this.manualUnread.pause(); this.delivery.pause(); this.reads.pause(); this.actions.pause()
    }
    this.events.changed()
  }
  refresh(): void {
    if (this.closed) return
    this.listRetryAt = null
    this.stop(); this.clearVisible('loading')
    if (this.connection !== 'ready' || this.credentials.signal.aborted) return
    const generation = this.generation
    const active = (): boolean => !this.closed && generation === this.generation
    const failed = (error: ReadFailure): void => {
      if (!active()) return
      this.stop(); this.clearVisible('error', error.message)
      this.retryList()
    }
    try {
      const reader = new FirestoreReader(this.credentials, takeLine(this.profile.uid))
      this.reader = reader
      this.rebindPendingDeferred()
      // #294 first open (review 18:3x A): the stream rooms' histories ride is opened now, beside the list's — no target, no
      // reads — so even the first room opened in a run is an addTarget on a started stream (history-reader start).
      reader.warmHistory()
      reader.listOwnChannels(this.credentials.signal) // #564
      // #811 · #906: beside the chats, not after them: their rows stand among the chats'.
      this.inquiryRows.resume()
      this.held.resume()
      const observe = (kind: 'chats' | 'pins'): void => {
        const query = kind === 'chats' ? {
          parent: documents,
          structuredQuery: { from: [{ collectionId: 'chats' }],
            where: { fieldFilter: { field: { fieldPath: 'participantUids' }, op: 'ARRAY_CONTAINS', value: { stringValue: this.profile.uid } } },
            orderBy: [{ field: { fieldPath: 'lastMessageAt' }, direction: 'DESCENDING' }, { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }] }
        } : { parent: `${documents}/users/${this.profile.uid}`, structuredQuery: { from: [{ collectionId: 'dialogStates' }] } }
        reader.watch({ query }, this.credentials.signal, {
          snapshot: rows => {
            if (!active()) return
            // Every listen (and every one started again) first says reconnecting or loading, which leaves chatsCurrent
            // false: its first snapshot is the catch-up, not a live read (B467d).
            const first = kind === 'chats' && !this.chatsCurrent
            if (kind === 'chats') { this.chatRows = rows; this.chatsCurrent = true; this.listEverCurrent = true; this.listAttempts = 0 }
            else { this.pinRows = rows; this.pinsCurrent = true }
            try { this.rebuild() } catch (error) { failed(error instanceof ReadFailure ? error : new ReadFailure('data')); return }
            if (kind === 'chats' && this.pinsCurrent) this.peerReads.observe([...this.index.values()].map(value => value.summary), first)
          },
          // Telegram keeps the dialogs list while it reconnects; the next consistent snapshot replaces it.
          reconnecting: () => {
            if (!active()) return
            if (kind === 'chats') this.chatsCurrent = false
            else this.pinsCurrent = false
            this.dialogPins.pause(); this.manualUnread.pause(); this.delivery.pause(); this.reads.pause(); this.actions.pause() // The notifications stay (#744).
            this.events.changed()
          },
          state: (state, error) => {
            if (!active()) return
            if (state === 'error') failed(error ?? new ReadFailure('network'))
            else if (state === 'loading') {
              if (kind === 'chats') this.chatsCurrent = false
              else this.pinsCurrent = false
              this.clearVisible('loading', error?.message ?? '')
            }
          },
        }, 10000)
      }
      observe('chats'); observe('pins')
      // B327: this account's own boundaries (users/{uid}/historyClears), written by clearMorseHistoryForMe from any of
      // its devices. The list does not wait for them, and a refusal (a server without them yet) leaves the list as it is.
      reader.watch({ query: { parent: `${documents}/users/${this.profile.uid}`, structuredQuery: { from: [{ collectionId: 'historyClears' }] } } }, this.credentials.signal, {
        snapshot: rows => {
          if (!active()) return
          const mine = decodeHistoryClears(rows.values(), this.profile.uid)
          this.channelInquiries.setMine(mine.inquiries)
          this.inquiryRows.setMine(mine.inquiries); this.clearsKnown = true; this.firstList.answered()
          this.pins.putBack(mine.chats)
          if (this.hiddenChats.setServer(mine.chats) && this.chatsCurrent && this.pinsCurrent) this.rebuild()
          this.events.changed()
        },
        reconnecting: () => {},
        // Refused: there is nothing to wait for.
        state: state => { if (active() && state === 'error' && !this.clearsKnown) { this.clearsKnown = true; this.firstList.answered(); this.events.changed() } }
      }, 5000, 4 * 1024 * 1024)
      // B327b: this account's «나에게만 삭제» from any of its devices (users/{uid}/hiddenMessages, written by
      // hideMorseMessagesForMe). Taken into this device's own list; a refusal (a server without it yet) changes nothing.
      reader.watch({ query: { parent: `${documents}/users/${this.profile.uid}`, structuredQuery: { from: [{ collectionId: 'hiddenMessages' }] } } }, this.credentials.signal, {
        snapshot: rows => { if (active()) this.hiddenMessages.setServer(decodeHiddenMessages(rows.values(), this.profile.uid)) },
        reconnecting: () => {},
        state: () => {}
      }, 5000)
      // B343: the server translation switch, read as the server decides it (morse-feature-switch decide): on for everyone
      // (app_config/server_translation.enabled) or for this account (featureAccess/state.serverTranslation). Off until
      // read, and off again on a refusal or a missing document; the listen stays.
      // #818's switch comes with it: one document more on a listen that is there anyway.
      const switchNames = [`${documents}/app_config/server_translation`, `${documents}/${featureAccessPath(this.profile.uid)}`, `${documents}/app_config/channel_new_post_push`]
      reader.watch({ documents: { documents: switchNames } }, this.credentials.signal, {
        snapshot: rows => {
          if (!active()) return
          const on = featureOn('server_translation', rows.get(switchNames[0]!) ?? null, rows.get(switchNames[1]!) ?? null)
          if (on !== this.serverTranslation) { this.serverTranslation = on; this.events.changed() }
          this.channelNewPosts.setOn(featureOn('channel_new_post_push', rows.get(switchNames[2]!) ?? null, rows.get(switchNames[1]!) ?? null))
        },
        reconnecting: () => {},
        state: state => { if (active() && state === 'error' && this.serverTranslation) { this.serverTranslation = false; this.events.changed() } }
      }, 3)
    } catch (error) { failed(error instanceof ReadFailure ? error : new ReadFailure('data')) }
  }
  // Telegram R-60 / A11 §4: a person's name is the same on every screen — the chat list, the chat's header and a
  // group's sender names use what the contacts and profiles use: the name this account saved, then the person's public
  // profile, and only then the room's copy (participantInfo, written when the room was made and not when the person
  // renamed: B48). A withdrawn account and a discussion room's owner (named after the channel) keep their names.
  // Decide-86b N4 (history.cpp:1701-1705): a discussion chat whose channel screen is open is on view for its post cards.
  private channelScreenOf(chatId: string): boolean {
    const summary = this.index.get(chatId)?.summary
    return Boolean(summary?.discussion && summary.channelId && this.channels.posts.openChannelId === summary.channelId)
  }
  private applyNames(value: ReadDialog): void {
    const summary = value.summary, deleted = tr('탈퇴한 계정')
    if (summary.kind === 'secret') return
    for (const uid of Object.keys(value.participantNames)) {
      if (uid === this.profile.uid || value.participantNames[uid] === deleted || uid === value.channelVoice?.uid) continue
      const name = this.contacts.personName(uid, summary.kind === 'direct')
      if (name) value.participantNames[uid] = name
    }
    // #704: whoever wrote here and left, by the same names (saved, then their public profile).
    for (const uid of this.leftIn.get(summary.id) ?? []) {
      const name = value.participantNames[uid] || !this.mayNameLeft(value, uid) ? '' : this.contacts.personName(uid) || this.leftNames.known(uid)
      if (name) value.participantNames[uid] = name
    }
    value.leftName = uid => this.leftName(value, uid)
    // Backlog #60: a group's line after its writer's name — «나», else the name above (saved, profile, the room's copy),
    // else a contact's for one no longer in the room; none when the row has no line (tdesktop dialogs_message_view.cpp:612).
    const sender = summary.kind === 'group' && summary.preview ? summary.topSenderId : undefined
    const from = !sender ? '' : sender === this.profile.uid ? tr('나') : value.participantNames[sender] || this.contacts.personName(sender) || (this.mayNameLeft(value, sender) ? this.leftNames.known(sender) : '')
    if (from) summary.topSender = from; else delete summary.topSender
    // B440a: a member service line in the row is drawn again with these names — and a contact's name for one no longer
    // in the room (removed, left), before the copy the line carries.
    if (value.memberEvent) value.summary.preview = memberServiceText(value.memberEvent, uid => value.participantNames[uid] || this.contacts.personName(uid) || '').slice(0, 300)
    if (summary.kind !== 'direct' || summary.id.startsWith('memo_') || summary.title === deleted) return
    const peer = summary.participantUids.find(uid => uid !== this.profile.uid)
    const name = peer ? this.contacts.personName(peer, true) : ''
    if (name) summary.title = name
    const official = peer ? this.contacts.personOfficial(peer) : null
    if (official) summary.official = official
  }
  private namesApplied = -1
  private renameDialogs(): void {
    if (this.contacts && this.contacts.namesRevision !== this.namesApplied && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() }
  }
  // Review 12-02 15:3x ③ (tdesktop History::clearUpTill, history.cpp:4518-4540): the open room is opened again when its
  // boundary moves (a history clear, here or on another device); the photos of the rows the old window held at or before
  // the new boundary go to the cache queue first (deleted-photo-cache.ts). A room not open has no rows here, as tdesktop
  // clears only the items it has.
  private dropClearedPhotos(history: HistoryReader, cutoff: MessagePosition | null | undefined): void {
    const { gone, inUse } = history.clearedPhotos(cutoff)
    this.deletedPhotos.schedule(history.dialog.summary.id, gone, inUse)
  }
  // #1182 (review 12-28 09:18): what this device keeps of a chat goes with its history — deleted or cleared, here, on another device or by the other side.
  // tdesktop clears the photos of the items it holds (above); here the chat's folder says which files are its own, whatever was open. With something left
  // after the boundary, those last used before it are what went. Once for each boundary a run: it may have moved while this app was closed.
  private readonly filesGoneTo = new Map<string, MessagePosition>()
  private filesTidied = false
  private forgetClearedFiles(rooms: Iterable<ReadDialog>): void {
    if (!this.filesTidied) { this.filesTidied = true; void this.files.forgetOld().catch(() => {}) }
    const gone: ForgottenRoom[] = []
    for (const { cutoff, summary } of rooms) {
      const done = this.filesGoneTo.get(summary.id)
      if (!cutoff || summary.discussion || summary.kind === 'secret' || (done && comparePosition(done, cutoff) >= 0)) continue
      this.filesGoneTo.set(summary.id, cutoff)
      gone.push({ chatId: summary.id, before: summary.top && !withinCutoff(summary.top, cutoff) ? positionMilliseconds(cutoff) : null })
    }
    if (!gone.length) return
    this.mediaFiles.forgetRooms(gone)
    void this.files.forgetRooms(gone).catch(() => {})
  }
  private rebuild(): void {
    if (!this.chatsCurrent || !this.pinsCurrent) return
    // F-ST-002: a document this build cannot read is left out, and only that one. Telegram keeps the list when an
    // entry cannot be read and replaces just that entry; here one malformed room used to empty the list and stop the
    // sending, read marks and notifications of every other chat with it. Each check a document fails is still made
    // in full — the room is simply not listed — and the count of rooms left out is recorded, without naming any.
    let skipped = 0
    const pins = new Map<string, { pinned: boolean; rank: number; version: string }>()
    for (const doc of this.pinRows.values()) {
      try {
        const id = childId(doc.name, `${documents}/users/${this.profile.uid}/dialogStates`)
        const rank = numberField(doc.fields, 'rank')
        if (rank < 0 || rank > 1e12) throw new ReadFailure('data')
        pins.set(id, { pinned: boolField(doc.fields, 'isPinned'), rank, version: documentVersion(doc) })
      } catch { skipped++ }
    }
    this.discussionHistory.setSource(this.locked ? null : this.reader, this.chatRows)
    this.hiddenChats.dropUndone()
    const revoked = new Map<string, MessagePosition>()
    const index = new Map<string, ReadDialog>(), unlisted = new Set<string>(), unwritten = new Map<string, { listed: boolean; held: boolean }>()
    const read = readDialogs(this.chatRows.values(), this.profile.uid, (chatId, line) => this.hiddenChats.roomLine(chatId, line))
    skipped += read.skipped
    const now = serverNow()
    let nextExpiry = Infinity
    for (const { doc, value } of read.dialogs) {
      // B163 ④: the row's message expired — the next one this device holds, or no line (chat-list-tops.ts expiredTop).
      // B181 ③: with no open history to give it, the room is asked for its newest message left (ExpiredRowLines).
      const expiring = value.summary.topMessageId
      if (!this.chatListTops.apply(value.summary)) {
        if (!expiredTop(value.summary, value.topExpiresAt, now, this.openRowSource(value.summary.id))) {
          if (value.topExpiresAt !== undefined) nextExpiry = Math.min(nextExpiry, value.topExpiresAt)
        } else if (!value.summary.topMessageId && expiring) {
          const next = this.expiredRowLines.apply(value.summary, expiring)
          if (next !== null) nextExpiry = Math.min(nextExpiry, next)
        }
      }
      // #1182: had back, and its document has no line of what is there again (it cannot have, when it came back to this account alone): the room is asked for
      // its newest message, once for each time. Until that is here the row is as it was.
      if (value.restored && value.summary.kind === 'direct' && !value.summary.service && !value.summary.topMessageId && !value.summary.preview) {
        const next = this.expiredRowLines.apply(value.summary, `restored ${value.restored}`)
        if (next !== null) nextExpiry = Math.min(nextExpiry, next)
        if (value.summary.topMessageId) { delete value.unwritten; delete value.neverWritten }
      }
      // B327b: a line deleted for me is never shown; the row takes the newest message left.
      this.hiddenRowLines.apply(value.summary, this.openRowLines(value.summary.id))
      const known = this.index.get(value.summary.id), back = value.restored ? this.backRooms.get(value.summary.id) : undefined
      if (value.restored && back?.which !== value.restored) this.backRooms.set(value.summary.id, { which: value.restored, until: known && known.restored !== value.restored ? Date.now() + filesSettleMs : 0 })
      const until = value.restored ? this.backRooms.get(value.summary.id)!.until : 0
      if (until > Date.now()) value.settlesUntil = until
      value.held = this.held.room(value.summary.id); takeOwnWords(value)
      const heldLine = takeHeldLine(value, messageId => this.heldGone(value.summary.id, messageId))
      if (heldLine?.ends) nextExpiry = Math.min(nextExpiry, heldLine.ends)
      this.discussionHistory.apply(doc, value)
      // The server's boundary, before this device's own deletion moment replaces it.
      if (value.cutoff) revoked.set(value.summary.id, value.cutoff)
      const cleared = value.cutoff !== null && this.hiddenChats.keepsCleared(value.summary.id, value.cutoff)
      if (emptyRevokedDirect(value.summary, value.cutoff, `memo_${this.profile.uid}`) && !cleared) unlisted.add(value.summary.id)
      // #1182 §6-1: cleared for everyone by this account, it stays in the list with nothing in it — the server leaves it no line, as a room never written in.
      if (cleared) delete value.unwritten
      // B154 §2-3: Telegram's 777000 leaves the list with its last message and comes back with the next one.
      if (value.noticeless) unlisted.add(value.summary.id)
      // #477: a group that shows its past has no line of a coming-in, even when the server's document of it never got here.
      if (value.summary.newMemberHistory !== 'joined') this.hiddenChats.showsPast(value.summary.id)
      withLocalDeletion(value, this.hiddenChats.cutoff(value.summary.id))
      markClearedTop(value)
      this.topicDeletions.apply(value.summary)
      this.applyNames(value)
      this.chatFlags.apply(value.summary)
      // #172: only while it is still archived here (a local unarchive shows at once, before its echo).
      if (value.summary.archived && this.autoArchived.has(value.summary.id)) value.summary.autoArchived = true; else delete value.summary.autoArchived
      // B154 §2-4: the official notice chat is never archived (Telegram: DialogsActivity:9786, MessagesController:12393).
      // One an earlier build or another device archived is shown in the list, and set back once in this run.
      if (value.summary.service && value.summary.archived) { value.summary.archived = false; this.unarchiveNotices(value.summary.id) }
      const unseen = value.summary.unseenReaction
      if (unseen && this.seenReactions.get(value.summary.id) === `${unseen.messageId}:${unseen.reactionVersion}`) delete value.summary.unseenReaction
      value.summary.pinned = pins.get(value.summary.id)?.pinned ?? false
      value.summary.pinVersion = pins.get(value.summary.id)?.version ?? ''
      // B502: the window orders pinned chats and pinned inquiry rows on one clock (iOS pinnedAt), so it needs the rank.
      value.summary.pinRank = value.summary.pinned ? pins.get(value.summary.id)?.rank ?? 0 : 0
      if (value.unwritten) {
        // #906: a line there is only that of a message kept for this account alone.
        const held = heldLine !== null, listed = !unwrittenDirect(value, `memo_${this.profile.uid}`, this.unwrittenKeep(value.summary, held))
        unwritten.set(value.summary.id, { listed, held })
        if (!listed) unlisted.add(value.summary.id)
      }
      index.set(value.summary.id, value)
    }
    this.unwrittenRows = unwritten; this.revokedAt = revoked
    this.forgetClearedFiles(index.values())
    if (skipped) recordHistoryStep('dialog-skipped', String(skipped))
    this.chatListTops.prune(id => index.has(id)); this.expiredRowLines.prune(id => index.has(id))
    this.scheduleRowExpiry(nextExpiry)
    this.namesApplied = this.contacts.namesRevision
    // The other side of every 1:1 chat is followed by name, contact or not (B48).
    this.index = index
    this.followPeople()
    // #74 ②: someone joining or leaving the open group changes whom its header counts.
    if (this.selected && this.presence) this.showChatPresence(this.selected.dialog.summary.id)
    // A discussion row shows its channel's picture, so the channel documents follow the list.
    this.discussionAvatars.setVisible([...index.values()].flatMap(value =>
      value.summary.discussion && value.summary.channelId ? [value.summary.channelId] : []))
    this.list = [...index.values()].map(value => value.summary).filter(summary => !this.hiddenChats.hides(summary) && !unlisted.has(summary.id)).sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1
      if (a.pinned) {
        const rank = (pins.get(b.id)?.rank ?? 0) - (pins.get(a.id)?.rank ?? 0)
        if (rank) return rank
      }
      if (a.top && b.top) return comparePosition(b.top, a.top)
      if (a.top || b.top) return a.top ? -1 : 1
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
    })
    // The open room stays open when it leaves the list (the other side deleted it for everyone): tdesktop keeps the
    // chat on screen, empty. A room that is listed again, or gone, needs no entry.
    const openId = this.selected?.dialog.summary.id
    if (openId && index.has(openId) && !this.list.some(dialog => dialog.id === openId)) this.unlistedOpen = openId
    if (this.unlistedOpen && (!index.has(this.unlistedOpen) || this.list.some(dialog => dialog.id === this.unlistedOpen))) this.unlistedOpen = null
    // A chat this account is no longer in, or one deleted, keeps nothing.
    this.keptHistories.prune(id => index.has(id)); this.ahead.prune(id => index.has(id))
    this.status = 'ready'; this.message = ''; this.firstList.listed()
    if (this.accountAutoDeleteSeconds === null || this.autoDeleteUnsure) void this.refreshAutoDeleteDefault()
    this.reminders()
    this.delivery.resume()
    this.reads.resume()
    void this.contentReads.load().catch(() => {})
    this.actions.resume(); this.dropHiddenHeld()
    this.inquiryRows.resume()
    this.folders.resume()
    this.joinApprovals.resume()
    this.channelNewPosts.observe(index)
    this.dialogPreferences.resume()
    this.cloudDrafts.resume(); this.dialogPreferenceSends.again()
    this.held.resume()
    this.hiddenChats.load()
    this.hiddenMessages.load()
    this.leftNames.load()
    this.chatFlags.load()
    this.contactFlags.load()
    const selected = this.selected
    const roomMedia = this.roomMedia
    if (roomMedia) {
      const fresh = index.get(roomMedia.dialog.summary.id)
      if (!fresh || fresh.summary.kind !== roomMedia.dialog.summary.kind || fresh.summary.historyAccess !== roomMedia.dialog.summary.historyAccess || JSON.stringify(fresh.cutoff) !== JSON.stringify(roomMedia.dialog.cutoff)) this.dropRoomMedia()
      else roomMedia.updateNames(fresh.participantNames)
    }
    const search = this.search
    if (search) {
      const fresh = index.get(search.dialog.summary.id)
      if (!fresh || fresh.summary.kind !== search.dialog.summary.kind || fresh.summary.historyAccess !== search.dialog.summary.historyAccess || JSON.stringify(fresh.cutoff) !== JSON.stringify(search.dialog.cutoff)) this.cancelSearch()
      else search.updateNames(fresh.participantNames)
    }
    if (selected) {
      const fresh = index.get(selected.dialog.summary.id)
      if (!fresh) this.clearHistory('error', new ReadFailure('permission').message)
      else if (fresh.summary.kind !== selected.dialog.summary.kind || fresh.summary.historyAccess !== selected.dialog.summary.historyAccess || JSON.stringify(fresh.cutoff) !== JSON.stringify(selected.dialog.cutoff)) { this.dropClearedPhotos(selected, fresh.cutoff); this.openHistory(fresh) }
      else { selected.updateNames(fresh.participantNames); this.draftReply.updateDialog(fresh); this.pins.updateDialog(fresh) }
    }
    this.pruneForwardPreparation()
    this.participantAdd.prune()
    this.groupName.prune()
    this.groupAnnouncement.prune()
    this.memberRightsEditor.prune()
    this.groupPhoto.prune(); this.groupPhotoEditor.prune(); this.groupPhotoUpload.prune(); this.dialogAvatars.prune()
    this.dialogPins.prune(); this.dialogPins.observe(this.pinRows)
    this.manualUnread.prune()
    this.clearOpenUnreadMark()
    this.channelPosts.observe(this.chatRows.values(), index, this.reader, this.credentials.signal)
    this.chatTops.observe(chatTopsOf(this.chatRows.values(), index))
    if (this.reactionNotices) { this.watchReactionSettings(); this.reactionNotices.observe(index) }
    this.repairNotifyOnce()
    this.followListTyping()
    this.notifications.resume('list')
    this.events.changed()
    this.settleListed()
    this.readAhead()
  }
  // B109: a chat this account has just made opens once the list holds it, as tdesktop applies the creation's updates —
  // the chat is in the session data — before showPeerHistory. Bounded: false when it did not come in time.
  private readonly listedWaiters = new Map<string, Set<(listed: boolean) => void>>()
  whenListed(chatId: string, timeout = 20000): Promise<boolean> {
    if (this.list.some(dialog => dialog.id === chatId)) return Promise.resolve(true)
    if (this.closed) return Promise.resolve(false)
    return new Promise(resolve => {
      const waiters = this.listedWaiters.get(chatId) ?? new Set<(listed: boolean) => void>()
      this.listedWaiters.set(chatId, waiters)
      const done = (listed: boolean): void => {
        clearTimeout(timer); waiters.delete(done)
        if (!waiters.size) this.listedWaiters.delete(chatId)
        resolve(listed)
      }
      const timer = setTimeout(() => done(false), timeout)
      waiters.add(done)
    })
  }
  private settleListed(listed?: false): void {
    for (const [chatId, waiters] of [...this.listedWaiters]) {
      if (listed === false || this.list.some(dialog => dialog.id === chatId)) for (const done of [...waiters]) done(listed ?? true)
    }
  }
  private readonly isOpenChat = (chatId: string): boolean => this.selected?.dialog.summary.id === chatId
  private openHistory(dialog: ReadDialog): HistoryReader {
    // #745: the same chat opened again after its list failed: what was picked for it is still in its send box.
    this.clearHistory('loading', '', this.delivery.hasLeaveAttachment(dialog.summary.id))
    this.delivery.settleMoves(dialog.summary.id)
    this.showChatPresence(dialog.summary.id)
    if (!this.reader) throw new ReadFailure('network')
    this.pins.bind(dialog, this.reader)
    if (dialog.summary.kind !== 'secret') this.deferred.bind(dialog.summary.id, this.reader)
    this.typing.clear(); this.followTyping(dialog.summary)
    const chatId = dialog.summary.id
    const coming = this.ahead.opened(chatId)
    const history = new HistoryReader(dialog, this.reader, snapshot => {
      if (this.selected === history && !this.closed) {
        this.media.prune(); this.pruneForwardPreparation()
        // The history reaches the window before the sent items it replaces leave it.
        this.events.history(dialog.summary.id, snapshot)
        this.openingRooms.changed(dialog.summary.id)
        this.delivery.shown(dialog.summary.id, new Set(snapshot.messages.map(message => message.id)))
        if (this.pins.waits(chatId)) this.events.changed()
      }
    }, () => ++this.revision, messageId => this.hiddenMessages.has(dialog.summary.id, messageId), () => !this.closed && !this.locked && this.selected === history,
      () => this.localReplies.get(dialog.summary.id) ?? [], query => this.locked ? null : this.keptHistories.take(chatId, query),
      (gone, inUse) => this.deletedPhotos.schedule(chatId, gone, inUse))
    this.selected = history
    this.syncPresence()
    if (!this.locked) this.draftReply.bind(dialog, this.reader)
    if (coming) history.showLine()
    if (coming) void Promise.race([coming, new Promise<void>(done => { setTimeout(done, 1500).unref?.() })]).then(() => { if (this.selected === history && !this.closed) history.start() })
    else history.start()
    this.notifications.resume('history'); this.unreadMarkOpening = chatId; this.clearOpenUnreadMark()
    // #479: a room with unread starts its first unread's search, and the read around it, with its first page — tdesktop's
    // first request goes around the read position (firstLoadMessages, history_widget.cpp:5303-5325). Not when the page it
    // opens on (kept) already reaches the read position: the window opens there with no jump.
    if ((dialog.summary.unreadCount ?? 0) > 0) {
      const cursor = dialog.summary.readPositions[this.profile.uid] ?? noReadPosition
      const ahead = this.ahead.entry(chatId, cursor)
      if (!history.snapshot.messages.some(message => readCovers(cursor, readCursor(message.position)))) { if (ahead) history.adoptUnread(ahead); else history.prepareUnread(cursor, this.profile.uid) }
    }
    if (this.unwrittenRows.has(chatId)) queueMicrotask(() => this.relistUnwritten())
    return history
  }
  // B104: the open chat loses «안 읽음 표시» as Telegram's does on showHistory (history_widget.cpp:3613-3617) — the mark it
  // had when it was opened, and only that one. A mark another device sets while the chat is open is not cleared: Telegram
  // closes the chat and keeps the mark (unreadCountUpdated → closeCurrent, :4747-4753), which the window does
  // (window/chat-marked.ts). Until the list knows the chat, or while another mark change is on its way, the opening's
  // clear waits for the next list.
  private unreadMarkOpening: string | null = null
  private clearOpenUnreadMark(): void {
    const chatId = this.selected?.dialog.summary.id
    if (!chatId || this.unreadMarkOpening !== chatId || this.closed || this.locked) return
    const summary = this.index.get(chatId)?.summary
    if (!summary) return
    if (!clearsUnreadMark(summary, this.profile.uid)) { this.unreadMarkOpening = null; return }
    if (!this.manualUnread.canChange(summary.id)) return
    this.unreadMarkOpening = null
    try { void this.manualUnread.set({ id: randomUUID(), chatId: summary.id, markedUnread: false, version: summary.version, readToEnd: false }).catch(() => {}) }
    catch { /* a chat the list no longer agrees on is left as it is */ }
  }
  async history(chatId: string, before?: MessagePosition): Promise<HistorySnapshot> {
    if (this.closed || this.status !== 'ready' || !this.reader) return this.empty(this.status, this.message)
    const dialog = this.index.get(chatId)
    if (!dialog) { this.watchPendingDeferred(chatId); return this.empty('error', new ReadFailure('permission').message) }
    const history = this.selected?.dialog.summary.id === chatId ? this.selected : this.openHistory(dialog)
    const result = before ? await history.older(before) : history.snapshot
    // Superseded requests retain their old revision. The clear/new-owner event
    // already has a newer revision and must never be overwritten by this reply.
    return result
  }
  // Review 11:4x: a new 1:1 not made yet, open in the window (its history asked for), lists what it has queued — tdesktop's
  // scheduled toggle watches the open history's count (refreshScheduledToggle, history_widget.cpp:4047-4064). A chat still
  // open elsewhere keeps its list; the next chat opened takes it back (clearHistory).
  private pendingDeferred: string | null = null
  // 2-18 -13 review (M1 gap): the new 1:1 the window last asked about. Its watch is tried again when what it waits for comes
  // — the lock lifted, a new reader — since the window asks only once, when it opens the chat.
  private wantedPending: string | null = null
  private rebindPendingDeferred(): void { if (this.wantedPending && !this.pendingDeferred) this.watchPendingDeferred(this.wantedPending) }
  private watchPendingDeferred(chatId: string): void {
    if (this.closed || this.locked || !this.reader || this.selected || !this.delivery.isPendingDirect(chatId) || this.pendingDeferred === chatId) return
    this.pendingDeferred = chatId; this.deferred.bind(chatId, this.reader)
  }
  private deferredOpen(chatId: string): boolean { return this.selected?.dialog.summary.id === chatId || this.pendingDeferred === chatId }
  // B184: the page after the window's newest message, for the chat on screen (HistoryReader.newer).
  async newerHistory(chatId: string, after: MessagePosition): Promise<HistorySnapshot> {
    if (this.closed || this.status !== 'ready' || !this.reader) return this.empty(this.status, this.message)
    if (this.selected?.dialog.summary.id !== chatId) return this.history(chatId)
    return this.selected.newer(after)
  }
  latestHistory(chatId: string): HistorySnapshot {
    const dialog = this.index.get(chatId)
    if (this.closed || this.status !== 'ready' || !dialog || !this.reader) return this.empty(this.status === 'ready' ? 'error' : this.status, this.message || new ReadFailure('permission').message)
    if (this.selected?.dialog.summary.id !== chatId || this.selected.snapshot.status === 'error') return this.openHistory(dialog).snapshot
    // Self-review 4 S6: the person moved to the newest — the unread entry's wait goes, as tdesktop's new show clears the
    // delayed one (HistoryWidget::showHistory → clearDelayedShowAt, history_widget.cpp:3274-3280).
    this.entryWait.drop(this.selected)
    return this.selected.latest()
  }
  // B87: another account came to the window — what this one kept is not shown again later from memory.
  forgetKeptHistories(): void { this.keptHistories.clear(); this.pins.forget() }
  // B607 (reports/desktop/2026-11-12-1217-self-review.md #2): this account leaves the window. Its open chat closes as a
  // chat left in the ordinary way does — the window's own close comes after the switch and is refused for an account no
  // longer active — so no listen of it goes on unseen, and a notice's message waiting for the network (EntryWait) does
  // not move that chat to be found there on coming back. What it kept goes too (B87).
  leaveWindow(): void {
    this.entryWait.drop()
    if (this.selected) this.clearHistory()
    this.keptHistories.clear()
    // Self-review ≈12-31 F3: the window left this account — its options box went with it, whose close this account may
    // no longer hear (requireActive) — so the box's picture key goes now.
    this.forwardPreview.close()
    // SR14 #3 (review 11-27 10:0x): every other surface the window opened goes too, as each of the window's own closes —
    // refused now, for an account no longer active (index.ts close-*) — would have closed it. tdesktop takes the whole
    // window layer on a switch (window_controller.cpp:177 `base::take(_sessionController)` @42f8a36d4) and keeps the
    // account's Session: what this account sends, its decided reads and its queues go on (they are not surfaces).
    this.media.clear(); this.peerPhotos.close(); this.closeStickerPack()
    // Rejoin review 12-23 W1: a channel post's video left open held the videos read ahead; it lets go, as the lock does.
    this.videosAhead.clear(); this.videosAhead.hold(false); this.roundLoops.clear(); this.channelFilms.clear()
    if (this.likers) this.closePostLikers(this.likers.requestId)
    if (this.participantSelection) this.closeParticipants(this.participantSelection.requestId)
    this.contacts.leaveWindow(); this.presence.setPeers('profile', [])
    this.channelInquiries.leaveWindow()
    this.ownStories.leaveWindow(); this.peerStories.leaveWindow()
    this.peerStoryPhoto.leaveWindow(); this.peerStoryVideo.leaveWindow(); this.peerStoryPhotoAudio.leaveWindow()
    this.spaceNotes.leaveWindow(); this.noteEditComparison.leaveWindow(); this.storyViewRecords.leaveWindow(); this.storyHiddenAudience.leaveWindow()
    this.channels.leaveWindow(); this.channelPublicPreview.leaveWindow(); this.personalChannels.leaveWindow(); this.postCards.leaveWindow(); this.channelHome.leaveWindow()
    this.channelDiscovery.leaveWindow(); this.contactDiscovery.leaveWindow()
    // #479: the notes list kept while the notes tab is away closes (leaveWindow pauses it), and the inquiry rooms kept go,
    // with the account leaving the window.
    this.channelInquiries.forgetKept()
  }
  // B184d: the window says where the room was left (null at its bottom); kept beside the chat's kept history.
  closeHistory(chatId: string, place: LeftPlace | null = null): void { this.leavePlace(chatId, place); if (this.selected?.dialog.summary.id === chatId) this.clearHistory(); this.delivery.forget(chatId); this.actions.forget(chatId); this.relistUnwritten() }
  private leavePlace(chatId: string, place: LeftPlace | null): void { if (!this.closed && !this.locked && this.index.has(chatId)) this.keptHistories.leave(chatId, place) }
  leftPlace(chatId: string): LeftPlace | null { return this.closed || this.locked ? null : this.keptHistories.place(chatId) }
  // B509: the window left a new chat; it goes if nothing was written in it (iOS removePendingChatIfEmpty, Telegram).
  async leavePendingDirect(chatId: string): Promise<boolean> {
    if (this.closed || this.locked || this.selected?.dialog.summary.id === chatId) return false
    // Review 11:4x: what it has in the server's queue keeps it (its upload made the room; the message comes at its time).
    // Review 16:2x: so does a queue not yet known — not watched, or not yet answered (an app opened again, the room left at once).
    if (this.pendingDeferred !== chatId || !this.deferred.heard(chatId) || this.deferred.snapshot(chatId)?.items.length) return false
    return this.delivery.discardEmptyDirect(chatId)
  }
  // B509: what keeps a room with no message a row — see hidden-chats.ts unwrittenDirect. `sending` takes any send of
  // this device, whatever the room's own time says: the server dated the room before the first media went up.
  // #1166: up to where each room was deleted for everyone.
  private revokedAt = new Map<string, MessagePosition>()
  private unwrittenRows = new Map<string, { listed: boolean; held: boolean }>()
  private unwrittenKeep({ id: chatId, pinned }: Pick<DialogSummary, 'id' | 'pinned'>, held: boolean): import('./hidden-chats').UnwrittenKeep {
    const sends = this.delivery.chatSendState(chatId, null)
    return { pinned, open: this.selected?.dialog.summary.id === chatId, sending: sends.sending || sends.failed, draft: this.delivery.chatDraft(chatId).trim() !== '', held }
  }
  // The list is built again when what keeps such a room changes: a chat opened or left, a send or a draft.
  private relistUnwritten(): void {
    if (this.closed) return
    for (const [chatId, { listed, held }] of this.unwrittenRows) {
      const summary = this.index.get(chatId)?.summary
      if (!summary) continue
      if (listed === !unwrittenDirect({ summary, unwritten: true }, `memo_${this.profile.uid}`, this.unwrittenKeep(summary, held))) continue
      this.rebuild(); this.events.changed(); return
    }
  }
  private backgroundSource(chatId: string): HistoryReader {
    const dialog = this.index.get(chatId)
    if (this.closed || this.locked || this.credentials.signal.aborted || this.status !== 'ready' || !dialog ||
      dialog.summary.kind === 'secret' || !dialog.summary.participantUids.includes(this.profile.uid) ||
      this.selected?.dialog.summary.id !== chatId || this.selected.snapshot.status !== 'ready') throw new Error(tr('일반 대화를 다시 선택해 주세요.'))
    return this.selected
  }
  backgroundPhotoLifetime(chatId: string): () => void {
    const source = this.backgroundSource(chatId)
    return () => { if (this.backgroundSource(chatId) !== source) throw new Error(tr('대화가 변경되었습니다.')) }
  }
  async backgroundPhoto(chatId: string, photoId: string): Promise<Uint8Array | null> {
    const validate = this.backgroundPhotoLifetime(chatId)
    const result = await this.delivery.backgroundState<Uint8Array | null>({ kind: 'chat-background-photo', chatId, photoId }, validate)
    try { validate(); return result }
    catch (error) { result?.fill(0); throw error }
  }
  // The user's decision 12-06 18:2x, the review's 18:4x (나): a chat whose background is a copy of the removed «Morse 패턴»
  // picture (platform/pattern-background.ts) goes back to the default — for a chat, the device's («기기 기본 배경 사용») — and the
  // copy leaves this account's table. Once as the account opens; a failure leaves it as it was.
  private async resetPatternBackgrounds(): Promise<void> {
    const validate = (): void => { if (this.closed || this.credentials.signal.aborted) throw new Error(tr('계정 연결과 대화 목록을 확인해 주세요.')) }
    const rows = await this.delivery.backgroundState<BackgroundStorageRecord[]>({ kind: 'background-storage-list' }, validate)
    for (const row of rows) {
      const bytes = await this.delivery.backgroundState<Uint8Array | null>({ kind: 'chat-background-photo', chatId: row.chatId, photoId: row.photoId }, validate)
      if (!bytes) continue
      let match = false
      try { match = isPatternBackground(bytes) } finally { bytes.fill(0) }
      if (!match) continue
      await this.backgroundStorage.write(() => this.delivery.backgroundState<ChatBackgroundRecord>({ kind: 'chat-background-save', chatId: row.chatId,
        edit: { operationId: randomUUID(), expectedVersion: row.version, value: null } }, validate))
    }
  }
  async chatBackground(chatId: string, edit?: ChatBackgroundEdit, photo?: Uint8Array): Promise<ChatBackgroundRecord> {
    const source = this.backgroundSource(chatId)
    const validate = (): void => { if (this.backgroundSource(chatId) !== source) throw new Error(tr('대화가 변경되었습니다.')) }
    const operation = async (): Promise<ChatBackgroundRecord> => {
      const result = await this.delivery.backgroundState<ChatBackgroundRecord>(edit ? { kind: 'chat-background-save', chatId, edit, photo } : { kind: 'chat-background', chatId }, validate)
      validate()
      return result
    }
    return edit ? this.backgroundStorage.write(operation) : operation()
  }
  searchMessages(chatId: string, id: string, query: string): Promise<SearchSnapshot> {
    const dialog = this.index.get(chatId)
    if (this.closed || this.status !== 'ready' || !this.reader || this.selected?.dialog.summary.id !== chatId || !dialog || !historyReadable(dialog) || dialog.summary.kind === 'secret') throw new Error(tr('일반 대화가 준비된 뒤 검색해 주세요.'))
    this.cancelSearch()
    // Decide-86b F3: in a forum group, the topic chosen now.
    const room = { ...dialog }, topic = dialog.summary.forum ? dialog.summary.forumSelected ?? null : null
    const search = new MessageSearch(id, room, query, this.reader, snapshot => this.events.search(chatId, snapshot), () => ++this.revision, null, messageId => this.hiddenMessages.has(chatId, messageId), chatSearchSpace(room, topic))
    this.search = search
    return search.more()
  }
  // The info panel's shared media (Telegram's Shared Media, iOS 미디어·파일·링크): the same bounded scan as a search,
  // keeping whole messages so the panel can draw and open them.
  // #77: «파일» and «링크» take the words of their search field; «미디어» has none.
  sharedMedia(chatId: string, id: string, filter: SharedMediaFilter, query = ''): Promise<SearchSnapshot> {
    const dialog = this.index.get(chatId)
    if (this.closed || this.status !== 'ready' || !this.reader || this.selected?.dialog.summary.id !== chatId || !dialog || !historyReadable(dialog) || dialog.summary.kind === 'secret') throw new Error(tr('일반 대화가 준비된 뒤 열어 주세요.'))
    this.cancelSearch()
    // #288: the room's last rows for this tab are drawn at once and the server is read behind them (tdesktop
    // data_shared_media.cpp:187-195 → :126), so the tab no longer opens empty. With search words (#77) nothing kept is
    // drawn: the kept rows are the tab's without words.
    const words = sharedMediaSearchable(filter) ? query : ''
    const kept = words ? { docs: [], place: null } : this.keptSharedMedia.take(dialog, filter)
    const search = new MessageSearch(id, { ...dialog }, words, this.reader, snapshot => this.events.search(chatId, snapshot), () => ++this.revision, filter, messageId => this.hiddenMessages.has(chatId, messageId), undefined, kept.docs, kept.place)
    this.search = search
    // #507: and how far the tab was read, so one with no rows also shows what it said last while only the newest are read.
    const read = search.open()
    return kept.docs.length || kept.place ? Promise.resolve(search.snapshot) : read
  }
  // #387: the photo viewer's way past the window, in the open room only. Opening it reads nothing: what this room's viewer read before
  // comes back where it still meets the window's list.
  openRoomMedia(chatId: string, id: string, ends: RoomMediaEnds): RoomMediaSnapshot {
    const dialog = this.index.get(chatId), at = ends.older ?? ends.newer
    if (this.closed || this.status !== 'ready' || !this.reader || this.selected?.dialog.summary.id !== chatId || !dialog || !historyReadable(dialog) || dialog.summary.kind === 'secret' || !at) throw new Error(tr('일반 대화가 준비된 뒤 열어 주세요.'))
    if (this.roomMedia?.dialog.summary.id !== chatId || !this.roomMedia.meets(ends)) {
      this.dropRoomMedia()
      this.roomMedia = new RoomMedia(id, { ...dialog }, at, this.reader, snapshot => this.events.roomMedia(chatId, snapshot), () => ++this.revision, messageId => this.hiddenMessages.has(chatId, messageId), ends)
    }
    return this.roomMedia.open()
  }
  moreRoomMedia(chatId: string, side: StripSide): Promise<RoomMediaSnapshot> {
    if (this.closed || this.status !== 'ready' || this.selected?.dialog.summary.id !== chatId || this.roomMedia?.dialog.summary.id !== chatId) throw new Error(tr('검색이 변경되었습니다. 다시 검색해 주세요.'))
    return this.roomMedia.more(side)
  }
  // «전달» in the viewer on one past the window: refused when it is gone or changed since it was read.
  async holdRoomMedia(chatId: string, messageId: string, version: string): Promise<void> {
    const media = this.roomMedia
    if (this.closed || this.locked || this.status !== 'ready' || this.selected?.dialog.summary.id !== chatId || media?.dialog.summary.id !== chatId || !await media.hold(messageId, version) ||
      !this.contextMessage(chatId, messageId, version)?.forward) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
  }
  closeRoomMedia(chatId: string): void { if (this.roomMedia?.dialog.summary.id === chatId) this.roomMedia.pause() }
  private dropRoomMedia(): void { this.roomMedia?.close(); this.roomMedia = null }
  private requireSearch(chatId: string, id: string): MessageSearch {
    if (this.closed || this.status !== 'ready' || this.selected?.dialog.summary.id !== chatId || this.search?.id !== id || this.search.dialog.summary.id !== chatId) throw new Error(tr('검색이 변경되었습니다. 다시 검색해 주세요.'))
    return this.search
  }
  moreSearch(chatId: string, id: string): Promise<SearchSnapshot> { return this.requireSearch(chatId, id).more() }
  closeSearch(chatId: string, id: string): void { if (this.search?.id === id && this.search.dialog.summary.id === chatId) this.cancelSearch() }
  cancelSearch(): void {
    const old = this.search; this.search = null
    const rows = old?.keptRows(), filter = old?.sharedFilter
    if (old && rows && filter && !this.locked && !this.closed) this.keptSharedMedia.keep(old.dialog, filter, rows, old.keptPlace())
    old?.close()
  }
  jumpSearch(chatId: string, id: string, messageId: string): Promise<HistorySnapshot> {
    const target = this.requireSearch(chatId, id).target(messageId)
    if (!target || !this.selected) throw new Error(tr('검색 결과가 변경되었거나 만료되었습니다. 다시 검색해 주세요.'))
    return this.selected.jump(target)
  }
  async jumpDate(chatId: string, at: number): Promise<HistorySnapshot> {
    const history = this.selected
    if (this.closed || this.connection !== 'ready' || this.status !== 'ready' || !this.index.has(chatId) || history?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    // P2 gaps-64 = gaps-50 C2 (apiwrap.cpp:3460-3470): a page still loading is waited for (5 s at most), not refused.
    await Promise.race([history.idle(), new Promise(resolve => setTimeout(resolve, 5000))])
    if (this.selected !== history) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const target = await history.dateTarget(at)
    if (this.selected !== history) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return target ? history.jump(target) : history.latest()
  }
  // F-MB-003: a room whose first page does not reach its read position opens around the first unread message after it,
  // as tdesktop's first load reads around loadAroundId. null: nothing unread to go to, the room stays where it is.
  async jumpUnread(chatId: string): Promise<HistorySnapshot | null | 'wait' | 'failed'> {
    const history = this.selected
    if (this.closed || this.connection !== 'ready' || this.status !== 'ready' || !this.index.has(chatId) || history?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    // B602: no read position → before the room's first message (noReadPosition), never «nothing to go to».
    const cursor = this.index.get(chatId)!.summary.readPositions[this.profile.uid] ?? noReadPosition
    const stillUnread = (): boolean => (this.index.get(chatId)?.summary.unreadCount ?? 0) > 0
    // A3 (0.241.51 Phase1: the «unread» bar 2.1 s after the first rows, not reproduced 11-05): when the first page did not
    // reach the first unread message the window waits for this round trip before it places the bar. Codes only: the way
    // it ended and how long it took, once per pair a run (history-check.log).
    const started = Date.now()
    const done = (how: string): void => recordHistoryStep('unread-jump', `${how} ${unreadJumpTime(Date.now() - started)}`)
    // A new entry takes the place of one waiting for the network.
    this.entryWait.drop()
    // SR16 G (review 11-24 09:0x): the person's move to the newest meanwhile — a send, which asks for it (latestHistory →
    // HistoryReader.latest counts a move) — the entry gives way before it moves the window, as tdesktop's send clears every
    // load request (fastShowAtEnd → clearAllLoadRequests, history_widget.cpp:1181 · :3911-3919 @42f8a36d4). A jump already
    // reading then ends with the window as it is (HistoryReader.jump's cut).
    const moves = history.moves, moved = (): boolean => history.moves !== moves
    // Review 11-24 18:0x: the entry's own jump counts a move too (HistoryReader.jump). One the person cuts ends with the
    // window as it is and throws nothing (cut), so a failure once a jump has started is that jump's own: the network's
    // wait (#5-D) or 'failed', as before SR16 G.
    let jumping = false
    try {
      // #479: the first unread is looked for while the room's first page is still on its way, not after it — tdesktop asks
      // around the read position in its first request (firstLoadMessages, history_widget.cpp:5303-5325). The jump waits
      // for the live page as before.
      // #479: what the room's opening prepared (openHistory → prepareUnread), when it was for this same read position.
      const prepared = history.preparedUnread(cursor)
      const early = prepared?.target ?? history.unreadTarget(cursor, this.profile.uid)
      early.catch(() => {})
      // #989: read as its messages came, with the room's page: the first unread is known and nothing newer moves it.
      if (!prepared?.ahead || history.snapshot.status !== 'ready') await liveOrLater(history)
      if (this.selected !== history) { done('left'); throw new Error(tr('대화를 다시 선택해 주세요.')) }
      const target = await early
      if (this.selected !== history) { done('left'); throw new Error(tr('대화를 다시 선택해 주세요.')) }
      // B606 #3 (review 19:3x ②, as an inquiry room's P2): no first unread in the pages after the read position — this
      // account's own messages fill them, which a send does not move the read position past (the server, talky
      // morse-message-authority.js:429) — while the server still counts the room unread: the room opens around its read
      // position and stands there, read down from it, as tdesktop's sublist opens at its inbox read till (RepliesList
      // loadAround(computeInboxReadTillFull()), data_replies_list.cpp:366-382 · :528-545) — not at its end.
      // Self-review 15 F2 · F3: by the read position's time (the message itself may be gone), and the page says so itself
      // (entry 'read') rather than the window matching ids.
      // Self-review 16 F5: also with no read position (B602, noReadPosition) — the room's start, as the network wait goes
      // there (EntryWait.armUnread); the end's bottom read read the unread above it, never shown.
      if (!target && stillUnread()) {
        const read = await history.dateTarget(cursor.at)
        if (this.selected !== history) { done('left'); throw new Error(tr('대화를 다시 선택해 주세요.')) }
        if (moved()) { done('moved'); return null }
        if (read) { jumping = true; const around = await history.jump(read, 'read'); done('read'); return around }
      }
      if (moved()) { done('moved'); return null }
      jumping = true
      const result = target ? await history.jump(target, undefined, prepared?.around) : null
      done(result ? 'found' : 'none')
      return result
    } catch (error) {
      // #5-D: no network for the read around — 'wait': the window waits, and the history reads it once when live again.
      if (this.selected === history && !jumping && moved()) { done('moved'); return null }
      if (this.selected === history && entryNetworkFailure(error)) { done('wait'); this.entryWait.armUnread(history, cursor, this.profile.uid, stillUnread); return 'wait' }
      // Review 23:4x (self-review 19 F1, B610 R3): any other failure is an answer — the window stands at its end, holds its
      // reading and says so (history-widget.tsx holdFailed); nothing reads it again. A room left meanwhile still throws.
      if (this.selected === history) { done('failed'); return 'failed' }
      throw error
    }
  }
  async jumpMessage(chatId: string, messageId: string): Promise<HistorySnapshot | 'missing' | 'failed'> {
    const history = this.selected
    if (this.closed || this.connection !== 'ready' || this.status !== 'ready' || !this.index.has(chatId) || history?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    // A new notice's message takes the place of one waiting for the network.
    this.entryWait.drop()
    // SR16 G widened (review 11-24 18:0x): a notice's message the room is still going to gives way to the person's move to
    // the newest — a send asks for it (latestHistory → HistoryReader.latest counts a move) — as jumpUnread does, before
    // the jump and before a wait is armed: the window as it is, nothing said. tdesktop's send clears the delayed show at a
    // message among every load request (fastShowAtEnd → clearAllLoadRequests → clearDelayedShowAtRequest,
    // history_widget.cpp:1181 · :3911-3919 @42f8a36d4). A jump already reading ends the same way (HistoryReader.jump's cut).
    const moves = history.moves, moved = (): boolean => history.moves !== moves
    await liveOrLater(history)
    if (this.selected !== history) throw new Error(tr('대화를 다시 선택해 주세요.'))
    let target: MessagePosition | null
    try { target = await history.messageTarget(messageId) } catch (error) {
      if (this.selected === history && moved()) return history.snapshot
      // B598 gap 2: no network for the message — the room shows what it has, and goes there once it is live again.
      if (this.selected === history && entryNetworkFailure(error)) throw this.entryWait.arm(history, messageId)
      // Review 00:1x (iOS cross-check D1, R15): not the network — refused, or the data — is «not found» as iOS B608 has it:
      // the window says so and enters as an ordinary unread entry. (A jump around a message found, failing, stays 'failed'.)
      if (this.selected === history) return 'missing'
      throw error
    }
    if (this.selected !== history) throw new Error(tr('대화를 다시 선택해 주세요.'))
    if (moved()) return history.snapshot
    // Review 23:1x (contract R15): not on the server — an answer, as jumpUnread's 'wait' is: the window says so and opens
    // the room as an ordinary unread entry (TA after MessageNotFound, B597 contract), or keeps an open room as it is.
    if (!target) return 'missing'
    let next: HistorySnapshot
    try { next = await history.jump(target) } catch (error) {
      if (this.selected === history && entryNetworkFailure(error)) throw this.entryWait.arm(history, messageId)
      // B597: read around, the message was gone after all (the window as it was).
      if (error instanceof JumpFailure && error.code === 'missing') return 'missing'
      if (this.selected === history) return 'failed'
      throw error
    }
    // The listen reconnecting midway cancels the read around (cancelPage): the jump comes back with the window as it was.
    // Not moved by the person meanwhile (one move: this jump), that is the network too.
    if (next.focusMessageId !== target.id && this.selected === history && history.moves === moves + 1) throw this.entryWait.arm(history, messageId)
    return next
  }
  // B598 gap 2 (나-4): the person moved in the room on screen (their own scrolling) — a notice's message waiting for the
  // network no longer takes the room there.
  dropEntryWait(chatId: string): void {
    if (this.selected?.dialog.summary.id === chatId) this.entryWait.drop(this.selected)
  }
  replyShown(chatId: string, messageId: string): void {
    if (!this.closed && !this.locked && this.selected?.dialog.summary.id === chatId) this.selected.replyShown(messageId)
  }
  jumpReply(chatId: string, messageId: string, version: string): Promise<HistorySnapshot> {
    if (this.closed || this.connection !== 'ready' || this.status !== 'ready' || !this.index.has(chatId) || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    // The renderer identifies the current reply row, not an arbitrary original
    // document or timestamp. Resolve the target from this history owner only.
    const target = this.selected.replyTarget(messageId, version)
    if (!target) throw new Error(tr('원본 메시지를 확인할 수 없습니다. 다른 대화를 열었다 돌아와 주세요.'))
    return this.selected.jump(target)
  }
  // P2 gaps-36 #1: every notification this account shows is taken away (a press on one while the app is locked).
  clearNotifications(): void { this.notifications.clearShown(); this.inquiryNotifications.clearShown(); this.channelNewPosts.clearShown() }
  messageActions(chatId: string) { return this.actions.snapshot(chatId) }
  contextLifetime(chatId: string, message: boolean): () => boolean {
    const generation = this.generation, history = this.selected
    return () => !this.closed && generation === this.generation && this.connection === 'ready' && this.status === 'ready' && this.index.has(chatId) &&
      (!message || Boolean(history && this.selected === history && history.dialog.summary.id === chatId))
  }
  contextDialog(chatId: string): DialogSummary | null {
    return !this.closed && this.connection === 'ready' && this.status === 'ready' ? this.index.get(chatId)?.summary ?? null : null
  }
  contextMessage(chatId: string, messageId: string, version: string) {
    const dialog = this.index.get(chatId)
    if (!this.contextDialog(chatId) || !dialog || dialog.summary.kind === 'secret' || this.selected?.dialog.summary.id !== chatId) return null
    const message = this.selected.actionMessage(messageId, version)
    // Review 12-19 08:2x ②: a photo the viewer read past the window is forwarded — and only that — as it was just read again (holdRoomMedia).
    const past = this.roomMedia?.dialog.summary.id === chatId ? this.roomMedia.forwardable(messageId, version) : null
    if (!message && past?.serverConfirmed && !past.encrypted) return { message: past,
      forward: !this.locked && !dialog.summary.service && canForwardMessage(past, this.roomContentProtected(dialog.summary)), reply: false, edit: false, delete: false, reaction: false }
    if (!message || message.encrypted || !message.serverConfirmed) return null
    // B113: a notice of the official notice chat is not forwarded (A13-5 §3-2).
    return { message, forward: !this.locked && !dialog.summary.service && canForwardMessage(message, this.roomContentProtected(dialog.summary)), reply: !this.locked && dialog.summary.composeAccess !== false && canReply(message), edit: canApplyAction({ kind: 'edit' }, message, dialog),
      delete: canApplyAction({ kind: 'delete' }, message, dialog), reaction: canApplyAction({ kind: 'reaction' }, message, dialog) }
  }
  // B282: every room this account may send to is a target, the message's own room too — tdesktop's recipient list skips
  // only rooms it cannot send to (ChooseRecipientBoxController::createRow, peer_list_controllers.cpp:1042-1054), and
  // Telegram Android opens its forward list without leaving the open chat out (ChatActivity.java:12315-12324).
  // sending: a way that sends (not a list) — it refuses a person this account blocked, as the window does.
  // backlog #192 (tdesktop addBlockUser, window_peer_menu.cpp:1924-1928 · :926-976): the row menu blocks — or unblocks — the one
  // other person of a 1:1 (a secret one too); never a group or Saved Messages.
  async blockChatPeer(chatId: string, blocked: boolean, wider = false): Promise<{ limited: boolean }> {
    const dialog = this.contextDialog(chatId)
    const peers = dialog ? [...new Set(dialog.participantUids)].filter(uid => uid !== this.profile.uid) : []
    if (!dialog || (dialog.kind !== 'direct' && dialog.kind !== 'secret') || peers.length !== 1) throw new Error(tr('차단할 사람을 찾지 못했습니다.'))
    // #1075: written at once under the chat's name; their public profile was read first, and a poor connection held the block back by that.
    // Their Morse ID is not needed: it is shown between friends only (#634).
    await this.accountTools.setBlocked({ uid: peers[0]!, userId: '', displayName: dialog.title }, blocked)
    return this.widenBlock(peers[0]!, blocked && wider)
  }
  async setBlockedUser(target: BlockTarget, blocked: boolean, wider = false): Promise<{ limited: boolean }> {
    await this.accountTools.setBlocked(target, blocked)
    return this.widenBlock(target.uid, blocked && wider)
  }
  // #1003: only once the block itself is written. An unblock, or a block of this account alone, takes back what still waits.
  private async widenBlock(uid: string, wider: boolean): Promise<{ limited: boolean }> {
    if (wider) return this.widerBlocks.add(uid)
    this.widerBlocks.forget(uid); return { limited: false }
  }
  // P2 gaps-11 #3 (history_view_context_menu.cpp:2405-2419 · canStopPoll, history_item.cpp:3407-3443): the one who made a poll ends
  // it — one's own, not a forwarded copy, still open, in the chat open here. The server takes only its author and a second close
  // changes nothing (closeMorseMessagePoll); the room's copy then shows it closed.
  async closePoll(chatId: string, messageId: string, version: string): Promise<void> {
    const found = this.contextMessage(chatId, messageId, version), poll = found?.message.poll
    if (this.locked || !found || !poll || poll.closed || found.message.senderId !== this.profile.uid || forwardedCopy(found.message)) throw new Error(tr('투표를 닫을 수 없습니다.'))
    await closeMessagePoll(this.credentials, this.profile.uid, chatId, messageId, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(30000)]))
  }
  // #1192 11: who chose what, asked of the server as the list opens, with the names the room has. One who left the room is «멤버», as in its messages.
  async pollVoters(chatId: string, messageId: string): Promise<import('../../shared/model').PollVoters> {
    const dialog = this.index.get(chatId)
    if (this.closed || this.locked || !dialog) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const read = await listPollVoters(this.credentials, this.profile.uid, chatId, messageId, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(20000)]))
    if (this.closed || this.locked) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return { ...read, voters: read.voters.map(voter => ({ ...voter, name: dialog.participantNames[voter.uid] || tr('멤버') })) }
  }
  private forwardDestination(chatId: string, sending = false): ForwardTarget | null {
    const dialog = this.contextDialog(chatId), row = this.chatRows.get(`${documents}/chats/${chatId}`)
    if (!dialog || dialog.composeAccess === false || !row || dialog.kind === 'secret' || !dialog.participantUids.includes(this.profile.uid)) return null
    // Saved Messages is the first place a message can be forwarded to. Telegram adds it to the
    // recipient list before the chats and then puts it at the top
    // (ChatsListBoxController::rebuildRows: appendRow(history(session().user())), then
    // peerListPartitionRows(isSelf)). It is a room with one participant, so the pair checks below,
    // which are about the other person, do not apply to it.
    if (chatId === `memo_${this.profile.uid}`) return { chatId, title: tr('저장한 메시지'), kind: dialog.kind, preview: dialog.preview }
    if (dialog.kind === 'direct') {
      const peers = [...new Set(dialog.participantUids)].filter(uid => uid !== this.profile.uid)
      if (dialog.participantUids.length !== 2 || peers.length !== 1 || boolField(mapField(mapField(row.fields, 'participantInfo'), peers[0]!), 'accountDeleted')) return null
      // Release security pass 12-01 P3: a send refuses a person this account blocked (forward-sheet.ts blockedChoice, contract Y1);
      // the lists still show the chat, as the box does — it refuses at the send.
      if (sending && blockedPeerOf(dialog, this.profile.uid, this.contacts.snapshot.blocked ?? null)) throw new Error(tr('차단한 사용자입니다. 차단을 해제한 뒤 메시지를 보낼 수 있어요.'))
    }
    return { chatId, title: dialog.title, kind: dialog.kind, preview: dialog.preview, ...(dialog.official ? { official: dialog.official } : {}), ...(dialog.kind === 'group' ? { memberCount: new Set(dialog.participantUids).size } : {}) }
  }
  forwardTargets(source: ForwardSource): ForwardTarget[] {
    if (!this.contextMessage(source.chatId, source.messageId, source.version)?.forward) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    return this.savedFirst(this.list.flatMap(dialog => { const target = this.forwardDestination(dialog.id); return target ? [target] : [] }))
  }
  // Review 11-24 19:2x (B585 (다), step 1): the chats a channel post's share card can go to — those a forward goes to, the
  // channel and post read again as they are now (its link still shared).
  channelForwardTargets(share: ChannelShareRequest): ForwardTarget[] {
    if (this.sharesPosts && share.post) this.postToShare(share.channelId, share.post.id); else this.channels.forwardPost(share)
    return this.savedFirst(this.list.flatMap(dialog => { const target = this.forwardDestination(dialog.id); return target ? [target] : [] }))
  }
  // The card is each chat's own text (iOS sendChannelPlaintext), read from the channel as it is when queued. Step 1b: a
  // chosen contact's 1:1 is the pair's room, listed or not, else a new one this card makes (as startContactChat finds it);
  // one whose 1:1 was chosen too already has the card (iOS sendChannelPlaintext reachedPeers).
  // Backlog #37 ①-가 (contract B585 §4 덧, review 11-27 11:2x): a subscribers-only post — offered only while
  // channel_forward_media is on — has no card to fall back on (its link opens for subscribers only), so a chat it cannot go
  // to as copies is not sent to; the box is told which (unsent; they stay chosen in it, #993 ⑦) and none at all is «지금 전달할 수 없어요».
  async forwardChannelPostLink(request: ChannelPostForwardRequest): Promise<import('../../shared/channel-share').ChannelPostForwarded> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    // Review 11-24 20:2x 2: until the queue has it, the box's «취소» (or the box gone) cancels it — nothing sent, no new 1:1
    // made — as the message forward cancels a forward still being prepared (cancelForward). Once queued it goes on, as
    // tdesktop's share box leaves the forward it sent running when it closes (DefaultForwardCallback,
    // boxes/share_box.cpp:1818-2065 @42f8a36d4).
    // 1-07 release review ③: a cancel that came before this (the box gone while it waited for the blocked list or the saved
    // messages' room) is kept for its operation, so the cards do not go after it.
    if (this.cancelledChannelForwards?.delete(request.id)) throw new Error(tr('전송을 취소했습니다.'))
    const wait = { id: request.id, abort: new AbortController() }
    this.channelForwardWait = wait
    const made: { chatId: string; messageId: string }[] = []
    try {
      if (await this.channelPostShareOn()) return await this.shareChannelPost(request, AbortSignal.any([this.credentials.signal, wait.abort.signal]), () => { this.channelForwardWait = null }, made)
      const chats = new Set(request.targets.map(target => target.chatId)), found: { chatId: string; messageId: string; uid: string }[] = []
      const toMake: { peer: { uid: string; displayName: string }; messageId: string }[] = []
      for (const contact of request.contacts) {
        const peer = this.contacts.contactPeer(contact.uid), chatId = await this.delivery.findDirect(peer.uid, this.isOpenChat)
        if (!chatId) { toMake.push({ peer, messageId: contact.messageId }); continue }
        if (chats.has(chatId)) continue
        chats.add(chatId); found.push({ chatId, messageId: contact.messageId, uid: peer.uid })
      }
      // Step 2 (B585 (다), contract §3 · §7): the chats with a room ask the server to share the post's media there (up to
      // 130 s); those it shared with get the copies, the rest the card. A 1:1 not made yet has no room: the card. A post
      // that cannot go as copies (review 20:2x 1) asks nothing.
      const { doc, text: caption, visibility } = this.channels.forwardPost(request.share)
      const members = visibility === 'subscribers', words = channelPostWords(doc, caption), copiesOnly = members && !words
      if (members && !await this.channelForwardMediaOn()) throw new Error(tr('지금 전달할 수 없어요'))
      const rooms = [...request.targets, ...found].map(target => target.chatId).filter(chatId => !this.delivery.pendingDirect(chatId))
      const shared = channelPostCopyable(doc, request.share.channelId, caption)
        ? await this.channelShare().shared(request.share.channelId, request.share.post.id, rooms, AbortSignal.any([this.credentials.signal, wait.abort.signal]))
        : new Map<string, import('./forward-media-share').ChannelShared>()
      if (wait.abort.signal.aborted || this.closed || this.locked) throw new Error(tr('전송을 취소했습니다.'))
      // A contact's 1:1 that is not made yet is made now, as a profile's «메시지 보내기» makes it (one whose 1:1 was chosen
      // too already has the card — iOS reachedPeers).
      // A subscribers-only post with media cannot go into a 1:1 not made yet (no room to share into): it is not made for it.
      for (const { peer, messageId } of copiesOnly ? [] : toMake) {
        const chatId = await this.delivery.openDirect(peer, true)
        if (chats.has(chatId)) continue
        chats.add(chatId); made.push({ chatId, messageId })
      }
      const copies: Record<string, import('./forward-media-share').ChannelCopy[]> = {}
      for (const [chatId, objects] of shared) { const own = channelPostCopies(doc, request.share.channelId, objects, caption); if (own) copies[chatId] = own }
      const channelCopies = Object.keys(copies).length ? { source: { channelId: request.share.channelId, postId: request.share.post.id }, copies } : undefined
      // Backlog #37 ③: a post of words alone goes to every chat as its words (no server call above — it has nothing to share).
      const channelText = words ? { source: { channelId: request.share.channelId, postId: request.share.post.id }, text: words } : undefined
      const all = [...request.targets, ...found.map(({ chatId, messageId }) => ({ chatId, messageId })), ...made], targets = copiesOnly ? all.filter(target => copies[target.chatId]) : all
      const missed = (chatId: string): boolean => copiesOnly && !copies[chatId]
      const unsent = { chats: request.targets.map(target => target.chatId).filter(missed), contacts: [...found.filter(target => missed(target.chatId)).map(target => target.uid), ...copiesOnly ? toMake.map(({ peer }) => peer.uid) : []] }
      if (!targets.length) throw new Error(tr('지금 전달할 수 없어요'))
      // The queue has it from here: nothing left to cancel.
      this.channelForwardWait = null
      await this.delivery.enqueueShareText({ id: request.id, targets, ...forwardComment(request.comment) }, () => {
        const text = members ? this.channels.forwardText(request.share) : this.channels.shareText(request.share)
        if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.'))
        return text
      }, channelCopies, channelText, copiesOnly ? true : undefined)
      return { sent: targets.length, unsent }
    } catch (error) {
      // 1-07 release review ③: a 1:1 made for these cards and refused with them goes again, empty (as the window leaving a new
      // chat it opened discards it, discardEmptyDirect — nothing was written in it).
      for (const { chatId } of made) void this.delivery.discardEmptyDirect(chatId).catch(() => {})
      throw error
    } finally { if (this.channelForwardWait === wait) this.channelForwardWait = null }
  }
  // #993 (accounts/channel-post-share.ts): the post itself where everyone may see it, else its card; any channel this account is in. `queued` once
  // there is nothing left to cancel.
  private async shareChannelPost(request: ChannelPostForwardRequest, signal: AbortSignal, queued: () => void, made: { chatId: string; messageId: string }[]): Promise<import('../../shared/channel-share').ChannelPostForwarded> {
    const { channelId, post: { id: postId } } = request.share, post = this.postToShare(channelId, postId)
    const reachable = (): void => { if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.')) }
    reachable()
    const all = [...request.targets], chats = new Set(all.map(target => target.chatId)), contactOf = new Map<string, string>()
    for (const contact of request.contacts) {
      const peer = this.contacts.contactPeer(contact.uid), found = await this.delivery.findDirect(peer.uid, this.isOpenChat), chatId = found ?? await this.delivery.openDirect(peer, true)
      if (chats.has(chatId)) continue
      chats.add(chatId); contactOf.set(chatId, peer.uid); all.push({ chatId, messageId: contact.messageId })
      if (!found) made.push({ chatId, messageId: contact.messageId })
    }
    const answers = openWords(post) !== null ? new Map<string, import('./forward-media-share').ChannelPostAnswer>()
      : await this.channelShare().answers(channelId, postId, await this.delivery.madeRooms([...chats], signal), signal)
    if (signal.aborted || this.closed || this.locked) throw new Error(tr('전송을 취소했습니다.'))
    const { sends, link, unsent } = planPostShare(post, [...chats], answers), targets = all.filter(target => !unsent.includes(target.chatId))
    if (!targets.length) throw new Error(tr('지금 전달할 수 없어요'))
    queued()
    await this.delivery.enqueueShareText({ id: request.id, targets, ...forwardComment(request.comment) }, () => { reachable(); return channelShareText(post.channelName, channelId, postId) }, undefined, undefined, undefined, { source: { channelId, postId }, sends, link })
    for (const { chatId } of made) if (unsent.includes(chatId)) void this.delivery.discardEmptyDirect(chatId).catch(() => {})
    return { sent: targets.length, unsent: { chats: unsent.filter(chatId => !contactOf.has(chatId)), contacts: unsent.flatMap(chatId => contactOf.get(chatId) ?? []) } }
  }
  // The post as it is now — in the channel on screen, or in the feed — or as its box found it, when neither shows it any more.
  private sharedPost: FirestoreDocument | null = null
  private postToShare(channelId: string, postId: string): PostToShare {
    const held = this.sharedPost?.name === `${documents}/channels/${channelId}/posts/${postId}` ? this.sharedPost : null
    const doc = this.channels.posts.listed(channelId, postId) ?? this.channelHome.feedPost(channelId, postId) ?? held
    if (!doc) throw new Error(tr('현재 게시물을 찾을 수 없습니다.'))
    this.sharedPost = doc
    return postToShare(this.profile.uid, this.channels.sharedChannel(channelId), doc)
  }
  private channelForwardWait: { id: string; abort: AbortController } | null = null
  private channelForwardMediaRead: (() => Promise<boolean>) | null = null
  // Backlog #37 ①-가: whether a subscribers-only post may be forwarded (the post menu asks; the forward asks again). The
  // server shares a channel post only while both (A) forward_media_share and (다) channel_forward_media are on (contract §4
  // «둘 다»), as Android's AccountForwardMediaShare.channelOn asks (b9d78007) — with either off the button would not send.
  async channelForwardMediaOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    this.channelForwardMediaRead ??= channelForwardMediaSwitch(this.credentials, this.profile.uid)
    const [share, channel] = await Promise.all([this.shareSwitch().catch(() => false), this.channelForwardMediaRead().catch(() => false)])
    return share && channel
  }
  private channelPostShareRead: (() => Promise<boolean>) | null = null
  // As the window last heard it: its share buttons are there only while it is on.
  private sharesPosts = false
  // #993: on only with forward_media_share and channel_forward_media, as on the server (contracts/993 ㉤); a read that fails is off — a post then
  // goes as before, and the server takes it as «구독자만» in a private channel.
  async channelPostShareOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    this.channelPostShareRead ??= channelPostShareSwitch(this.credentials, this.profile.uid)
    const [forwards, shares] = await Promise.all([this.channelForwardMediaOn(), this.channelPostShareRead().catch(() => false)])
    return this.sharesPosts = forwards && shares
  }
  private groupAddPrivacyRead: (() => Promise<boolean>) | null = null
  // #171: whether the server judges privacy.groupAdds — the «그룹 초대» settings row shows only then.
  async groupAddPrivacyOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    this.groupAddPrivacyRead ??= groupAddPrivacySwitch(this.credentials, this.profile.uid)
    return this.groupAddPrivacyRead().catch(() => false)
  }
  // Decide-76 C5: past the live 100, the open list hears of no change; what this account wrote or deleted there is read once.
  private lookAtComment(channelId: string, postId: string, id: string): void {
    if (this.closed || this.locked) return
    for (const list of [this.channels.posts.comments, this.channelPublicPreview.comments]) void list.look(channelId, postId, id).catch(() => {})
  }
  // #477: the group's line is on its row before the window hears that it may open it.
  async joinGroupInvite(token: string): Promise<GroupInviteJoin> {
    const joined = await this.accountTools.joinGroupInvite(token)
    if (!this.closed && joined.historyFrom !== undefined && this.hiddenChats.joinedFrom(joined.chatId, joined.historyFrom) && this.chatsCurrent && this.pinsCurrent) this.rebuild()
    return joined
  }
  private groupInviteLinksRead: (() => Promise<boolean>) | null = null
  // #903: whether a group's owner is shown its invite links (group_invite_links).
  async groupInviteLinksOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    this.groupInviteLinksRead ??= groupInviteLinksSwitch(this.credentials, this.profile.uid)
    return this.groupInviteLinksRead().catch(() => false)
  }
  private newMemberHistoryRead: (() => Promise<boolean>) | null = null
  // #477: whether a group's owner is shown what its new members see of the past (group_new_member_history).
  async newMemberHistoryOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    this.newMemberHistoryRead ??= newMemberHistorySwitch(this.credentials, this.profile.uid)
    return this.newMemberHistoryRead().catch(() => false)
  }
  // #171 (contracts/group-add-privacy.md §4): the people a create or an add left out by their own rule get the group's invite
  // link, one 1:1 message each — tdesktop ChatInviteForbidden's «초대 링크 보내기» (add_participants_box.cpp:692-735): the
  // owner's link that neither ends nor runs out, else a new one (:700-707); their 1:1 made where there is none, as a
  // member's «메시지 보내기» (startMemberChat); the queue sends the link (enqueueShareText — once for the operation id).
  async sendGroupInviteLinks(request: GroupInviteSendRequest): Promise<{ sent: number }> {
    if (this.closed || this.locked || this.connection !== 'ready' || this.status !== 'ready') throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    const group = this.index.get(request.chatId)?.summary
    if (!group || group.kind !== 'group') throw new Error(tr('그룹을 아직 불러오지 못했어요. 잠시 뒤 다시 시도해 주세요.'))
    if (!groupInviteLinkAllowed(group, this.profile.uid)) throw new Error(tr('초대 링크는 방장만 보낼 수 있어요.'))
    // Bundle 0315 security pass P2: only people the server's answer left out by their rule, for this group (never the blocked).
    if (!this.groups.linkOffers.allows(request.chatId, request.people.map(person => person.uid), Date.now())) throw new Error(tr('초대 링크를 보낼 사람을 다시 확인해 주세요.'))
    if (request.people.some(person => person.uid === this.profile.uid || group.participantUids.includes(person.uid))) throw new Error(tr('초대 링크를 보낼 사람을 다시 확인해 주세요.'))
    const link = reusableGroupInvite(await this.accountTools.listGroupInvites(request.chatId), Date.now())
      ?? await this.accountTools.createGroupInvite({ chatId: request.chatId, expiresInSeconds: 0, usageLimit: 0, title: '' })
    const made: { chatId: string; messageId: string }[] = [], targets: { chatId: string; messageId: string }[] = []
    try {
      for (const person of request.people) {
        const found = await this.delivery.findDirect(person.uid, this.isOpenChat)
        if (found) { targets.push({ chatId: found, messageId: person.messageId }); continue }
        const chatId = await this.delivery.openDirect({ uid: person.uid, displayName: this.contacts.personName(person.uid) || tr('대화 상대') }, true)
        made.push({ chatId, messageId: person.messageId }); targets.push({ chatId, messageId: person.messageId })
      }
      await this.delivery.enqueueShareText({ id: request.id, targets }, () => link.url)
      this.groups.linkOffers.spend(request.chatId, request.people.map(person => person.uid))
      return { sent: targets.length }
    } catch (error) {
      // As a channel post's cards (1-07 release review ③): a 1:1 made for a send that did not go is taken away, empty.
      for (const { chatId } of made) void this.delivery.discardEmptyDirect(chatId).catch(() => {})
      throw error
    }
  }
  // Review 12-03 15:3x ★2: a switch's last «on», kept in this account's store (delivery switch_memory).
  private switchMemory(name: string): import('./photo-addresses').SwitchMemory {
    return { read: () => this.delivery.switchRemembered(name), write: on => { if (!this.closed) void this.delivery.rememberSwitch(name, on).catch(() => {}) } }
  }
  // #170 B: whether the server keeps the picture rule — the «프로필 사진» row shows only then.
  async profilePhotoPrivacyOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    return (await this.photoPrivacyRead().catch(() => null)) === true
  }
  // #173 preview lock (contracts/message-privacy.md · 덧 12:0x · 덧 14:4x): a 1:1 not made yet with someone not surely a
  // mutual contact (the server judges whether they keep this account, not whether this account keeps them) asks once whether it may start (canStartDirect), the answer kept 30 minutes; a failure or an older server
  // («unknown») locks nothing and the send-time refusal stays the back way.
  private readonly directStarts = new DirectStartMemory()
  async directStart(chatId: string): Promise<DirectStart> {
    if (this.closed || this.locked) return 'unknown'
    const peerUid = this.delivery.pendingPeer(chatId)
    if (!peerUid || this.contacts.mutual(peerUid)) return 'open'
    const held = this.directStarts.get(peerUid)
    if (held) return held
    let answer: DirectStart
    try { answer = directStartAnswer(await callMorseFunction(this.credentials, 'canStartDirect', { peerUid }, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(15000)]))) }
    catch { answer = 'unknown' }
    if (!this.closed) this.directStarts.set(peerUid, answer)
    return answer
  }
  // #173: whether the server judges the messages rule — the «메시지» row shows only then.
  async messagePrivacyOn(): Promise<boolean> {
    if (this.closed || this.locked) return false
    return (await this.messagePrivacyRead().catch(() => null)) === true
  }
  // #1003: whether a block may take in other accounts. A box waits for this, so a slow line is answered from what the switch was last.
  widerBlockOn(): Promise<boolean> { return this.switchSoon('wider_block', this.widerBlockRead) }
  // #626: whether a channel's owner may block a person who writes to the channel, from the channel alone.
  inquiryBlockOn(): Promise<boolean> { return this.switchSoon('inquiry_block_hide', this.inquiryBlockRead) }
  async setInquiryBan(edit: InquiryBanEdit): Promise<void> { await this.accountTools.setInquiryBan(edit); this.channelInquiries.banTold(edit.channelId, edit.uid, edit.on) }
  // #1166: whether a 1:1 deleted for me only is kept for seven days to be had back (recently_deleted).
  noteChecklistsOn(): Promise<boolean> { return this.switchSoon('note_checklists', this.noteChecklistsRead) }
  discussionSizeOn(): Promise<boolean> { return this.switchSoon('discussion_size', this.discussionSizeRead) }
  pollMakingOn(): Promise<boolean> { return this.switchSoon('poll_making', this.pollMakingRead) }
  // #1182: and one deleted for everyone, and a cleared history (recently_deleted_both).
  recentlyDeletedBothOn(): Promise<boolean> { return this.switchSoon('recently_deleted_both', this.recentlyDeletedBothRead) }
  recentlyDeletedOn(): Promise<boolean> { return this.switchSoon('recently_deleted', this.recentlyDeletedRead) }
  // Those that can be, the ones with the longest left first. A room that is gone, or that was deleted for everyone since, has nothing to come back.
  recentlyDeleted(): RecentlyDeletedChat[] {
    if (this.closed || this.locked) return []
    const now = serverNow()
    return this.hiddenChats.kept().flatMap(({ chatId, until, cutoff, both, cleared }) => {
      // #1182 §6-6: the room of one's own has nobody else in it.
      const summary = this.index.get(chatId)?.summary, gone = this.revokedAt.get(chatId), peerUid = summary?.participantUids.find(uid => uid !== this.profile.uid) ?? (chatId === `memo_${this.profile.uid}` ? this.profile.uid : undefined)
      if (until <= now || !summary || summary.kind !== 'direct' || summary.service || !peerUid || (gone && comparePosition(gone, cutoff) > 0)) return []
      return [{ chatId, peerUid, title: summary.title, until, ...(both ? { both: true as const } : {}), ...(cleared ? { cleared: true as const } : {}) }]
    }).sort((a, b) => b.until - a.until)
  }
  // Both change what is shown only once the server has answered; its document says the same to the account's other devices.
  async restoreChat(chatId: string): Promise<'done' | 'gone'> {
    this.requireDeleted()
    // A later deletion of it still waiting here goes first, or it would take the chat away again.
    for (const kind of ['chat-clear-me', 'direct-delete', 'chat-clear'] as const) if (!await this.historyClears.through(kind, chatId)) throw new Error(tr('계정 연결을 확인해 주세요.'))
    const cutoff = await this.accountTools.restoreDeletedChat(chatId)
    if (cutoff === null) this.hiddenChats.forgotten([chatId]); else await this.hiddenChats.restored(chatId, cutoff)
    this.deletedChanged()
    return cutoff === null ? 'gone' : 'done'
  }
  async forgetDeletedChats(chatIds: readonly string[]): Promise<void> {
    this.requireDeleted()
    for (let at = 0; at < chatIds.length; at += recentlyDeletedMost) {
      const some = chatIds.slice(at, at + recentlyDeletedMost)
      await this.accountTools.forgetDeletedChats(some); this.hiddenChats.forgotten(some); this.deletedChanged()
    }
  }
  private requireDeleted(): void { if (this.closed || this.locked || this.connection !== 'ready') throw new Error(tr('계정 연결을 확인해 주세요.')) }
  private deletedChanged(): void { if (this.closed) return; if (this.chatsCurrent && this.pinsCurrent) this.rebuild(); this.events.changed() }
  // #399: whether a new file goes to the bucket in Seoul. While it was last off a file does not wait to be told so again: it goes up at once, and what is
  // read meanwhile is for the next one. Last on, the answer is waited for, and none is off (contracts/399-two-buckets.md §6).
  private async seoulUploadOn(): Promise<boolean> {
    if (this.closed) return false
    const memory = this.switchMemory('seoul_media_upload'), read = this.seoulUploadRead().then(on => { if (on !== null) memory.write(on); return on === true }, () => false)
    if (!await memory.read().catch(() => false)) return false
    let late: ReturnType<typeof setTimeout> | undefined
    try { return await Promise.race([read, new Promise<false>(resolve => { late = setTimeout(() => resolve(false), 1500) })]) } finally { clearTimeout(late) }
  }
  private async switchSoon(name: FeatureSwitchName, ask: () => Promise<boolean | null>): Promise<boolean> {
    if (this.closed || this.locked) return false
    const memory = this.switchMemory(name); let late: ReturnType<typeof setTimeout> | undefined
    const read = ask().then(on => { if (on !== null) memory.write(on); return on }, () => null)
    try { return (await Promise.race([read, new Promise<null>(resolve => { late = setTimeout(() => resolve(null), 1500) })])) ?? await memory.read().catch(() => false) }
    finally { clearTimeout(late) }
  }
  cancelChannelForward(operationId: string): boolean {
    const wait = this.channelForwardWait
    if (!wait || wait.id !== operationId) {
      // Not waiting yet (or done): kept, so this operation does not start after its box has gone (the last few only).
      this.cancelledChannelForwards ??= new Set()
      this.cancelledChannelForwards.add(operationId)
      while (this.cancelledChannelForwards.size > 16) this.cancelledChannelForwards.delete(this.cancelledChannelForwards.values().next().value!)
      return false
    }
    wait.abort.abort(); return true
  }
  private cancelledChannelForwards: Set<string> | null = null
  private channelForwardShare: ChannelForwardShare | null = null
  private channelShare(): ChannelForwardShare {
    this.channelForwardShare ??= new ChannelForwardShare(this.credentials, () => this.shareSwitch())
    return this.channelForwardShare
  }
  // peerListPartitionRows(isSelf): Saved Messages leads the list. It is not in the chat list any more,
  // so it is offered here on its own rather than taken from that list.
  private savedFirst(targets: ForwardTarget[]): ForwardTarget[] {
    const savedId = `memo_${this.profile.uid}`
    return savedMessagesFirst(targets, savedId, this.forwardDestination(savedId), Boolean(this.contextDialog(savedId)))
  }
  // A message of an open inquiry room forwarded into chats. The room is named by its client id (sub_inq_<id>), so
  // the queue keeps it apart from any chat, and the content is re-sent exactly as a chat's forward is.
  private inquiryForwardSource(request: ForwardSource): ForwardMediaSource {
    const inquiryId = inquiryOfQueueChatId(request.chatId)
    if (!inquiryId) throw new Error(tr('전달할 문의 메시지를 다시 선택해 주세요.'))
    return this.channelInquiries.forwardSource(inquiryId, request.messageId, request.version)
  }
  inquiryForwardTargets(source: ForwardSource): ForwardTarget[] {
    const message = this.inquiryForwardSource(source).message
    if (this.locked || !canForwardMessage(message)) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    return this.savedFirst(this.list.flatMap(dialog => { const target = this.forwardDestination(dialog.id); return target ? [target] : [] }))
  }
  forwardInquiryText(request: ForwardRequest): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    return this.delivery.enqueueForward(request, () => {
      const message = this.inquiryForwardSource(request.source).message
      if (!canForwardText(message)) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
      if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.'))
      return { ...forwardedText(message), isSilent: false }
    })
  }
  forwardInquiryMedia(request: ForwardRequest): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const previous = this.forwardPreparation
    if (previous) {
      if (JSON.stringify(previous.request) === JSON.stringify(request)) return previous.task!
      throw new Error(tr('이전 첨부 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    }
    const resolve = (): ForwardMediaSource => {
      const source = this.inquiryForwardSource(request.source)
      if (!canForwardMedia(source.message)) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
      if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달 대상이 변경되었습니다. 대화를 다시 확인해 주세요.'))
      return source
    }
    const owner = { request, validate: () => { resolve() }, abort: new AbortController(), committing: false, task: null as Promise<void> | null }
    this.forwardPreparation = owner
    const signal = AbortSignal.any([owner.abort.signal, this.credentials.signal])
    const validate = (): void => { signal.throwIfAborted(); resolve() }
    const progress = (value: Omit<ForwardProgress, 'operationId'>): void => {
      if (!this.closed && !this.locked && this.forwardPreparation === owner) this.events.forwardProgress({ operationId: request.id, ...value })
    }
    owner.task = this.delivery.enqueueForwardMedia(request,
      () => prepareForwardMedia(this.credentials, resolve, request.targets.length, signal, progress, 0, this.forwardStickerReference, undefined, false, 1), validate,
      () => { owner.committing = true; progress({ phase: 'saving', current: 0, count: 0, loaded: 0, total: null }) })
      .finally(() => { if (this.forwardPreparation === owner) this.forwardPreparation = null })
    return owner.task
  }
  forwardText(request: ForwardRequest): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    return this.delivery.enqueueForward(request, () => {
      const source = this.contextMessage(request.source.chatId, request.source.messageId, request.source.version)
      if (!source?.forward || !canForwardText(source.message)) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
      if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.'))
      return { ...forwardedText(source.message), isSilent: false, ...(source.message.postCard ? { postCard: source.message.postCard } : {}) }
    })
  }
  forwardTexts(request: TextForwardBatchRequest): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    return this.delivery.enqueueForwardTexts(request, () => {
      const messages = request.sources.map(source => {
        const current = this.contextMessage(source.chatId, source.messageId, source.version)
        if (!current?.forward || !canForwardText(current.message)) throw new Error(tr('선택한 텍스트가 변경되거나 만료되었습니다. 일부만 전달하지 않았습니다. 선택을 다시 확인해 주세요.'))
        return current.message
      })
      if (messages.some((message, index) => index > 0 && comparePosition(messages[index - 1]!.position, message.position) >= 0)) throw new Error(tr('메시지 순서가 변경되었습니다. 원래 대화 순서로 다시 선택해 주세요.'))
      if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달 대상이 변경되었습니다.'))
      return messages.map(message => ({ ...forwardedText(message), isSilent: false }))
    })
  }
  // B246: a forwarded sticker reference goes as that reference while sticker_reference_send is on and the server holds
  // the copy (StickerLibrary.route), else by its bytes.
  // B263 observation 3 (as B264 for a sticker sent): a forwarded sticker is drawn as that sticker from the moment it is
  // queued, from the picture its original is drawn from — tdesktop's forward holds the original's document
  // (history_item.cpp:723-736 copies the media). The library's or an installed set's copy is named by its address; any
  // other is drawn from a copy of the bytes its bubble shows now. Nothing on this device yet: the label, as before.
  private forwardedStickerDraw(source: ForwardSource, messageIds: readonly string[]): StickerDraw | null {
    let message: ForwardMediaSource['message'] | null = null
    try { message = inquiryOfQueueChatId(source.chatId) ? this.inquiryForwardSource(source).message : this.contextMessage(source.chatId, source.messageId, source.version)?.message ?? null }
    catch { return null }
    if (!message || message.kind !== 'sticker' || message.encrypted) return null
    const sent = this.sendingMedia.sticker(message.id)
    if (sent) return sent
    const reference = message.sticker
    if (reference) {
      const kind = this.stickerLibrary.kindOf(reference.id)
      if (kind) return { url: stickerLibraryURL(reference.id), video: kind === 'mp4' }
      const packKind = reference.setId ? this.stickerPacks.itemKind(reference.setId, reference.id) : null
      if (packKind) return { url: stickerPackItemURL(reference.setId!, reference.id), video: packKind === 'mp4' }
    }
    const shown = this.photoPreviews.stickerBytes(source.chatId, message.id, message.version)
    return shown ? this.sendingMedia.holdSticker(messageIds, shown.bytes, shown.mime) : null
  }
  private drawForwardedStickers(forwards: readonly { source: ForwardSource; messageIds: string[] }[]): string[] {
    const drawn: string[] = []
    for (const { source, messageIds } of forwards) {
      const draw = this.forwardedStickerDraw(source, messageIds)
      if (!draw) continue
      for (const id of messageIds) { this.sendingMedia.noteSticker(id, draw); drawn.push(id) }
    }
    return drawn
  }
  private forgetStickerDraws(ids: readonly string[]): void { for (const id of ids) this.sendingMedia.forget(id) }
  private readonly forwardStickerReference = async (sticker: { id: string }): Promise<boolean> => await this.stickerLibrary.route(sticker.id) === 'reference'
  // B585 (A): a chat's media forwarded into chats asks the server to share the original's objects first (forward-media-share.ts);
  // from or into an inquiry room, the bytes go up as before.
  private mediaShare: ForwardMediaShare | null = null
  private shareSwitchRead: (() => Promise<boolean>) | null = null
  private chatMediaSwitchRead: (() => Promise<boolean>) | null = null
  // A forward of the field being read for a send, or being queued (scheduleForwardDraft): the other waits (self-review F1).
  private forwardBusy = false
  // The ids of scheduled forward copies this session has written, and their queue (review 18:0x F6 · 19:4x): only these are
  // asked of the server (an outcome) when the queue as listened no longer shows them.
  private readonly forwardCopiesTried = new Map<string, DeferredKind>()
  // Where each copy stands (scheduled-forward.ts copyStateOf): this device's row, the listened queue document of either
  // queue, and for a copy written here and no longer shown, the server's outcome.
  private async forwardCopyStates(reader: FirestoreReader, chatId: string, ids: readonly string[]): Promise<Map<string, CopyState>> {
    const states = new Map<string, CopyState>()
    for (const id of ids) {
      const local = this.deferred.localEntry(chatId, 'scheduled', id)?.state ?? this.deferred.localEntry(chatId, 'online', id)?.state ?? null
      const row = this.deferred.rowStatus(chatId, 'scheduled', id) ?? this.deferred.rowStatus(chatId, 'online', id)
      const kind = this.forwardCopiesTried.get(id)
      // Self-review A2: written here and not shown (the listener not caught up, or the chat opened again) — the server's
      // queue document first, then its outcome.
      const served = !local && !row && kind ? await this.queueDocumentStatus(reader, kind, id) : null
      const outcome = !local && !row && !served && kind ? await this.deferredCheck(reader, kind, id, {}).outcome() : undefined
      states.set(id, copyStateOf(local, row ?? served, outcome))
    }
    return states
  }
  // The sender reads a queue document by what is in it (firestore.rules: resource.data.senderId), so one that is not there is refused, not «not found». An account
  // that may read nothing is told by the outcome, asked next: the rules judge that one by its path.
  private queueDocument(reader: FirestoreReader, kind: DeferredKind, id: string) {
    return reader.getDocument(`${documents}/${deferredCollections[kind]}/${id}`, this.credentials.signal).catch((error: unknown) => {
      if (error instanceof ReadFailure && error.code === 'permission') return null
      throw error
    })
  }
  // A queue document's status as the server holds it (pending, or failed when the server refused it); null when not there.
  private async queueDocumentStatus(reader: FirestoreReader, kind: DeferredKind, id: string): Promise<'pending' | 'failed' | null> {
    const doc = await this.queueDocument(reader, kind, id)
    if (!doc) return null
    const status = stringField(doc.fields, 'status', 32)
    return status === 'failed' ? 'failed' : 'pending'
  }
  private chatMediaSwitch(): Promise<boolean> {
    this.chatMediaSwitchRead ??= chatMediaGsSwitch(this.credentials, this.profile.uid)
    return this.chatMediaSwitchRead()
  }
  private shareSwitch(): Promise<boolean> {
    this.shareSwitchRead ??= gsCopiesSwitch(forwardShareSwitch(this.credentials, this.profile.uid), () => this.chatMediaSwitch())
    return this.shareSwitchRead()
  }
  private forwardShare(sourceChatId: string, targets: readonly string[]): ShareStep {
    this.mediaShare ??= new ForwardMediaShare(this.credentials, () => this.shareSwitch())
    return this.mediaShare.plan(sourceChatId, targets)
  }
  // What contextMessage let be forwarded: the open history's attachment, or the one held past its window.
  private forwardResource(request: MediaRequest) { return this.selected?.mediaResource(request) ?? this.roomMedia?.forwardResource(request) ?? null }
  private forwardMediaSource(request: ForwardRequest): ForwardMediaSource {
    const source = this.contextMessage(request.source.chatId, request.source.messageId, request.source.version)
    if (!source?.forward || !canForwardMedia(source.message) || !this.selected) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
    if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달 대상이 변경되었습니다. 대화를 다시 확인해 주세요.'))
    const resources = source.message.attachments!.map(part => {
      const resource = this.forwardResource({ requestId: request.id, messageId: source.message.id, version: source.message.version, index: part.index })
      if (!resource?.path || !resource.summary.available) throw new Error(tr('파일을 불러올 수 없어요.'))
      return resource
    })
    return { message: source.message, resources }
  }
  private cancelForwardPreparation(): void {
    if (this.forwardPreparation && !this.forwardPreparation.committing) this.forwardPreparation.abort.abort()
  }
  private pruneForwardPreparation(): void {
    const owner = this.forwardPreparation
    if (owner && !owner.committing) {
      try { owner.validate() } catch { owner.abort.abort() }
    }
  }
  cancelForward(operationId: string): boolean {
    const owner = this.forwardPreparation
    if (!owner || owner.request.id !== operationId || owner.committing) return false
    owner.abort.abort(); return true
  }
  forwardMedia(request: ForwardRequest): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const previous = this.forwardPreparation
    if (previous) {
      if (JSON.stringify(previous.request) === JSON.stringify(request)) return previous.task!
      throw new Error(tr('이전 첨부 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    }
    const owner = { request, validate: () => { this.forwardMediaSource(request) }, abort: new AbortController(), committing: false, task: null as Promise<void> | null }
    this.forwardPreparation = owner
    const signal = AbortSignal.any([owner.abort.signal, this.credentials.signal])
    const validate = (): void => { signal.throwIfAborted(); this.forwardMediaSource(request) }
    const progress = (value: Omit<ForwardProgress, 'operationId'>): void => {
      if (!this.closed && !this.locked && this.forwardPreparation === owner) this.events.forwardProgress({ operationId: request.id, ...value })
    }
    const drawn = this.drawForwardedStickers([{ source: request.source, messageIds: request.targets.map(target => target.messageId) }])
    owner.task = this.delivery.enqueueForwardMedia(request,
      () => prepareForwardMedia(this.credentials, () => this.forwardMediaSource(request), request.targets.length, signal, progress, 0, this.forwardStickerReference, this.forwardShare(request.source.chatId, request.targets.map(target => target.chatId)), false, 1), validate,
      () => { owner.committing = true; progress({ phase: 'saving', current: 0, count: 0, loaded: 0, total: null }) })
      .catch(error => { this.forgetStickerDraws(drawn); throw error })
      .finally(() => { if (this.forwardPreparation === owner) this.forwardPreparation = null })
    return owner.task
  }
  private forwardBatchSources(request: ForwardBatchRequest): ForwardMediaSource[] {
    const sources = request.sources.map((source, index) => {
      const current = this.contextMessage(source.chatId, source.messageId, source.version)
      if (!current?.forward) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
      if (canForwardText(current.message)) return { message: current.message, resources: [] }
      return this.forwardMediaSource({ id: request.id, source, targets: request.targets.map(target => ({ chatId: target.chatId, messageId: target.messageIds[index]! })) })
    })
    if (sources.some((source, index) => index > 0 && comparePosition(sources[index - 1]!.message.position, source.message.position) >= 0)) throw new Error(tr('메시지 순서가 변경되었습니다. 원래 대화 순서로 다시 선택해 주세요.'))
    if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달 대상이 변경되었습니다.'))
    return sources
  }
  forwardBatch(request: ForwardBatchRequest): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const previous = this.forwardPreparation
    if (previous) {
      if (JSON.stringify(previous.request) === JSON.stringify(request)) return previous.task!
      throw new Error(tr('이전 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    }
    const owner = { request, validate: () => { this.forwardBatchSources(request) }, abort: new AbortController(), committing: false, task: null as Promise<void> | null }
    this.forwardPreparation = owner
    const signal = AbortSignal.any([owner.abort.signal, this.credentials.signal])
    const validate = (): void => { signal.throwIfAborted(); owner.validate() }
    const progress = (value: Omit<ForwardProgress, 'operationId'>): void => {
      if (!this.closed && !this.locked && this.forwardPreparation === owner) this.events.forwardProgress({ operationId: request.id, ...value })
    }
    const drawn = this.drawForwardedStickers(batchStickerTargets(request))
    owner.task = this.delivery.enqueueForwardBatch(request,
      () => prepareForwardBatch(this.credentials, () => this.forwardBatchSources(request), request.targets.length, signal, progress, this.forwardStickerReference, this.forwardShare(request.sources[0]!.chatId, request.targets.map(target => target.chatId)), request.silent === true), validate,
      () => { owner.committing = true; progress({ phase: 'saving', current: 0, count: 0, loaded: 0, total: null }) })
      .catch(error => { this.forgetStickerDraws(drawn); throw error })
      .finally(() => { if (this.forwardPreparation === owner) this.forwardPreparation = null })
    return owner.task
  }
  // F-forward (contracts/F-forward-draft.md «검토 정함 2»): a forward into one chat waits in its field until the person
  // sends it (tdesktop MainWidget::setForwardDraft, mainwidget.cpp:600-625 — it checks the chat may be sent to first).
  // The messages are those of the open chat, as every forward starts there; the draft keeps their ids and what the
  // field's bar shows, in memory (forward-drafts.ts).
  setForwardDraft(chatId: string, raw: unknown): ForwardDraftView {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const sources = forwardDraftSources(raw)
    if (!this.forwardDestination(chatId)) throw new Error(tr('전달 대상이 변경되었습니다. 대화를 다시 확인해 주세요.'))
    const dialog = this.index.get(sources[0]!.chatId)
    const messages = sources.map(source => {
      const current = this.contextMessage(source.chatId, source.messageId, source.version)
      if (!current?.forward || !dialog) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
      return current.message
    }).sort((a, b) => comparePosition(a.position, b.position))
    return this.forwardDrafts.set(chatId, { sourceChatId: sources[0]!.chatId, sources: messages.map(message => ({ chatId: sources[0]!.chatId, messageId: message.id, version: message.version })),
      items: messages.map(message => this.forwardDraftItem(message, dialog!)) })
  }
  forwardDraft(chatId: string): ForwardDraftView | null { return this.closed ? null : this.forwardDrafts.view(chatId) }
  setForwardDraftDrop(chatId: string, drop: ForwardDrop | null): ForwardDraftView | null { return this.forwardDrafts.setDrop(chatId, drop) }
  clearForwardDraft(chatId: string): void { this.stopDraftSend(chatId); this.forwardDrafts.clear(chatId) }
  // #655: × (or «받는 이 바꾸기») while the draft that was sent is still being prepared: it is not sent. One already being written goes.
  private stopDraftSend(chatId: string): void {
    const send = this.draftSend
    if (!send || send.chatId !== chatId || this.forwardDrafts.get(chatId)?.revision !== send.revision || (this.forwardPreparation?.draft && this.forwardPreparation.committing)) return
    send.stopped = true; send.abort.abort()
  }
  // «받는 이 바꾸기» (draft_options.cpp:1053-1060): the forward box again, with the draft's messages and option.
  forwardDraftTargets(chatId: string): ForwardTarget[] {
    if (!this.forwardDrafts.get(chatId) || this.locked) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    return this.savedFirst(this.list.flatMap(dialog => { const target = this.forwardDestination(dialog.id); return target ? [target] : [] }))
  }
  moveForwardDraft(from: string, to: string): ForwardDraftView {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    if (!this.forwardDestination(to)) throw new Error(tr('전달 대상이 변경되었습니다. 대화를 다시 확인해 주세요.'))
    if (from !== to) this.stopDraftSend(from)
    const moved = this.forwardDrafts.move(from, to)
    if (!moved) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    return moved
  }
  // HistoryItem::originalSender: a forwarded message names its original's sender, any other its own.
  // The bar names each message by its sender — one's own by one's own name (tdesktop ForwardPanel::updateTexts,
  // history_view_forward_panel.cpp:147-151: originalSender()->shortName(), name() when it is the only one).
  // #445b: what a discussion's owner wrote there is the channel's, to its writer too — as the server's header names it.
  private forwardDraftItem(message: ChatMessage, dialog: ReadDialog): ForwardDraftItem {
    const own = this.profile.uid
    const sender = message.forward ? forwardHeaderOf(message.forward, { self: own, contactName: '' }).name
      : message.senderId === dialog.channelVoice?.uid ? dialog.participantNames[message.senderId]!
      : message.senderId === own ? this.account.displayName || tr('나') : dialog.participantNames[message.senderId] || message.senderName || (dialog.summary.kind === 'direct' ? dialog.summary.title : '') || tr('멤버')
    return { sender, kind: message.kind, ...(message.circular ? { circular: true as const } : {}), text: message.kind === 'text' ? shownWords(message) : '', caption: message.caption ?? '',
      ...(message.chatId === `memo_${own}` && !message.forward ? { dropped: true as const } : {}) }
  }
  // The draft sent (tdesktop ApiWrap::sendMessage → finishForwarding → forwardMessages, apiwrap.cpp:3838-3856 · :3948-3951),
  // into its own chat or — «받는 이 바꾸기» to several, or to Saved Messages from elsewhere — into the chats chosen. Its
  // messages are read again from the server, since their chat need not be open now: a message deleted since is left out
  // (History::resolveForwardDraft), and the copies take what each message holds now. They then go the way every forward
  // into a chat goes: prepared, and queued after anything the person sent before.
  // A draft's messages, read again from the server (History::resolveForwardDraft): what was deleted, is gone, hidden for me or
  // no longer forwardable since is left out. The send and the options box's preview read them alike.
  private async readForwardDraft(held: Pick<HeldForwardDraft, 'sourceChatId' | 'sources'>, signal: AbortSignal): Promise<ForwardMediaSource[]> {
    const dialog = this.index.get(held.sourceChatId), reader = this.reader
    if (!dialog || !reader || dialog.summary.kind === 'secret' || dialog.summary.service) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
    return readDraftSources(held.sources, async messageId => {
      if (this.hiddenMessages.has(held.sourceChatId, messageId)) return null
      const doc = await readMessage(reader, dialog, messageId, signal)
      const message = doc ? decodeMessage(doc, dialog) : null
      if (!doc || !message || message.encrypted || !message.serverConfirmed || !canForwardMessage(message, this.roomContentProtected(dialog.summary))) return null
      return { message, resources: message.kind === 'text' ? [] : roomMedia(doc, dialog, message.kind) }
    })
  }
  // F-forward «검토 정함 4»: the options box's preview — each message of the draft as my copy would go now
  // (PreviewWrap::showForwardSelector, history_view_draft_options.cpp:261-315), its pictures answered through the preview
  // key until the box closes. The box applies the option to it at once (forwardPreviewShown); nothing is read or marked.
  async forwardDraftPreview(chatId: string): Promise<ChatMessage[]> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const held = this.forwardDrafts.get(chatId)
    if (!held) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    const dialog = this.index.get(held.sourceChatId)
    const ticket = this.forwardPreview.begin(chatId)
    const sources = await this.readForwardDraft(held, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35000)]))
    if (this.closed || this.locked || this.forwardDrafts.get(chatId)?.revision !== held.revision) throw new Error(tr('전달 미리보기를 불러오지 못했습니다.'))
    this.forwardPreview.open(ticket, chatId, held.sourceChatId, sources)
    const now = Date.now()
    return sources.map(source => forwardPreviewBase(source.message, this.profile.uid, dialog ? this.forwardDraftItem(source.message, dialog).sender : '', now,
      source.message.senderId === dialog?.channelVoice?.uid ? dialog.channelVoice.channelId : ''))
  }
  closeForwardDraftPreview(chatId: string): void { this.forwardPreview.close(chatId) }
  async sendForwardDraft(chatId: string, operationId: string, targets: readonly string[] = [chatId], silent = false, comment?: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const held = this.forwardDrafts.get(chatId)
    if (!held) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    const previous = this.forwardPreparation
    if (previous) {
      if (previous.request.id === operationId) return previous.task!
      throw new Error(tr('이전 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    }
    if (!targets.length || targets.some(target => !this.forwardDestination(target, true))) throw new Error(tr('전달 대상이 변경되었습니다. 대화를 다시 확인해 주세요.'))
    const abort = new AbortController(), signal = AbortSignal.any([abort.signal, this.credentials.signal])
    // Self-review F1: a schedule of the forward (scheduleForwardDraft) under way, or starting while this reads, waits.
    if (this.forwardBusy) throw new Error(tr('이전 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    this.forwardBusy = true
    const send = this.draftSend = { chatId, revision: held.revision, abort, stopped: false }
    // Contract «검토 정함 19:4x»: a field a scheduled forward left ({partial}) — what its copies already put in this chat's
    // queue is left out now, so nothing goes twice (copy ids are fixed by the draft and original, forwardCopyId).
    const copyId = (source: ForwardMediaSource): string => forwardCopyId(this.profile.uid, chatId, held.key, held.sourceChatId, source.message.id)
    let read: ForwardMediaSource[], states = new Map<string, CopyState>()
    try {
      read = await this.readForwardDraft(held, signal)
      if (this.reader && targets.length === 1 && targets[0] === chatId) states = await this.forwardCopyStates(this.reader, chatId, read.map(copyId))
    } catch (error) { if (send.stopped) return; throw error } finally { this.forwardBusy = false }
    if (send.stopped) return
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    if (!read.length) {
      this.forwardDrafts.clear(chatId, held.revision)
      throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
    }
    const left = leftForSendNow(read, source => forwardCopyId(this.profile.uid, chatId, held.key, held.sourceChatId, source.message.id), id => states.get(id) ?? 'none')
    if (!left.length) {
      // All of it is in the queue already; the words written with it are not, and go by themselves.
      if (comment) await this.delivery.enqueue(chatId, comment, operationId, null, () => { if (!this.forwardDestination(chatId, true)) throw new Error(tr('전달 대상이 변경되었습니다.')) }, silent)
      this.forwardDrafts.clear(chatId, held.revision)
      return
    }
    const sources = left
    if (this.forwardPreparation) throw new Error(tr('이전 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    const now = this.forwardDrafts.get(chatId), current = (now?.revision === held.revision ? now : held).drop
    const request = forwardBatchRequest({ id: operationId, sources: sources.map(source => ({ chatId: held.sourceChatId, messageId: source.message.id, version: source.message.version })),
      targets: targets.map(target => ({ chatId: target, messageIds: sources.map(() => randomUUID()) })), ...(current ? { drop: current } : {}), ...(silent ? { silent: true } : {}), ...(comment ? { comment } : {}) })
    const owner = { request, abort, committing: false, task: null as Promise<void> | null, draft: true as const,
      validate: () => { if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달 대상이 변경되었습니다.')) } }
    this.forwardPreparation = owner
    const validate = (): void => { signal.throwIfAborted(); owner.validate() }
    const progress = (value: Omit<ForwardProgress, 'operationId'>): void => {
      if (!this.closed && !this.locked && this.forwardPreparation === owner) this.events.forwardProgress({ operationId: request.id, ...value })
    }
    owner.task = this.delivery.enqueueForwardBatch(request,
      () => prepareForwardBatch(this.credentials, () => sources, request.targets.length, signal, progress, this.forwardStickerReference, this.forwardShare(held.sourceChatId, request.targets.map(target => target.chatId)), silent), validate,
      () => { owner.committing = true; progress({ phase: 'saving', current: 0, count: 0, loaded: 0, total: null }) })
      .then(() => { this.forwardDrafts.clear(chatId, held.revision) }, error => { if (!send.stopped) throw error })
      .finally(() => { if (this.forwardPreparation === owner) this.forwardPreparation = null; if (this.draftSend === send) this.draftSend = null })
    return owner.task
  }
  // A message forwarded into rooms, from a chat or from another room. A room is not a queue: its messages are sent
  // as they are composed (sendMorseInquiryMessage), so a forward into one is sent the same way, once its content
  // has been prepared exactly as a forward into a chat prepares it.
  private forwardContentSource(id: string, source: ForwardSource): ForwardMediaSource {
    if (inquiryOfQueueChatId(source.chatId)) return this.inquiryForwardSource(source)
    const current = this.contextMessage(source.chatId, source.messageId, source.version)
    if (!current?.forward || !this.selected) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
    if (canForwardText(current.message)) return { message: current.message, resources: [] }
    if (!canForwardMedia(current.message)) throw new Error(tr('전달할 수 있는 첨부를 다시 선택해 주세요.'))
    const resources = current.message.attachments!.map(part => {
      const resource = this.forwardResource({ requestId: id, messageId: current.message.id, version: current.message.version, index: part.index })
      if (!resource?.path || !resource.summary.available) throw new Error(tr('파일을 불러올 수 없어요.'))
      return resource
    })
    return { message: current.message, resources }
  }
  inquiryForwardRooms(source: ForwardSource): InquiryForwardRoom[] {
    if (this.locked || !canForwardMessage(this.forwardContentSource(source.messageId, source).message)) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    const room = inquiryOfQueueChatId(source.chatId)
    return this.inquiryRows.forwardRooms().filter(item => item.inquiryId !== room)
  }
  // #837: every room is tried, and the ones not reached are named; pressed again, a room that has a copy keeps that one (inquiry-copy-id.ts).
  async forwardToInquiries(request: InquiryForwardRequest): Promise<InquiryForwardOutcome> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    if (this.inquiryForward) throw new Error(tr('이전 전달이 끝난 뒤 다시 시도해 주세요.'))
    const abort = new AbortController()
    const signal = AbortSignal.any([abort.signal, this.credentials.signal])
    const resolve = (): ForwardMediaSource => this.forwardContentSource(request.id, request.source)
    const validate = (): void => {
      signal.throwIfAborted()
      if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
      resolve()
    }
    const progress = (value: Omit<ForwardProgress, 'operationId'>): void => {
      if (!this.closed && !this.locked) this.events.forwardProgress({ operationId: request.id, ...value })
    }
    const outcome: InquiryForwardOutcome = { failed: [], message: '' }
    const deliver = async (content: Parameters<ChannelInquiries['deliverForward']>[1]): Promise<void> => {
      for (const inquiryId of request.inquiryIds) {
        try {
          if (content.kind === 'media') refuseInquiryForward(content.media)
          // #355: the comment first, under an id of its own (-1), so a room tried again gets it once. Other words are another message.
          if (request.comment) await this.channelInquiries.deliverForward(inquiryId, { kind: 'text', text: request.comment }, validate, null, () => inquiryCopyId(`${request.id} ${request.comment}`, inquiryId, -1))
          await this.channelInquiries.deliverForward(inquiryId, content, validate, forwardWireSource(request.source), part => inquiryCopyId(request.id, inquiryId, part))
        }
        catch (error) {
          validate()
          outcome.failed.push(inquiryId); outcome.message ||= ownText(error) ?? tr('메시지를 전달하지 못했습니다.')
        }
      }
    }
    const task = (async () => {
      const source = resolve()
      if (canForwardText(source.message)) {
        return deliver({ kind: 'text', ...forwardedText(source.message) })
      }
      const media = await prepareForwardMedia(this.credentials, resolve, request.inquiryIds.length, signal, progress)
      try {
        progress({ phase: 'saving', current: 0, count: 0, loaded: 0, total: null })
        await deliver({ kind: 'media', media })
      } finally { for (const part of media.parts) part.bytes.fill(0) }
    })()
    this.inquiryForward = task
    try { await task; return outcome } finally { if (this.inquiryForward === task) this.inquiryForward = null }
  }

  // Several messages of one open room, forwarded in their own order, as a chat's selection is.
  private inquiryForwardBatchSources(request: ForwardBatchRequest): ForwardMediaSource[] {
    const sources = request.sources.map(source => {
      const current = this.inquiryForwardSource(source)
      if (!canForwardMessage(current.message)) throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
      return canForwardText(current.message) ? { message: current.message, resources: [] } : current
    })
    if (sources.some((source, index) => index > 0 && comparePosition(sources[index - 1]!.message.position, source.message.position) >= 0)) throw new Error(tr('메시지 순서가 변경되었습니다. 원래 대화 순서로 다시 선택해 주세요.'))
    if (request.targets.some(target => !this.forwardDestination(target.chatId, true))) throw new Error(tr('전달 대상이 변경되었습니다.'))
    return sources
  }
  forwardInquiryBatch(request: ForwardBatchRequest): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const previous = this.forwardPreparation
    if (previous) {
      if (JSON.stringify(previous.request) === JSON.stringify(request)) return previous.task!
      throw new Error(tr('이전 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    }
    const owner = { request, validate: () => { this.inquiryForwardBatchSources(request) }, abort: new AbortController(), committing: false, task: null as Promise<void> | null }
    this.forwardPreparation = owner
    const signal = AbortSignal.any([owner.abort.signal, this.credentials.signal])
    const validate = (): void => { signal.throwIfAborted(); owner.validate() }
    const progress = (value: Omit<ForwardProgress, 'operationId'>): void => {
      if (!this.closed && !this.locked && this.forwardPreparation === owner) this.events.forwardProgress({ operationId: request.id, ...value })
    }
    const drawn = this.drawForwardedStickers(batchStickerTargets(request))
    owner.task = this.delivery.enqueueForwardBatch(request,
      () => prepareForwardBatch(this.credentials, () => this.inquiryForwardBatchSources(request), request.targets.length, signal, progress), validate,
      () => { owner.committing = true; progress({ phase: 'saving', current: 0, count: 0, loaded: 0, total: null }) })
      .catch(error => { this.forgetStickerDraws(drawn); throw error })
      .finally(() => { if (this.forwardPreparation === owner) this.forwardPreparation = null })
    return owner.task
  }
  // #508: a message the open room's own pages do not hold is held by the viewer (viewed-message.ts): as the list it was opened
  // from has it, or read once more — «다시 시도» comes this way too.
  private openingMedia = ''
  async openMedia(chatId: string, request: MediaRequest) {
    // #619 S9: one of the history on screen is held too, by itself: a reaction, an edit or rows leaving the window as it is read ended the
    // video or the voice playing (tdesktop's viewer keeps the item it opened, media_view_overlay_widget.cpp:7762).
    const known = !this.closed && this.selected?.dialog.summary.id === chatId && this.selected.mediaResource(request) ? this.selected.mediaDocument(request.messageId) : null
    if (!this.closed && this.status === 'ready' && this.selected?.dialog.summary.id === chatId && this.index.has(chatId) &&
        !this.channelInquiries.mediaResource(chatId, request) && (known ||
        // Rejoin review 12-23 F2: one the room's media list holds is followed there while the viewer is open — not read again.
        !(this.roomMedia?.dialog.summary.id === chatId && this.roomMedia.mediaResource(request)))) {
      this.openingMedia = request.requestId
      await this.viewed.hold(chatId, request.messageId, known ?? (this.search?.dialog.summary.id === chatId ? this.search.mediaDocument(request.messageId) : null))
      if (this.openingMedia !== request.requestId) throw new MediaFailure(tr('다운로드가 취소되었습니다.'))
    }
    this.videosAhead.hold(true)
    try { return await this.media.open(chatId, request) } catch (error) { this.videosAhead.hold(this.media.showing); throw error }
  }
  closeMedia(requestId: string): void {
    if (this.openingMedia === requestId) this.openingMedia = ''
    this.media.clear(requestId)
    if (!this.media.showing) this.viewed.clear()
    this.videosAhead.hold(this.media.showing)
  }
  sendInquiryPhoto(request: import('../../shared/channel-inquiries').InquiryPhotoRequest, bytes: Uint8Array) {
    return this.channelInquiries.sendPhoto(request, bytes)
  }
  // The attachment of one message of the open room, for an explicit viewing or a preview.
  private mediaResourceFor(chatId: string, request: MediaRequest) {
    if (this.closed || this.status !== 'ready') return null
    // F-forward «검토 정함 4»: the draft's originals while its options box is open (forward-drafts.ts ForwardPreviewKey).
    const preview = this.forwardPreview.resource(chatId, request)
    if (preview) return preview
    // A channel inquiry room answers for its own id; its photos live under the inquiry_* prefixes.
    const inquiry = this.channelInquiries.mediaResource(chatId, request)
    if (inquiry) return inquiry
    if (this.selected?.dialog.summary.id !== chatId || !this.index.has(chatId)) return null
    return this.selected.mediaResource(request) ?? (this.search?.dialog.summary.id === chatId ? this.search.mediaResource(request) : null)
      ?? (this.roomMedia?.dialog.summary.id === chatId ? this.roomMedia?.mediaResource(request) : null) ?? this.viewed.resource(chatId, request)
  }
  // #619 S3 · S9: the version a message on screen has now, and what it shows by it — for what was asked with the one before.
  private messageVersionNow(chatId: string, messageId: string): string | null {
    return this.channelInquiries.versionOf(chatId, messageId) ?? (this.selected?.dialog.summary.id === chatId ? this.selected.versionOf(messageId) : null)
      ?? (this.roomMedia?.dialog.summary.id === chatId ? this.roomMedia.versionOf(messageId) : null)
  }
  private mediaResourceNow(chatId: string, request: MediaRequest) {
    const version = this.messageVersionNow(chatId, request.messageId)
    return version && version !== request.version ? this.mediaResourceFor(chatId, { ...request, version }) : null
  }
  // #619 S1: a chat of the list this process has not opened yet, though the window may already draw it.
  private readonly openingRooms = new OpeningRooms(chatId => !this.closed && !this.locked &&
    (this.status !== 'ready' || (this.index.has(chatId) && (this.selected?.dialog.summary.id !== chatId || this.selected.opening))))
  // Data::AutoDownload: the limit is the one kept for the kind of peer the picture came from
  // (SourceFromPeer), and zero means the picture waits to be asked for. A picture the person asked for
  // themselves passes no limits and is held only by what a preview can keep.
  // #163: the kind of room a chat's media come from (SourceFromPeer); one not in the list is a channel's inquiry room.
  private autoDownloadSourceOf(chatId: string): AutoDownloadSource {
    const dialog = this.index.get(chatId)?.summary ?? null
    return autoDownloadSource(dialog, !dialog)
  }
  photoPreview(chatId: string, request: MediaRequest, settings: AutoDownloadSettings | null): Promise<string | null> {
    if (this.closed || this.locked) return Promise.resolve(null)
    const load = async (): Promise<string | null> => {
      await this.openingRooms.opened(chatId)
      if (this.closed) return null
      // Locked while it waited: refused, not answered, so the tile asks again when the lock lifts (photo-load.ts).
      if (this.locked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
      // #619 S3: a message the server has not taken yet, with no picture of its own here (a shared forward, B585), is not «no picture».
      if (request.version === localMediaVersion && !this.mediaResourceFor(chatId, request)) throw new PreviewInterrupted('Not sent yet')
      if (!settings) return this.photoPreviews.load(chatId, request)
      return this.photoPreviews.load(chatId, request, autoDownloadPhotoBytes(settings, this.autoDownloadSourceOf(chatId)))
    }
    // B269 (tdesktop UpdateCloudFile, data_cloud_file.cpp:200-216): a picture this device is sending, and the server's
    // copy of it, are drawn from the bytes sent — no download, and no limit holds back one's own picture.
    const sending = this.sendingMedia.picture(request.messageId, request.index)
    return (sending ? sending.then(url => url ?? load()) : load())
      .catch(error => { if (error instanceof PreviewInterrupted) return previewInterrupted; throw error })
  }
  // #163: a video's place in the open room came on screen or left it. Never a one-time view or a file that opens whole
  // (streamable, media-document.ts); a round video comes as it plays by itself (round-loops.ts).
  videoShown(chatId: string, request: MediaRequest, shown: boolean): void {
    if (this.closed) return
    const key = `chat/${chatId}/${request.messageId}/${request.index}`
    if (!shown || this.locked) { this.videosAhead.hide(key); return }
    this.videosAhead.show(key, () => {
      const resource = this.mediaResourceFor(chatId, request)
      return resource?.path && resource.streamable && resource.summary.available && !resource.summary.blind
        ? { path: resource.path, range: storageRange(this.credentials, resource.path, undefined, resource.shared) } : null
    }, () => autoDownloadVideoBytes(this.events.notifications.preferences().autoDownload, this.autoDownloadSourceOf(chatId)))
  }
  // An opened post's picture or video goes before what is fetched ahead, as an opened attachment does (openMedia).
  async openChannelPostMedia(request: import('../../shared/channel-post-media').ChannelPostMediaRequest): Promise<void> {
    this.videosAhead.hold(true); this.channelFilms.clear()
    try { await this.channels.posts.media.load(request) } finally { this.videosAhead.hold(this.channelMediaShowing) }
  }
  // #453: a film of the channel tab's list or a channel's own posts plays in its card. Under the viewer none does.
  async openChannelFilm(surface: 'home' | 'channel', request: import('../../shared/channel-post-media').ChannelPostMediaRequest): Promise<string | null> {
    if (this.closed || this.locked || this.channelMediaShowing) return null
    return this.channelFilms.open(request.selectionId, () => surface === 'home' ? this.channelHome.film(request) : this.channels.posts.videoAhead(request),
      autoDownloadVideoBytes(this.events.notifications.preferences().autoDownload, 'channel') > 0)
  }
  private get channelMediaShowing(): boolean { return this.channels.posts.media.showing || this.channelHome.media.showing }
  // #621: the same from the feed.
  async openChannelHomeMedia(request: import('../../shared/channel-post-media').ChannelPostMediaRequest): Promise<void> {
    this.videosAhead.hold(true); this.channelFilms.clear()
    try { await this.channelHome.openMedia(request) } finally { this.videosAhead.hold(this.channelMediaShowing) }
  }
  closeChannelHomeMedia(selectionId: string): void { this.channelHome.media.dismiss(selectionId); this.videosAhead.hold(this.channelMediaShowing) }
  closeChannelPostMedia(selectionId: string): void {
    this.channels.posts.media.dismiss(selectionId); this.videosAhead.hold(this.channelMediaShowing)
  }
  channelVideoShown(request: import('../../shared/channel-post-media').ChannelPostMediaRequest, shown: boolean): void {
    if (this.closed) return
    const key = `post/${request.channelId}/${request.postId}/${request.index}`
    if (!shown || this.locked) { this.videosAhead.hide(key); return }
    this.videosAhead.show(key, () => this.channels.posts.videoAhead(request), () => autoDownloadVideoBytes(this.events.notifications.preferences().autoDownload, 'channel'))
  }
  // The placeholder kept from a picture this account already fetched, for a bubble whose preview has
  // since been evicted. It never fetches: a photo held back by the automatic download limit is not
  // fetched to be blurred either.
  // B558: the bubble's cancel while its picture loads.
  cancelPhotoPreview(chatId: string, request: MediaRequest): void { if (!this.closed) this.photoPreviews.cancel(chatId, request) }
  photoThumb(chatId: string, request: MediaRequest): Promise<string | null> {
    if (this.closed || this.locked) return Promise.resolve(null)
    return Promise.resolve(this.photoPreviews.thumb(chatId, request))
  }
  // #613: a video's first frame. No limits: only one kept before.
  async videoFrame(chatId: string, request: MediaRequest, settings: AutoDownloadSettings | null): Promise<{ frame: string } | { token: string; at: number } | null> {
    const stop = new AbortController(), left = new Promise<void>(done => stop.signal.addEventListener('abort', () => done(), { once: true }))
    this.frameAsks.set(request.requestId, stop)
    try {
      await Promise.race([this.openingRooms.opened(chatId), left])
      if (this.closed || this.locked) return null
      return await this.videoFrames.ask(chatId, request, settings ? autoDownloadPhotoBytes(settings, this.autoDownloadSourceOf(chatId)) : 0, stop.signal)
    } finally { this.frameAsks.delete(request.requestId) }
  }
  // The bubble left the screen: what is being read for its frame stops, and the next one's turn comes (video-frame.ts).
  private readonly frameAsks = new Map<string, AbortController>()
  cancelVideoFrame(requestId: string): void { this.frameAsks.get(requestId)?.abort() }
  // #631: a round video's place came on screen; it plays there by itself, silent, by the setting for videos of this kind of room
  // (contract auto-download §6: a channel's inquiry goes by the channels').
  async openRoundLoop(chatId: string, request: MediaRequest, whole: boolean): Promise<string | null> {
    if (this.closed || this.locked) return null
    await this.openingRooms.opened(chatId)
    if (this.closed || this.locked) return null
    const videos = autoDownloadVideoBytes(this.events.notifications.preferences().autoDownload, this.autoDownloadSourceOf(chatId))
    return this.roundLoops.open(chatId, request, roundLoopLimit(videos), whole)
  }
  // B252: a sticker bubble's picture, every bubble of the room at once (photo-previews.ts loadSticker). A sticker is
  // small and Telegram loads it with the message, so no automatic-download limit holds it back.
  stickerPreview(chatId: string, request: MediaRequest): Promise<{ url: string; video: boolean } | typeof previewInterrupted | null> {
    if (this.closed || this.locked) return Promise.resolve(null)
    // B264: the sticker this device is sending, and the server's copy of it, keep the picture it was sent from — no second
    // download and no spinner (tdesktop: the local message and the server's are the same document).
    const sent = this.sendingMedia.sticker(request.messageId)
    if (sent) return Promise.resolve(sent)
    return this.openingRooms.opened(chatId).then(() => { if (this.locked) throw new Error(tr('화면 잠금을 해제해 주세요.')); return this.closed ? null : this.photoPreviews.loadSticker(chatId, request) })
      .catch(error => { if (error instanceof PreviewInterrupted) return previewInterrupted; throw error })
  }
  photoPreviewResponse(token: string, request: Request): Response { return this.photoPreviews.response(token, request) }
  sendingMediaResponse(token: string, request: Request): Response { return this.sendingMedia.response(token, request) }
  // Telegram's row menu keeps these apart: "Clear history" leaves the room in the list, "Delete
  // chat" removes it. For me only is this device's hide; for everyone follows iOS performDelete -
  // a private room's history is revoked through the callable and then the room document goes, and a
  // group may only be deleted by the person who created it (firestore.rules), others leave it.
  async deleteChat(chatId: string, forEveryone: boolean): Promise<'done' | 'unconfirmed'> {
    const dialog = this.index.get(chatId)?.summary
    if (this.closed || this.locked || !dialog) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const route = chatDeleteRoute(dialog, forEveryone)
    // B113: cleared on the server for this account, without the mark that keeps a cleared chat listed (history-clears.ts).
    if (route === 'service-clear') return this.historyClears.enqueue({ id: randomUUID(), kind: 'chat-clear', targetId: chatId, seen: seenTop(dialog.top), upTo: null })
    if (route === 'hide') return this.clearForMe(chatId, true)
    // Telegram deletes a private chat as messages.deleteHistory(peer, max_id, revoke): the peer and its dialog stay,
    // the history up to the boundary goes, and the chat leaves the list because it has no last message
    // (ApiWrap::deleteHistory → Data::Session::deleteConversationLocally → History::clear(DeleteChat)). iOS does the
    // same (AppState.deleteDirectChatHistory). The 1:1 document is the dialog - its id is the pair's - so it is kept:
    // deleting it threw the boundary away, and the room came back under the same id without one. The device queue
    // keeps it with its boundary and sends it when it can, connected or not (A4, history-clears.ts).
    if (route === 'direct-delete') return this.historyClears.enqueue({ id: randomUUID(), kind: 'direct-delete', targetId: chatId, seen: seenTop(dialog.top), upTo: null })
    if (this.connection !== 'ready' || !this.reader) throw new Error(tr('계정 연결을 확인해 주세요.'))
    if (dialog.kind === 'group' && dialog.createdBy !== this.profile.uid) throw new Error(tr('그룹은 방장만 삭제할 수 있어요. 그룹 나가기를 사용해 주세요.'))
    try { await this.reader.deleteChatDocument(chatId, this.credentials.signal) }
    catch (error) {
      throw new Error((error as { uncertain?: boolean }).uncertain
        ? tr('삭제 결과를 확인하지 못했습니다. 잠시 후 대화 목록을 확인해 주세요.') : tr('대화를 삭제하지 못했습니다.'))
    }
    return 'done'
  }
  // Telegram's "Clear history" for both sides (ApiWrap::clearHistory → just_clear): the chat stays in the list. The
  // boundary the server wrote is kept so that the emptied room is not taken for a deleted one (HiddenChats.keepsCleared).
  // A4: the boundary is the room's last message as the person saw it when they pressed (Telegram's top_message); the
  // device queue sends it until the server answers (history-clears.ts). What the room shows follows the room document's
  // own boundary (historyRevokedAt), not the answer.
  async clearChatHistory(chatId: string): Promise<'done' | 'unconfirmed'> {
    const dialog = this.index.get(chatId)?.summary
    if (this.closed || this.locked || !dialog) throw new Error(tr('대화를 다시 선택해 주세요.'))
    // B154 §2-2: the official notice chat's clear is its «대화 삭제» — clearMorseChatHistory for this account, and the row
    // goes until the next notice.
    if (dialog.service) return this.deleteChat(chatId, false)
    this.hiddenChats.beginClear(chatId)
    return this.historyClears.enqueue({ id: randomUUID(), kind: 'chat-clear', targetId: chatId, seen: seenTop(dialog.top), upTo: null })
  }
  // B327 «기록 비우기 — 나에게만»: Telegram's «Clear history» without «also for everyone» (ClearHistoryHandler,
  // window/window_peer_menu.cpp:862-880; boxes/delete_messages_box.cpp:157-163) — the row stays, without its messages.
  async clearChatHistoryForMe(chatId: string): Promise<'done' | 'unconfirmed'> { return this.clearForMe(chatId, false) }
  // B327: «나에게만» on every device of this account. It is drawn here at once from the last message the person saw, and
  // goes to the server through the history-clear queue with that message as its boundary (clearMorseHistoryForMe), again
  // until answered; the account's other devices take it from users/{uid}/historyClears. A secret chat stays on this
  // device (its history lives on the two devices; the server refuses it).
  private async clearForMe(chatId: string, removeRow: boolean): Promise<'done' | 'unconfirmed'> {
    const dialog = this.index.get(chatId)?.summary
    if (this.closed || this.locked || !dialog) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const secret = dialog.kind === 'secret'
    await this.hiddenChats.hide(chatId, dialog.top, removeRow, !secret)
    if (this.chatsCurrent && this.pinsCurrent) this.rebuild()
    this.events.changed()
    if (!secret) {
      const upTo = dialog.top && dialog.topMessageId ? { messageId: dialog.topMessageId, createdAtMillis: millisDown(dialog.top) } : null
      void this.historyClears.enqueue({ id: randomUUID(), kind: 'chat-clear-me', targetId: chatId, seen: seenTop(dialog.top), upTo, removeRow }).catch(() => {})
    }
    return 'done'
  }
  // B327 §3-5: a boundary this device kept before the server had one goes there once, as its moment alone.
  private async uploadLocalClears(): Promise<void> {
    for (const pending of this.hiddenChats.pendingUploads()) {
      if (this.closed) return
      if (this.index.get(pending.chatId)?.summary.kind === 'secret') { await this.hiddenChats.markUploaded(pending.chatId); continue }
      try {
        // Marked as gone up when the server answers (the queue's settled), so a run that ends first puts it again.
        await this.historyClears.put({ id: randomUUID(), kind: 'chat-clear-me', targetId: pending.chatId, seen: null,
          upTo: { messageId: null, createdAtMillis: Math.floor(pending.at) }, removeRow: pending.removeRow })
      } catch { return }
    }
  }
  // The newest message of a room at or before what the person saw, after the room's current boundary (A4 §3-1). #906: one kept for this account alone is a
  // message of the room to them, and goes with it: the server clears those up to the same boundary (clearHeldMessages).
  private historyClearSession(credentials: AccountAuthorization): HistoryClearSession {
    return {
      newest: async (chatId, seen, signal, mine) => {
        const reader = new FirestoreReader(credentials)
        try {
          // #571: a discussion that hides what came before is asked for from when this account subscribed, as every list of it is.
          // #1182: and a 1:1 from after its own boundary, or a second deletion of it finds the whole list refused.
          const room = this.index.get(chatId), from = room?.subscribed, line = laterPosition(laterPosition(this.hiddenChats.joinLine(chatId), from?.drawn ? from.at : null), room?.roomCutoff ?? null), upTo = { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'LESS_THAN_OR_EQUAL', value: positionValue({ ...seen, id: '' }) } }
          const docs = await reader.query(`${documents}/chats/${chatId}`, { from: [{ collectionId: 'messages' }],
            where: line ? { compositeFilter: { op: 'AND', filters: [{ fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'GREATER_THAN', value: positionValue(line) } }, upTo] } } : upTo,
            orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }, { field: { fieldPath: '__name__' }, direction: 'DESCENDING' }], limit: { value: 1 } }, signal)
          const doc = docs[0], own = await this.held.newest(reader, chatId, seen, signal)
          const written = doc ? timestamp(doc.fields?.createdAt?.timestampValue, childId(doc.name, `${documents}/chats/${chatId}/messages`)) : null
          const at = own && (!written || comparePosition(own, written) > 0) ? own : written
          if (!at) return null
          // A clear for me looks past this account's own boundary, which it has drawn already; the server keeps the later.
          return !mine && withinCutoff(at, this.index.get(chatId)?.cutoff) ? null : { id: at.id, seconds: at.seconds, nanoseconds: at.nanoseconds }
        } finally { reader.close() }
      },
      call: (name, data, signal) => callMorseFunction(credentials, name, data, AbortSignal.any([signal, AbortSignal.timeout(65000)])),
      inquiryRoom: async (inquiryId, signal) => {
        const reader = new FirestoreReader(credentials)
        try {
          const doc = await reader.getDocument(`${documents}/channelInquiries/${inquiryId}`, signal)
          return doc ? inquiryRoomNow(doc) : null
        } finally { reader.close() }
      },
      inquiryNewest: async (inquiryId, at, signal) => {
        const reader = new FirestoreReader(credentials), room = `${documents}/channelInquiries/${inquiryId}`
        try {
          const [doc] = await reader.query(room, { from: [{ collectionId: 'messages' }],
            where: { fieldFilter: { field: { fieldPath: 'createdAt' }, op: 'LESS_THAN_OR_EQUAL', value: positionValue({ ...at, id: '' }) } },
            orderBy: [{ field: { fieldPath: 'createdAt' }, direction: 'DESCENDING' }], limit: { value: 1 } }, signal)
          return doc ? timestamp(doc.fields?.createdAt?.timestampValue, childId(doc.name, `${room}/messages`)) : null
        } finally { reader.close() }
      },
      inquiryLater: async (inquiryId, clearedTo, signal) => {
        const reader = new FirestoreReader(credentials)
        try { return inquiryHasLater(await reader.query(`${documents}/channelInquiries/${inquiryId}`, inquiryLaterQuery(clearedTo), signal), serverNow()) } finally { reader.close() }
      },
      deleteInquiryRoom: async (inquiryId, version, signal) => {
        const reader = new FirestoreReader(credentials)
        try { await reader.deleteInquiryRoom(inquiryId, version, signal) } finally { reader.close() }
      }
    }
  }
  // Posts of a channel on screen in the channel section or the channel tab feed (MorseChannelPostReadMarks.noteSeen):
  // the channel's read mark moves to the furthest of them, once this account is in the channel's discussion room.
  channelPostsSeen(channelId: string, ids: string[]): void {
    if (this.closed || this.locked || this.connection !== 'ready' || !this.reader || !ids.length) return
    // #818: or, told of its posts from the channel, a subscriber outside the room — the mark takes the phones' banners down.
    const joined = this.channelNewPosts.follows(channelId) || [...this.index.values()].some(value => value.summary.discussion && value.summary.channelId === channelId)
    const posts = [...this.channels.posts.seenPosts(channelId, ids), ...this.channelHome.seenPosts(channelId, ids)]
    this.channelReadMarks.seen(channelId, posts, joined)
  }
  // reactionUpdated from the socket: the open room shows the message's new reactions at once (contract §3). The list's
  // unseen-reaction badge still comes with the room document.
  reactionUpdated(raw: unknown): void {
    if (this.closed || this.locked) return
    try {
      const body = object(raw), map = object(body.reactions), version = Number(body.reactionVersion), messageId = identifier(body.messageId)
      if (typeof body.inquiryId === 'string' && body.inquiryId) this.channelInquiries.reactionUpdated(inquiryIdentifier(body.inquiryId), messageId, map, version)
      else if (typeof body.chatId === 'string' && this.selected?.dialog.summary.id === body.chatId) this.selected.reactionUpdated(messageId, map, version)
    } catch { /* Not an event this account can read; the document brings the same state. */ }
  }
  // gaps-4 #14: who has read one's own group message, from the room this account already follows — its read positions and
  // its members' names as the room has them (a discussion's owner under the room's name, a withdrawn one left out); nothing
  // new is read. tdesktop's WhoReadExists (api_who_reacted.cpp:728-783) decides whether it is asked at all (shared/read-by.ts).
  // #87 (contracts/read-times.md §2): and when each read it — the room's readTimes listed once as the list opens (≤ 50
  // documents, never listened to), not when this account hides its own read time (§4-2, Telegram's both ways). The names
  // stand alone when the times cannot be read (a server before 1-05 has none: «time not known»).
  async messageReaders(chatId: string, messageId: string): Promise<{ uid: string; name: string; readAt?: number | null }[]> {
    const dialog = this.index.get(chatId), history = this.selected
    if (this.closed || this.locked || !dialog || dialog.summary.kind !== 'group' || history?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const message = history.snapshot.messages.find(item => item.id === messageId)
    const summary = dialog.summary
    if (!message || message.senderId !== this.profile.uid || !message.serverConfirmed ||
      !readByShown({ kind: summary.kind, participants: summary.participantUids.length }, true, positionMilliseconds(message.position), Date.now())) return []
    const target = readCursor(message.position)
    const readers = messageReaders(summary.readPositions, summary.participantUids, this.profile.uid, summary.withdrawnUids ?? [], target)
      .map(uid => ({ uid, name: dialog.participantNames[uid] || tr('멤버') }))
    if (!readers.length) return readers
    const times = await this.readTimes(chatId, target).catch(() => null)
    if (this.closed || this.locked) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return times ? readers.map(reader => ({ ...reader, readAt: times.get(reader.uid) ?? null })) : readers
  }
  private async readTimes(chatId: string, target: import('../../shared/read-receipts').ReadCursor): Promise<Map<string, number | null> | null> {
    const reader = this.reader
    if (!serverDoes.readTimes || !reader) return null
    const signal = AbortSignal.any([this.credentials.signal, AbortSignal.timeout(15000)])
    const me = await reader.getDocument(`${documents}/users/${this.profile.uid}`, signal)
    const privacy = mapField((me?.fields ?? {}) as Record<string, WireObject>, 'privacy')
    if (hideReadTimeOf(privacy.hideReadTime === undefined ? undefined : boolField(privacy, 'hideReadTime'))) return null
    const docs = await reader.query(`${documents}/chats/${chatId}`, { from: [{ collectionId: 'readTimes' }], limit: { value: readByMaxMembers } }, signal)
    const now = Date.now(), times = new Map<string, number | null>()
    const parent = `${documents}/chats/${chatId}/readTimes`
    for (const doc of docs) { try { times.set(childId(doc.name, parent), readTimeOf(readMovesOf(doc), target, now)) } catch { /* Not a member's record. */ } }
    return times
  }
  // AppState.markReactionSeen: the open chat's unseen reaction is cleared here at once and acknowledged with its
  // version, so a newer reaction that arrives meanwhile is not cleared by it. Only once the window has shown it: the
  // renderer asks when the reacted message's bubble is on screen in the focused window (visible-read.ts), as tdesktop
  // reads a reaction only when its place is painted in the visible area while the window is marking as read
  // (history_inner_widget.cpp:1518-1528, :1549 → ApiWrap::markContentsRead; mainwindow.cpp:597-606) — not when the chat
  // is chosen, nor when an account whose chat was left open becomes the active one behind other windows.
  markReactionVisible(chatId: string, messageId: string): boolean {
    const raw = this.chatRows.get(`${documents}/chats/${chatId}`)
    const unseen = raw ? decodeDialog(raw, this.profile.uid).summary.unseenReaction : undefined
    if (!reactionSeenAllowed({ closed: this.closed, locked: this.locked, ready: this.status === 'ready', canRead: this.events.canRead(),
      selectedChatId: this.selected?.dialog.summary.id, chatId, unseenMessageId: unseen?.messageId, shownMessageId: messageId })) return false
    return this.acknowledgeReaction(messageId)
  }
  private acknowledgeReaction(shown: string): boolean {
    const chatId = this.selected?.dialog.summary.id
    const current = chatId ? this.index.get(chatId)?.summary : undefined
    const raw = current && this.chatRows.get(`${documents}/chats/${current.id}`)
    const unseen = raw ? decodeDialog(raw, this.profile.uid).summary.unseenReaction : undefined
    if (this.closed || this.locked || !chatId || !unseen || unseen.messageId !== shown) return false
    const token = `${unseen.messageId}:${unseen.reactionVersion}`
    if (this.seenReactions.get(chatId) === token) return false
    this.seenReactions.set(chatId, token)
    if (current) delete current.unseenReaction
    this.events.changed()
    void callMorseFunction(this.credentials, 'markMorseReactionSeen', { chatId, messageId: unseen.messageId, reactionVersion: unseen.reactionVersion, expectedUid: this.profile.uid },
      this.credentials.signal).catch(() => {
      if (this.seenReactions.get(chatId) !== token) return
      this.seenReactions.delete(chatId)
      if (!this.closed && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() }
    })
    return true
  }
  // ChannelService.loadLikers: my contacts are named from the list here; everyone else through resolveUsersByUids.
  async openPostLikers(request: PostLikersRequest): Promise<'done'> {
    const uids = this.channels.posts.likerUids(request.channelId, request.postId), voice = channelVoiceOf(this.channels.currentDocument(request.channelId))
    if (this.closed || this.locked || !uids || !voice) throw new Error(tr('게시물을 다시 선택해 주세요.'))
    const contacts = new Map((this.contacts.snapshot.items ?? []).map(item => [item.uid, item]))
    const state: NonNullable<typeof this.likers> = { ...request, status: 'loading', partial: false, message: '', items: [] }
    this.likers = state; this.events.changed()
    const known = new Map<string, { name: string; handle: string; private: boolean; photoURL: string | null }>()
    for (const uid of uids) {
      // #447: the owner is the channel (postLikers), and their own profile is not asked for.
      if (uid === voice.ownerId) known.set(uid, { name: voice.name, handle: '', private: false, photoURL: null })
      else if (uid === this.profile.uid) known.set(uid, { name: tr('나'), handle: '', private: false, photoURL: null })
      else if (contacts.has(uid)) known.set(uid, { name: contacts.get(uid)!.displayName, handle: '', private: false, photoURL: null })
    }
    const unknown = uids.filter(uid => uid !== voice.ownerId && (!known.has(uid) || uid !== this.profile.uid))
    for (let start = 0; start < unknown.length; start += 100) {
      try {
        const result = await callMorseFunction(this.credentials, 'resolveUsersByUids', { uids: unknown.slice(start, start + 100) }, this.credentials.signal)
        for (const raw of Array.isArray(result.users) ? result.users : []) {
          const user = raw as Record<string, unknown>, uid = typeof user.uid === 'string' ? user.uid : ''
          if (!uid) continue
          const contact = contacts.has(uid), userId = typeof user.userId === 'string' ? user.userId : ''
          const name = contact ? known.get(uid)!.name : (typeof user.displayName === 'string' && user.displayName.trim()) || 'Morse'
          const hidden = user.isPrivate === true && !contact && uid !== this.profile.uid
          known.set(uid, { name: hidden ? tr('비공개 사용자') : cutWhole(name, 50), handle: uid === this.profile.uid || this.contacts.showsId(uid) ? userId || this.contacts.shownId(uid) : '••••••', private: hidden,
            photoURL: hidden ? null : typeof user.photoURL === 'string' && user.photoURL ? user.photoURL.slice(0, 2000) : null })
        }
      } catch { state.partial = true }
    }
    if (this.likers !== state) return 'done'
    state.items = uids.flatMap(uid => { const item = known.get(uid); return item ? [{ uid, name: item.name, handle: item.handle, private: item.private, ...(uid === voice.ownerId ? { channel: true as const } : {}), photoURL: item.photoURL }] : [] })
    state.partial ||= state.items.length < uids.length
    state.status = 'ready'; this.events.changed()
    return 'done'
  }
  closePostLikers(requestId: string): void { if (this.likers?.requestId === requestId) { this.likers = null; this.events.changed() } }
  postLikers(): PostLikersSnapshot | null {
    const value = this.likers
    return this.closed || this.locked || !value ? null : { ...value, items: value.items.map(({ photoURL, ...item }) => item.channel
      ? { ...item, name: channelVoiceOf(this.channels.currentDocument(value.channelId))?.name ?? item.name, photo: this.channels.avatars.snapshot(value.channelId) }
      : { ...item, photo: this.channelPeople.image(item.uid, photoURL) }) }
  }
  // B210: this account's favourite and recent stickers are the server's lists (StickerLibrary, users/{uid}/stickerPrefs);
  // their stickers are the server's copies, served on __sticker.
  stickers(): StickerItem[] | null { return this.closed || this.locked ? null : this.stickerLibrary.faved() }
  recentStickers(): StickerItem[] | null { return this.closed || this.locked ? null : this.stickerLibrary.recent() }
  private stickerGuard(): void { if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.')) }
  // A favourite from bytes (the editor's «즐겨찾기», a dropped picture): registered as a sticker document, then faved.
  async addSticker(bytes: Uint8Array): Promise<{ id: string; full: number | null }> {
    this.stickerGuard()
    const { id, full } = await this.stickerLibrary.faveBytes(stickerToSend(bytes))
    return { id, full }
  }
  // A sticker message to the favourites (tdesktop history_view_context_menu.cpp:480-489 → Api::ToggleFavedSticker): one
  // sent as a reference names its document; an older one is registered from its bytes.
  async faveStickerMessage(chatId: string, messageId: string, version: string): Promise<number | null> {
    this.stickerGuard()
    const known = this.selected?.dialog.summary.id === chatId ? this.selected.actionMessage(messageId, version)?.sticker : undefined
    // Review 11-21 22:2x T2: the message's bytes that could not come (offline, 60 s, the account changed) say the sticker's words.
    const bytes = async (): Promise<Uint8Array> => {
      try { return new Uint8Array(await this.stickerMessageBytes(chatId, messageId, version, AbortSignal.timeout(60000))) }
      catch (error) { throw stickerWords(error, tr('스티커를 불러오지 못했습니다.')) }
    }
    return known ? this.stickerLibrary.fave(known, false, bytes) : (await this.stickerLibrary.faveBytes(await bytes())).full
  }
  // B208: whether a sticker message is one of this account's favourites, for its menu's «Add to Favorites» /
  // «Remove from Favorites» (tdesktop history_view_context_menu.cpp:480-489, isFaved by the document).
  async stickerMessageFavourite(chatId: string, messageId: string, version: string): Promise<{ id: string; favourite: boolean }> {
    this.stickerGuard()
    const known = this.selected?.dialog.summary.id === chatId ? this.selected.actionMessage(messageId, version)?.sticker : undefined
    const key = `${chatId}/${messageId}/${version}`
    let id = known?.id ?? this.stickerMessageIds.get(key)
    if (!id) {
      const bytes = await this.stickerMessageBytes(chatId, messageId, version, AbortSignal.timeout(60000))
      id = createHash('sha256').update(bytes).digest('hex'); bytes.fill(0)
      if (this.stickerMessageIds.size >= 500) this.stickerMessageIds.delete(this.stickerMessageIds.keys().next().value!)
      this.stickerMessageIds.set(key, id)
    }
    return { id, favourite: this.stickerLibrary.isFaved(id) }
  }
  // A recent sticker to the favourites (tdesktop's menu on a Recents sticker, stickers_list_widget.cpp:2675-2682).
  async faveSticker(id: string): Promise<number | null> {
    this.stickerGuard()
    const kind = this.stickerLibrary.kindOf(id)
    if (!kind) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return this.stickerLibrary.fave({ id, kind })
  }
  async removeSticker(id: string): Promise<'done'> {
    this.stickerGuard()
    const kind = this.stickerLibrary.kindOf(id)
    if (!kind) throw new Error(tr('즐겨찾기를 다시 확인해 주세요.'))
    await this.stickerLibrary.fave({ id, kind }, true)
    return 'done'
  }
  // tdesktop «Remove from Recent» (stickers_list_widget.cpp:2690 → Api::ToggleRecentSticker, saveRecentSticker unsave).
  async removeRecentSticker(id: string): Promise<'done'> {
    this.stickerGuard()
    const kind = this.stickerLibrary.kindOf(id)
    if (!kind) throw new Error(tr('최근 스티커를 다시 확인해 주세요.'))
    await this.stickerLibrary.unrecent({ id, kind })
    return 'done'
  }
  // Telegram StickerPackScreen: the set of a tapped sticker, the installed sets, and their stickers.
  stickerPackSnapshot() { return this.closed ? null : this.stickerPacks.snapshot() }
  installedStickerPacks() { return this.closed ? null : this.stickerPacks.installedPacks() }
  async openStickerPack(chatId: string, messageId: string, version: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    const known = this.selected?.dialog.summary.id === chatId ? this.selected.actionMessage(messageId, version)?.sticker : undefined
    await this.stickerPacks.open(chatId, messageId, version, known)
  }
  closeStickerPack(): void { if (!this.closed) this.stickerPacks.closeSheet() }
  async installStickerPack(setId: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    await this.stickerPacks.install(setId)
  }
  async uninstallStickerPack(setId: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    await this.stickerPacks.uninstall(setId)
  }
  // B208 (tdesktop's sticker panel and set box): a set opened from the panel, a sticker taken out of an own set, an
  // own set deleted, and a set's sticker kept in this device's favourites.
  async openStickerPackById(setId: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    await this.stickerPacks.openPack(setId)
  }
  // Review 11-23 11:24 (contracts/sticker-pack-link.md §2): the shown pack's link, or its share words.
  stickerPackLink(setId: string, kind: 'text' | 'link'): string {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    const pack = this.stickerPacks.shownPack(setId)
    return kind === 'link' ? stickerPackLinkURL(pack.id) : stickerPackShareText(pack.title, pack.id)
  }
  async removeFromStickerPack(setId: string, itemId: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    await this.stickerPacks.removeFromPack(setId, itemId)
  }
  async deleteStickerPack(setId: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    await this.stickerPacks.deletePack(setId)
  }
  // A set's sticker to the favourites by its document (the server copies every set's stickers, morse-sticker-files.js
  // onStickerSetWritten); one it has no copy of yet is registered from the set's bytes.
  async savePackSticker(setId: string, itemId: string): Promise<number | null> {
    this.stickerGuard()
    const kind = this.stickerPacks.itemKind(setId, itemId)
    if (!kind) throw new Error(tr('스티커팩을 다시 열어 주세요.'))
    return this.stickerLibrary.fave({ id: itemId, kind }, false, () => this.stickerPacks.packStickerBytes(setId, itemId))
  }
  // MediaEditorScreen StickerAction: a new set, or a sticker added to a set this account made.
  async ownedStickerPacks() {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    return this.stickerPacks.ownedPacks()
  }
  async createStickerPack(title: string) {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    return this.stickerPacks.createPack(title)
  }
  async addStickerToPack(setId: string, bytes: Uint8Array, still?: Uint8Array) {
    if (this.closed || this.locked) throw new Error(tr('계정이 변경되었습니다.'))
    // Review 11-21 22:2x T1: a pack's new sticker offline or the account changed — the upload's words.
    return this.stickerPacks.addToPack(setId, stickerToSend(bytes), still).catch(error => { throw stickerWords(error, tr('파일을 올리지 못했습니다.')) })
  }
  async addStickerStill(setId: string, itemId: string, still: Uint8Array): Promise<void> {
    if (!this.closed && !this.locked) await this.stickerPacks.addStill(setId, itemId, still)
  }
  // B195: a sticker the server holds a copy of goes as a reference to it — stickerId, stickerKind and the set it came
  // from, no bytes (tdesktop SendExistingDocument → MTP_inputMediaDocument, api_sending.cpp:701-716); the server puts it
  // in this account's Recents (incrementSticker, :724). One it has no copy of yet goes by its bytes, as before. A set's
  // sticker is never kept in the favourites by being sent.
  async sendPackSticker(chatId: string, id: string, setId: string, itemId: string, reply: ReplyBinding | null, silent = false): Promise<void> {
    if (this.closed || this.locked || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const kind = this.stickerPacks.itemKind(setId, itemId)
    if (kind && await this.stickerLibrary.route(itemId) === 'reference') {
      return this.drawingSticker(id, { url: stickerPackItemURL(setId, itemId), video: kind === 'mp4' }, () => this.sendStickerReference(chatId, id, { id: itemId, kind, setId }, reply, silent))
    }
    const bytes = new Uint8Array(await this.stickerPacks.itemBytes(setId, itemId))
    const bytesKind = stickerKind(bytes)
    if (!bytesKind) throw new Error(tr('스티커를 불러오지 못했습니다.'))
    await this.drawingSticker(id, { url: stickerPackItemURL(setId, itemId), video: bytesKind === 'mp4' }, () => this.sendStickerBytes(chatId, id, { kind: bytesKind, data: bytes }, reply, silent))
  }
  // B264: the picture a sticker is sent from is noted before it is queued — the sending row is drawn from the first
  // snapshot on — and dropped if it was not queued.
  private async drawingSticker<T>(messageId: string, draw: StickerDraw, send: () => Promise<T>): Promise<T> {
    this.sendingMedia.noteSticker(messageId, draw)
    try { return await send() }
    catch (error) { this.sendingMedia.forget(messageId); throw error }
  }
  // The same sticker sent into a 1:1 inquiry room, from the favourites or recents or from an installed set.
  async sendInquirySticker(request: import('../../shared/channel-inquiries').InquiryTargetRequest, stickerId: string): Promise<'queued'> {
    this.stickerGuard()
    const kind = this.stickerLibrary.kindOf(stickerId)
    if (!kind) throw new Error(tr('스티커를 찾지 못했습니다. 스티커 판에서 다시 골라 주세요.'))
    const draw = { url: stickerLibraryURL(stickerId), video: kind === 'mp4' }
    if (await this.stickerLibrary.route(stickerId, true) === 'reference') return this.drawingSticker(request.messageId, draw, () => this.channelInquiries.sendStickerReference(request, { id: stickerId, kind }))
    const bytes = await this.stickerLibrary.bytes({ id: stickerId, kind })
    return this.drawingSticker(request.messageId, draw, () => this.channelInquiries.sendSticker(request, { extension: kind, bytes }))
  }
  async sendInquiryPackSticker(request: import('../../shared/channel-inquiries').InquiryTargetRequest, setId: string, itemId: string): Promise<'queued'> {
    this.stickerGuard()
    const kind = this.stickerPacks.itemKind(setId, itemId)
    if (kind && await this.stickerLibrary.route(itemId) === 'reference') {
      return this.drawingSticker(request.messageId, { url: stickerPackItemURL(setId, itemId), video: kind === 'mp4' }, () => this.channelInquiries.sendStickerReference(request, { id: itemId, kind, setId }))
    }
    const bytes = await this.stickerPacks.itemBytes(setId, itemId)
    const bytesKind = stickerKind(bytes)
    if (!bytesKind) throw new Error(tr('스티커를 불러오지 못했습니다.'))
    return this.drawingSticker(request.messageId, { url: stickerPackItemURL(setId, itemId), video: bytesKind === 'mp4' }, () => this.channelInquiries.sendSticker(request, { extension: bytesKind, bytes: Buffer.from(bytes) }))
  }
  stickerPackResponse(setId: string, itemId: string, request: Request): Promise<Response> { return this.stickerPacks.response(setId, itemId, request) }
  stickerPackThumbResponse(setId: string, itemId: string, request: Request): Promise<Response> { return this.stickerPacks.thumbResponse(setId, itemId, request) }
  async stickerResponse(id: string, request: Request): Promise<Response> {
    if (this.closed || this.locked || !/^[a-f0-9]{64}$/.test(id)) return new Response(null, { status: 403 })
    return this.stickerLibrary.response(id, request)
  }
  // A favourite or recent sticker: by reference when the server has its copy (it always has: the lists name only
  // registered documents), otherwise by its bytes.
  // Review 11:4x S1: `silent` — «무음 전송» from the sticker's menu (tdesktop SendOptions.silent).
  async sendSticker(chatId: string, id: string, stickerId: string, reply: ReplyBinding | null, silent = false): Promise<void> {
    if (this.closed || this.locked || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const kind = this.stickerLibrary.kindOf(stickerId)
    if (!kind) throw new Error(tr('스티커를 찾지 못했습니다. 스티커 판에서 다시 골라 주세요.'))
    const draw = { url: stickerLibraryURL(stickerId), video: kind === 'mp4' }
    if (await this.stickerLibrary.route(stickerId, true) === 'reference') {
      return this.drawingSticker(id, draw, () => this.sendStickerReference(chatId, id, { id: stickerId, kind }, reply, silent))
    }
    const data = await this.stickerLibrary.bytes({ id: stickerId, kind })
    await this.drawingSticker(id, draw, () => this.sendStickerBytes(chatId, id, { kind, data }, reply, silent))
  }
  private async sendStickerReference(chatId: string, id: string, sticker: { id: string; kind: StickerKind; setId?: string }, reply: ReplyBinding | null, silent: boolean): Promise<void> {
    await this.delivery.enqueueStickerReference(chatId, id, sticker, reply, () => {
      if (this.closed || this.locked || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
      if (reply) this.draftReply.validate(chatId, reply)
    }, silent)
    await this.draftReply.refresh(chatId)
  }
  private async sendStickerBytes(chatId: string, id: string, source: { kind: StickerKind; data: Uint8Array }, reply: ReplyBinding | null, silent: boolean): Promise<void> {
    await this.delivery.enqueueSticker(chatId, id, createHash('sha256').update(source.data).digest('hex'), reply, () => {
      if (this.closed || this.locked || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
      if (reply) this.draftReply.validate(chatId, reply)
    }, source, silent)
    await this.draftReply.refresh(chatId)
  }
  // B246: the bytes of a refused reference, found from what it names — the set's own file when it names a set (it stays
  // while the server's copy is missing), else the server's copy (there when the switch was off). Null: none to be had.
  async stickerReferenceBytes(ref: { id: string; kind: StickerKind; setId?: string }): Promise<Uint8Array | null> {
    if (ref.setId) { try { return new Uint8Array(await this.stickerPacks.setItemBytes(ref.setId, ref.id)) } catch { /* the server copy next */ } }
    try { return new Uint8Array(await this.stickerLibrary.bytes({ id: ref.id, kind: ref.kind })) } catch { return null }
  }
  // B195·B246 (contracts/B195-B210-stickers.md «다시 보내는 id», 22:4x): the server refused a queued reference —
  // STICKER_NOT_FOUND (no copy) or STICKER_REFERENCE_OFF (the switch is off) — and wrote nothing for it, so the same
  // message goes again by its bytes under the same id, where it stands in the queue. Without bytes it stays refused.
  private async stickerReferenceRefused(chatId: string, id: string, reason: string, ref: { id: string; kind: StickerKind; setId?: string }): Promise<void> {
    if (reason === 'STICKER_REFERENCE_OFF') this.stickerLibrary.referenceSendRefused()
    if (this.closed) return
    const bytes = await this.stickerReferenceBytes(ref)
    if (!bytes || stickerKind(bytes) !== ref.kind) return
    await this.delivery.stickerReferenceToBytes(chatId, id, { kind: ref.kind, data: bytes })
  }
  contactsSnapshot() {
    const value = this.contacts.snapshot
    return { ...value, items: value.items.map(item => ({ ...item, ...this.contactFlags.get(item.uid) })) }
  }
  async setContactFlags(uid: string, patch: { favorite?: boolean; archived?: boolean }): Promise<'done'> {
    if (this.closed || this.locked || !this.contacts.has(uid)) throw new Error(tr('연락처를 다시 선택해 주세요.'))
    await this.contactFlags.set(uid, patch)
    return 'done'
  }
  async setChatFlags(chatId: string, patch: { muted?: boolean; archived?: boolean; category?: string | null; muteFor?: number; silent?: boolean }): Promise<'done'> {
    if (this.closed || this.locked || !this.index.has(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    if (patch.archived && this.index.get(chatId)!.summary.service) throw new Error(tr('공식 알림 대화는 보관할 수 없어요.'))
    const forum = this.index.get(chatId)!.summary.forum
    if (patch.category && !forum?.categories.some(category => category.id === patch.category)) throw new Error(tr('카테고리를 다시 선택해 주세요.'))
    const { muteFor, ...flags } = patch, silent = patch.silent, muteUntil = patch.muted ? muteUntilFor(muteFor, Date.now() / 1000) : undefined
    // #172: the person's own archive or mute choice ends the server's auto-archive mark on this device.
    if (patch.archived !== undefined || patch.muted !== undefined) this.autoArchived.delete(chatId)
    // gaps-3 #10: the chat's own sound off shows at once and is kept here (review 11-30 18:0x ③; a write this device could not
    // keep puts it back, ChatFlags.set); the document carries it to the other devices.
    const before = this.choiceBefore(chatId)
    if (Object.keys(flags).length) await this.chatFlags.set(chatId, { ...flags, ...(muteFor !== undefined && muteUntil !== undefined ? { mutedUntil: muteUntil } : {}) })
    const changed = [...(patch.archived !== undefined ? ['archived' as const] : []), ...(patch.muted !== undefined ? ['muted' as const] : []), ...(silent !== undefined ? ['sound' as const] : [])]
    if (changed.length) this.syncDialogPreference(chatId, changed, { before, ...(muteUntil !== undefined ? { muteUntil } : {}), ...(silent !== undefined ? { silent } : {}) })
    return 'done'
  }
  private flagsChanged(): void { if (!this.closed && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() } }
  // The open history's copy, for a row whose message expired (B163 ④): only with its newest page read.
  private openRowSource(chatId: string): Parameters<typeof expiredTop>[3] {
    const history = this.selected
    if (!history || history.dialog.summary.id !== chatId) return null
    const snapshot = history.snapshot, messages = snapshot.messages.filter(message => !message.held)
    return { messages, newerAvailable: snapshot.newerAvailable, ready: snapshot.status === 'ready', preview: index => messageListPreview(messages[index]!),
      mine: index => messages[index]!.senderId === this.profile.uid, sender: index => rowSender(messages[index]!) }
  }
  // One timer for the account: the list is drawn again just after the soonest row's message expires — a second after,
  // so the open history has dropped it from its own copy first (history-reader.ts publish).
  private scheduleRowExpiry(at: number): void {
    if (this.rowExpiryTimer) clearTimeout(this.rowExpiryTimer)
    this.rowExpiryTimer = null
    if (this.closed || !Number.isFinite(at)) return
    this.rowExpiryTimer = setTimeout(() => {
      this.rowExpiryTimer = null
      if (!this.closed && this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() }
    }, Math.min(2147483647, Math.max(1000, at - serverNow() + 1000)))
  }
  private unarchiveNotices(chatId: string): void {
    if (this.closed || this.locked || this.unarchivedNotices.has(chatId)) return
    this.unarchivedNotices.add(chatId)
    const before = this.choiceBefore(chatId)
    void this.chatFlags.set(chatId, { archived: false }).then(() => this.syncDialogPreference(chatId, ['archived'], { before })).catch(() => {})
  }
  // Only the channel's owner posts or removes its stories (firestore.rules isChannelOwner).
  // B408 S2: whether this account owns or administers a channel, from the channel document it holds.
  channelStoryRole(channelId: string): 'owner' | 'admin' | null {
    const doc = this.closed ? null : this.channels.currentDocument(channelId)
    if (!doc) return null
    if (doc.fields.ownerId?.stringValue === this.profile.uid) return 'owner'
    // #564: a channel that does not name its owner has no list of admins; my own place among them, which the open channel reads, says it.
    if (doc.fields.adminIds === undefined) return this.channels.posts.administers(channelId) ? 'admin' : null
    const admins = (doc.fields.adminIds as { arrayValue?: { values?: { stringValue?: unknown }[] } } | undefined)?.arrayValue?.values ?? []
    return admins.some(value => value.stringValue === this.profile.uid) ? 'admin' : null
  }
  // #1178: whether I wrote this post of a channel that names nobody. A menu waits for it a second at most.
  async wroteChannelPost(channelId: string, postId: string): Promise<boolean> {
    const reader = this.reader
    if (this.closed || this.locked || !reader) return false
    const signal = AbortSignal.any([this.credentials.signal, AbortSignal.timeout(1000)])
    return ownChannels(this.profile.uid).writes(`${documents}/channels/${channelId}/posts/${postId}`, this.channels.posts.administers(channelId), path => reader.getDocument(path, signal)).catch(() => false)
  }
  ownsChannel(channelId: string): boolean {
    return !this.closed && this.channels.currentDocument(channelId)?.fields.ownerId?.stringValue === this.profile.uid
  }
  // The mute this device chose also goes to the account's own dialog preference document
  // (users/{uid}/settings/dialog_{chatId}, the one iOS and Android write), so the push functions stop
  // notifying this account on every device. The local choice stays the list's truth; a write that did not get
  // there goes again when the line is back (#668), and the shared room document is never written.
  // Backlog #82: only what this device changed is written (dialog-preference-write.ts updateMask) — isMuted and muteUntil
  // with a mute change, isArchived with an archive change; a phone's muteUntil, sound and showPreviews stay otherwise.
  // backlog #255 (contracts/secret-chat-local-only.md): a secret chat, by its kind or its id (secret2_<session>).
  secretChat(chatId: string): boolean { return secretChatIdPattern.test(chatId) || this.index.get(chatId)?.summary.kind === 'secret' }
  private choiceBefore(chatId: string): ChoiceBefore {
    if (!this.chatFlags.known) return {}
    const flags = this.chatFlags.current(chatId)
    return { archived: flags.archived ? 1 : 0, muted: flags.muted ? flags.mutedUntil || muteForever : 0, sound: flags.silent ? 1 : 0 }
  }
  private syncDialogPreference(chatId: string, changed: readonly DialogPreferenceChange[], extra: { muteUntil?: number; silent?: boolean; before?: ChoiceBefore } = {}): void {
    // backlog #255: a secret chat's mute and archive stay on this device (chatFlags) — never the account's documents.
    if (this.secretChat(chatId)) return
    if (!this.closed && !this.locked) this.dialogPreferenceSends.send(chatId, changed, extra)
  }
  // AppState.setGroupForumEnabled / createGroupCategory: only the group's creator changes its topics, and the
  // room document carries isForumEnabled, forumCategories and generalForumCategoryId.
  async setGroupForum(chatId: string, enabled: boolean): Promise<'done'> {
    const reader = this.forumOwner(chatId)
    const fields: Record<string, WireObject> = enabled
      ? { isForumEnabled: { booleanValue: true }, forumCategories: forumCategoriesValue([{ id: generalCategoryId, name: tr('일반', [], 'category'), icon: 'number', sortOrder: 0, isGeneral: true }]), generalForumCategoryId: { stringValue: generalCategoryId } }
      : { isForumEnabled: { booleanValue: false } }
    await reader.updateChatFields(chatId, fields, ['isForumEnabled', 'forumCategories', 'generalForumCategoryId'], this.credentials.signal)
    if (!enabled) await this.chatFlags.set(chatId, { category: null }).catch(() => {})
    return 'done'
  }
  async addForumCategory(chatId: string, name: string): Promise<'done'> {
    const reader = this.forumOwner(chatId), forum = this.index.get(chatId)!.summary.forum
    if (!forum) throw new Error(tr('카테고리를 먼저 켜 주세요.'))
    const categories = [...forum.categories, { id: crypto.randomUUID().toUpperCase(), name, icon: 'number', sortOrder: forum.categories.length, isGeneral: false }]
    await reader.updateChatFields(chatId, { forumCategories: forumCategoriesValue(categories) }, ['forumCategories'], this.credentials.signal)
    return 'done'
  }
  // EditForumTopicBox → messages.editForumTopic with the title: the room's topic list is written again with the one
  // topic renamed. The general topic keeps its place and its flag; only its name changes, as in Telegram.
  async renameForumCategory(chatId: string, categoryId: string, name: string): Promise<'done'> {
    const reader = this.forumOwner(chatId), forum = this.index.get(chatId)!.summary.forum
    if (!forum?.categories.some(value => value.id === categoryId)) throw new Error(tr('이미 삭제된 카테고리입니다.'))
    if (forum.categories.find(value => value.id === categoryId)!.name === name) return 'done'
    const categories = forum.categories.map(value => value.id === categoryId ? { ...value, name } : value)
    await reader.updateChatFields(chatId, { forumCategories: forumCategoriesValue(categories) }, ['forumCategories'], this.credentials.signal)
    return 'done'
  }
  // Telegram's «Delete topic» (Window::PeerMenuDeleteTopicWithConfirmation): the box closes at once and the deletion
  // goes on by itself (TopicDeletions); the general topic cannot be deleted.
  async deleteForumCategory(chatId: string, categoryId: string): Promise<'done'> {
    const forum = (this.forumOwner(chatId), this.index.get(chatId)!.summary.forum)
    const category = forum?.categories.find(value => value.id === categoryId)
    if (!forum || !category) throw new Error(tr('이미 삭제된 카테고리입니다.'))
    if (category.isGeneral || category.id === forum.generalId) throw new Error(tr('일반 카테고리는 삭제할 수 없어요.'))
    this.topicDeletions.start(chatId, categoryId)
    return 'done'
  }
  // One attempt: the messages go first, so an attempt cut short leaves the topic to be deleted by the next one, then
  // the topic leaves the list, and what was sent to it meanwhile goes after it.
  private async deleteTopic(chatId: string, categoryId: string, stop: AbortSignal): Promise<void> {
    const reader = this.reader, summary = this.index.get(chatId)?.summary
    if (this.closed || this.locked || this.connection !== 'ready' || !reader || !summary) throw new Error(tr('계정 연결을 확인해 주세요.'))
    if (summary.kind !== 'group' || summary.createdBy !== this.profile.uid || summary.discussion) throw new TopicDeletionStop(tr('방장만 카테고리를 바꿀 수 있어요.'))
    const signal = AbortSignal.any([this.credentials.signal, stop])
    const alive = (): void => { if (this.closed || this.locked || signal.aborted || this.reader !== reader) throw new Error(tr('계정 연결을 확인해 주세요.')) }
    const messages = {
      page: (limit: number) => reader.query(`${documents}/chats/${chatId}`, { from: [{ collectionId: 'messages' }],
        where: { fieldFilter: { field: { fieldPath: 'categoryId' }, op: 'EQUAL', value: { stringValue: categoryId } } }, limit: { value: limit } }, signal).catch(error => {
        // #477: the owner came in later and the rules hold their line: a topic's messages from before it are not theirs to read, and asking again says the same.
        if (beforeMyLine(this.index.get(chatId), error)) throw new TopicDeletionStop(tr('일부 메시지를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.'))
        throw error
      }),
      remove: (docs: FirestoreDocument[], tombstone: boolean) => reader.deleteMessages(chatId, docs, this.profile.uid, tombstone, signal),
    }
    await deleteTopicMessages(messages, alive)
    alive()
    const current = this.index.get(chatId)?.summary.forum
    if (current?.categories.some(value => value.id === categoryId)) {
      // MorseGroupCategory.sortOrder counts the topics before it, as createGroupCategory numbers a new one.
      const categories = current.categories.filter(value => value.id !== categoryId).sort((a, b) => a.sortOrder - b.sortOrder).map((value, index) => ({ ...value, sortOrder: index }))
      await reader.updateChatFields(chatId, { forumCategories: forumCategoriesValue(categories) }, ['forumCategories'], signal)
    }
    await deleteTopicMessages(messages, alive)
    if (this.chatFlags.current(chatId).category === categoryId) await this.chatFlags.set(chatId, { category: null }).catch(() => {})
  }
  private forumOwner(chatId: string): FirestoreReader {
    const summary = this.index.get(chatId)?.summary
    if (this.closed || this.locked || this.connection !== 'ready' || !this.reader || !summary) throw new Error(tr('대화를 다시 선택해 주세요.'))
    if (summary.kind !== 'group' || summary.createdBy !== this.profile.uid || summary.discussion) throw new Error(tr('방장만 카테고리를 바꿀 수 있어요.'))
    return this.reader
  }
  // A message's «나에게만 삭제» (iOS deleteMessage hideForMe): gone from this device's history at once, then to the
  // account's other devices through hideMorseMessagesForMe (B327b). 'too-many': the server's list for the room is full,
  // so only this device has it (the person is told «기록 비우기(나에게만)» does the rest).
  async hideMessages(chatId: string, messageIds: string[]): Promise<'done' | 'too-many'> {
    if (this.closed || this.locked || !this.index.has(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    if (!messageIds.length || messageIds.length > maxHiddenMessagesPerCall) throw new Error(tr('삭제할 메시지를 다시 선택해 주세요.'))
    await this.hiddenMessages.hide(chatId, messageIds)
    this.eventReminders?.cancel(messageIds)
    this.dropHiddenHeld()
    return this.firstHideAnswer(chatId, messageIds)
  }
  // #906: the server's list of hidden messages is of the room's own. One kept for this account alone, once hidden here, is deleted where it is kept, and is
  // so gone from the account's other devices too — now, or when the connection is back.
  private readonly droppedHeld = new Map<string, number>()
  private dropHiddenHeld(): void {
    if (this.closed || this.locked || this.connection !== 'ready' || !this.reader) return
    for (const { chatId, id } of this.held.all()) {
      const key = `${chatId}/${id}`
      if ((this.droppedHeld.get(key) ?? 0) > Date.now() || !this.hiddenMessages.has(chatId, id)) continue
      this.droppedHeld.set(key, Infinity)
      // One that did not go is asked for again with a later change, a minute on.
      void this.reader!.deleteHeld(chatId, id, this.credentials.signal).catch(() => { this.droppedHeld.set(key, Date.now() + 60000) })
    }
  }
  // Those deleted here for good, from the press until the listen has them no more: the row does not go back to one of them.
  private readonly goneHeld = new Set<string>()
  private heldGone(chatId: string, messageId: string): boolean { return this.hiddenMessages.has(chatId, messageId) || this.goneHeld.has(`${chatId}/${messageId}`) }
  // «나에게만 삭제» in a 1:1 inquiry room: the same store a chat's hidden messages use, under the room's client id.
  async hideInquiryMessages(inquiryId: string, messageIds: string[]): Promise<'done' | 'too-many'> {
    if (this.closed || this.locked) throw new Error(tr('문의를 다시 열어 주세요.'))
    if (!messageIds.length || messageIds.length > maxHiddenMessagesPerCall) throw new Error(tr('삭제할 메시지를 다시 선택해 주세요.'))
    await this.hiddenMessages.hide(inquiryQueueChatId(inquiryId), messageIds)
    return this.firstHideAnswer(inquiryQueueChatId(inquiryId), messageIds)
  }
  // The first answer, briefly: the window needs to know only of a full list. Otherwise the queue keeps trying.
  private async firstHideAnswer(chatId: string, messageIds: string[]): Promise<'done' | 'too-many'> {
    const answer = await Promise.race([this.hiddenUploads.answer(chatId, messageIds), new Promise<HideAnswer>(done => setTimeout(() => done('unconfirmed'), 10000))])
    return answer === 'too-many' ? 'too-many' : 'done'
  }
  // A hide here or from another device: every view of messages drops it — the history, search and shared media, the
  // inquiry room, and the list's line.
  private hiddenArrived(): void {
    if (this.closed) return
    this.selected?.hiddenChanged()
    this.search?.hiddenChanged()
    this.roomMedia?.hiddenChanged()
    this.draftReply?.hiddenChanged()
    this.channelInquiries?.refreshHidden()
    if (this.chatsCurrent && this.pinsCurrent) this.rebuild()
    this.events.changed()
  }
  // Where a room's hides go: an inquiry room and a chat to the server; a secret chat's history lives on its two devices
  // and saved messages are deleted for real, so those stay here (the server refuses both). Until the list is read a
  // chat's kind is not known.
  private hideRoute(chatId: string): HideRoute {
    const inquiry = 'sub_inq_'
    if (chatId.startsWith(inquiry)) return { kind: 'inquiry', roomId: chatId.slice(inquiry.length) }
    if (chatId === `memo_${this.profile.uid}`) return 'local'
    const summary = this.index.get(chatId)?.summary
    if (summary) return summary.kind === 'secret' ? 'local' : { kind: 'chat', roomId: chatId }
    return this.chatsCurrent ? { kind: 'chat', roomId: chatId } : 'later'
  }
  // The newest messages of a room whose line was deleted for me, newest first.
  private async readRowLines(chatId: string): Promise<HiddenRowLine[]> {
    // Asked for by the rebuild that makes the index: the room is in it a moment later.
    await null
    const reader = this.reader, dialog = this.index.get(chatId)
    if (!reader || !dialog || this.closed) throw new Error('No room')
    const docs = await reader.query(`${documents}/chats/${chatId}`, messagesQuery(dialog), this.credentials.signal)
    return docs.flatMap(doc => { const message = decodeMessage(doc, dialog); return message ? [{ message, expiresAt: expiry(doc) }] : [] })
      .sort((a, b) => comparePosition(b.message.position, a.message.position))
      .map(({ message, expiresAt }) => ({ preview: messageListPreview(message), position: message.position, fromMe: message.senderId === this.profile.uid, messageId: message.id, senderId: rowSender(message), expiresAt }))
  }
  private openRowLines(chatId: string): OpenRowLines | null {
    const history = this.selected
    if (!history || history.dialog.summary.id !== chatId) return null
    const snapshot = history.snapshot, messages = snapshot.messages.filter(message => !message.held)
    return { ready: snapshot.status === 'ready', newerAvailable: snapshot.newerAvailable, hasMore: snapshot.hasMore, count: messages.length,
      line: index => ({ preview: messageListPreview(messages[index]!), position: messages[index]!.position, fromMe: messages[index]!.senderId === this.profile.uid, messageId: messages[index]!.id, senderId: rowSender(messages[index]!) }) }
  }
  // With the chats they stand among, and not before what this account cleared of them is known (a room it took out would come and go).
  inquiryRowList() { return this.closed || this.status !== 'ready' || !this.clearsKnown ? [] : this.inquiryRows.snapshot() }
  chatFolderList(): ChatFolder[] | null { const now = this.closed ? null : this.folders.snapshot(); return now && this.folderChanges.over(now) }
  // As they are heard, once they are: a read of its own would come behind that, and without a line not at all.
  async readChatFolders(): Promise<ChatFolder[]> {
    await this.folderChanges.load().catch(() => {})
    return this.chatFolderList() ?? this.folderChanges.over(await this.accountTools.chatFolders())
  }
  async changeFolders(change: FolderChange): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정 연결을 확인해 주세요.'))
    await this.folderChanges.add(change)
  }
  async changeNotes(change: NoteChange): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정 연결을 확인해 주세요.'))
    if (change.kind === 'restore') {
      this.noteTextSaves.opened(change.noteId)
      const row = this.spaceNotes.trashedRow(change.noteId)
      if (row) change = { ...change, row }
    }
    await this.noteChanges.add(change.kind === 'trash' ? { ...change, notes: change.notes.map(note => {
      const noteId = this.noteTextSaves.at(note.noteId), seen = change.gone ? this.spaceNotes.noteText(noteId) : null
      return { noteId, id: note.id, ...(seen ? { seen } : {}) }
    }) } : change)
  }
  inquiryRowImages(token: string, request: Request): Response { return this.inquiryRows.response(token, request) }
  async resolveVoiceDraftNavigation(request:import('../../shared/voice-draft-storage').VoiceDraftStorageNavigation):Promise<import('../../shared/voice-draft-storage').VoiceDraftNavigationResult>{
    const generation=this.generation
    const current=()=>{
      const dialog=this.index.get(request.chatId)?.summary
      if(this.closed || this.locked || this.credentials.signal.aborted || this.connection!=='ready' || this.status!=='ready' || generation!==this.generation || !dialog || dialog.kind==='secret' || dialog.historyAccess!=='ready' || !dialog.participantUids.includes(this.profile.uid))throw new Error(tr('현재 접근 가능한 일반 대화인지 확인해 주세요.'))
      return dialog
    }
    const before=current(),record=await this.voiceDraftStorage.resolve(request),after=current()
    if(before.version!==after.version || before.title!==after.title || before.kind!==after.kind || record.chatId!==request.chatId || record.revision!==request.revision || record.voice?.id!==request.id)throw new Error(tr('보관한 음성 또는 대화가 변경되었습니다.'))
    return{chatId:request.chatId,revision:request.revision,id:request.id,version:after.version}
  }
  voiceDraftState<T>(command:import('../storage/voice-draft-table').VoiceDraftCommand):Promise<T>{
    const chatId=command.kind==='voice-draft-read'?command.chatId:command.kind==='voice-draft-source'?command.reference.chatId:command.request.chatId
    const result=this.delivery.voiceDraftState<T>(command,()=>this.voiceQueueAccess(chatId))
    return command.kind==='voice-draft-write'?result.finally(()=>this.voiceDraftStorage.invalidate()):result
  }
  // #854: the recording a lock came upon goes to its chat's kept voice, whatever is open by then. One already there under its id is the answer.
  async keepVoice(chatId:string,voice:{id:string;bytes:Uint8Array;sha256:string;duration:number}):Promise<import('../../shared/voice-draft').VoiceDraftRecord>{
    const validate=():void=>{if(this.closed)throw new Error(tr('계정이 변경되었습니다.'))}
    const known=await this.delivery.keptVoiceState({kind:'voice-draft-read',chatId},validate)
    if(known.voice?.id===voice.id)return known
    if(known.voice)throw new Error(tr('보관한 음성을 다시 열거나 정리한 뒤 새로 녹음해 주세요.'))
    const request={chatId,expected:known.revision,revision:randomUUID(),voice:{id:voice.id,bytes:voice.bytes.byteLength,sha256:voice.sha256,duration:voice.duration}}
    try{return await this.delivery.keptVoiceState({kind:'voice-draft-write',request,bytes:voice.bytes},validate)}finally{this.voiceDraftStorage.invalidate()}
  }
  voiceQueueAccess(chatId:string):void{if(this.closed || this.locked || this.selected?.dialog.summary.id!==chatId)throw new Error(tr('현재 대화를 확인해 주세요.'));this.delivery.voiceQueueAccess(chatId)}
  voiceQueueSource(reference:import('../../shared/voice-queue-preview').VoiceQueueReference){return this.delivery.voiceQueueSource(reference,()=>this.voiceQueueAccess(reference.chatId))}
  voiceCaptureAccess(chatId:string):void{if(this.closed || this.locked || this.selected?.dialog.summary.id!==chatId)throw new Error(tr('현재 대화를 확인해 주세요.'));this.delivery.voiceCaptureAccess(chatId)}
  // B548: what a picture or a file may be picked, dropped or pasted into — the open chat, or a new 1:1 not made yet (the
  // window shows it with no history; the first upload makes it, outbox.ts directCreation). The last such chat is kept for
  // the selection's previews, which name no chat.
  private attachPending: string | null = null
  private attachTarget(chatId: string): boolean {
    if (this.selected?.dialog.summary.id === chatId) return true
    if (!this.delivery.isPendingDirect(chatId)) return false
    this.attachPending = chatId
    return true
  }
  pickAttachment(chatId: string, mode: AttachmentPickMode, choose: () => Promise<string[] | null>) {
    if (this.closed || !this.attachTarget(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.delivery.pickAttachment(chatId, mode, choose)
  }
  discardAttachment(id: string) { this.delivery.discardAttachment(id) }
  // «캐시 정리»: pictures kept in memory for bubbles go; they are fetched again when shown.
  // The pictures of one person, newest first: the one on screen now, then the ones this device remembers.
  openProfilePhotos(peerUid: string): Promise<{ count: number }> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    const current = peerUid === this.profile.uid ? this.selfProfile.photoAddress
      : peerProfilesFor(this.credentials)?.photo(peerUid) || this.userpics.known(`user:${peerUid}`)
    return this.peerPhotos.open(peerUid, current)
  }
  clearMediaCaches(): void { if (!this.closed) this.photoPreviews.clear() }
  replaceAttachmentImage(chatId: string, id: string, itemId: string, bytes: Uint8Array) {
    if (this.closed || this.locked || (!this.attachTarget(chatId) && this.delivery.pressedAttachmentChat() !== chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.delivery.replaceAttachmentImage(chatId, id, itemId, bytes)
  }
  // B518 «원래대로»: the picture as picked again.
  restoreAttachmentImage(chatId: string, id: string, itemId: string) {
    if (this.closed || this.locked || !this.attachTarget(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.delivery.restoreAttachmentImage(chatId, id, itemId)
  }
  editAttachmentVideo(chatId: string, id: string, itemId: string, edit: VideoEdit) {
    if (this.closed || this.locked || !this.attachTarget(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.delivery.editAttachmentVideo(chatId, id, itemId, edit)
  }
  dropAttachments(chatId: string, paths: string[], mode: AttachmentDropMode) {
    if (this.closed || !this.attachTarget(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.delivery.dropAttachments(chatId, paths, mode)
  }
  // F-ST-004 B: a file this app wrote (the «문제 보고» report) goes into the open chat the way a dropped file does —
  // dropAttachments (delivery) makes the draft, sendAttachment queues it (:2797) — with no caption.
  async sendFileToOpenChat(chatId: string, path: string): Promise<void> {
    const draft = await this.dropAttachments(chatId, [path], 'file')
    if (!draft?.items.length) throw new Error(tr('대화와 첨부 내용을 확인해 주세요.'))
    await this.sendAttachment(chatId, draft.id, '', draft.items.map(item => item.id), null)
  }
  // The chat open in this account's window now, if any (the report send waits for the support chat to be it).
  openChatId(): string | null { return this.closed ? null : this.selected?.dialog.summary.id ?? null }
  // F-ST-004 §2-3: whether this chat is this account's 1:1 with support (support-account.ts supportTarget).
  async supportChatCheck(chatId: string): Promise<'support' | 'unavailable' | 'other'> {
    if (this.closed || !this.reader) return 'unavailable'
    const supportUid = supportUidOf(await this.reader.getDocument(supportConfigPath, this.credentials.signal))
    const dialog = this.index.get(chatId)?.summary
    return supportTarget({ chatId, uid: this.profile.uid, supportUid, dialog: dialog ? { kind: dialog.kind, participantUids: dialog.participantUids } : null,
      pendingPeer: this.delivery.pendingPeer(chatId) }, directChatId)
  }
  // B548: whether a file can go into this chat now — the open chat, or a new 1:1 not made yet (its first upload makes it).
  canAttachTo(chatId: string): boolean { return !this.closed && (this.selected?.dialog.summary.id === chatId || this.delivery.isPendingDirect(chatId)) }
  // The Morse ID (@id) the «계정 정보 포함» line carries, or null when this account has none.
  morseId(): string | null {
    const id = this.selfProfile.snapshot.profile?.userId || this.profile.userId
    return id ? `@${id.replace(/^@/, '')}` : null
  }
  pasteAttachments(chatId: string, items: { name: string; bytes: Uint8Array }[]) {
    if (this.closed || !this.attachTarget(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.delivery.pasteAttachments(chatId, items)
  }
  // P2 gaps-6 #5: a paste past one message, as a «message.txt» selection.
  pasteTextFile(chatId: string, text: string) {
    if (this.closed || !this.attachTarget(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.delivery.pasteTextFile(chatId, text)
  }
  inquiryAttachmentPreview(path: string, request: Request): Response {
    return this.closed ? new Response(null, { status: 403 }) : this.channelInquiries.attachmentPreview(path, request)
  }
  attachmentPreview(path: string, request: Request): Response {
    // A pressed send's selection is read in its own chat (B280 ③), the screen meanwhile showing another.
    const chatId = this.delivery.pressedAttachmentChat() ?? this.selected?.dialog.summary.id ?? (this.attachPending && this.delivery.isPendingDirect(this.attachPending) ? this.attachPending : undefined)
    if (this.closed || !chatId) return new Response(null, { status: 403 })
    return this.delivery.attachmentPreview(chatId, path, request)
  }
  pressAttachment(chatId: string, id: string): void {
    if (this.closed || this.locked || !this.attachTarget(chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    this.delivery.pressAttachment(id)
  }
  async sendVoice(request:import('../../shared/voice-send').VoiceSendRequest,source:()=>Uint8Array,later?:DeferredWhen):Promise<'queued'|'already'>{
    this.voiceCaptureAccess(request.chatId)
    const queued=later?this.queuedSend(request.chatId,later):undefined
    let answer:'queued'|'already'
    try{answer=await this.delivery.enqueueVoice(request,source,()=>{this.voiceCaptureAccess(request.chatId);if(request.reply)this.draftReply.validate(request.chatId,request.reply)},queued)}finally{this.voiceDraftStorage.invalidate()}
    await this.draftReply.refresh(request.chatId)
    return answer
  }
  // B280 ③: a send is bound to the chat it was pressed in, as tdesktop's is to its history (Api::SendAction(_history),
  // history_widget.cpp:5748-5750; the files box is made for its peer, :7999-8005). It checks that the chat is there and
  // the account may send — not that the chat is still the one on screen. The reply was taken at the press, and is checked
  // again only while its chat is still open (its draft is cleared when the chat closes).
  private pressedSend(chatId: string, reply: ReplyBinding | null): void {
    if (this.closed || this.locked || !(this.index.has(chatId) || this.delivery.isPendingDirect(chatId))) throw new Error(tr('대화를 다시 선택해 주세요.'))
    if (reply && this.selected?.dialog.summary.id === chatId) this.draftReply.validate(chatId, reply)
  }
  async sendRoundVideo(request: RoundVideoSendRequest, bytes: Uint8Array): Promise<void> {
    const { chatId, reply } = request
    if (this.closed || this.locked || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    await this.delivery.enqueueRoundVideo(chatId, bytes, { duration: request.duration, width: roundVideoSide, height: roundVideoSide, thumb: request.thumb }, reply, () => this.pressedSend(chatId, reply))
    // Queued: a reply bar that could not be read again is no refusal (the recorder would offer it a second time).
    await this.draftReply.refresh(chatId).catch(() => {})
  }
  // Review 11:4x S3: `silent` — «무음 전송» from the send files box.
  async sendAttachment(chatId: string, id: string, caption: string, itemIds: string[], reply: ReplyBinding | null, video: import('../../shared/uploads').VideoFacts | null = null, silent = false, later?: DeferredWhen, more = false): Promise<void> {
    if (this.closed || this.locked || !(this.index.has(chatId) || this.delivery.isPendingDirect(chatId)) || caption.length > 3000) throw new Error(tr('대화와 첨부 내용을 확인해 주세요.'))
    await this.delivery.enqueueAttachment(chatId, id, trimChatInput(caption), itemIds, reply, () => this.pressedSend(chatId, reply), video, false, silent, later ? this.queuedSend(chatId, later) : undefined, more)
    await this.draftReply.refresh(chatId)
  }
  async mutateMessage(chatId: string, request: MessageActionRequest): Promise<void> {
    if (this.closed || this.status !== 'ready' || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    // B113: the official notice chat's messages are the server's — no reaction or edit from here. B154 §2-1: one notice
    // is deleted as a 1:1 message for everyone (delete + revokedForAll); this account is the room's only person.
    if (this.selected.dialog.summary.service && request.kind !== 'delete') throw new Error(tr('이 대화의 메시지는 바꿀 수 없습니다.'))
    // Rejoin review 12-23 F1: the viewer's «삭제» on a photo it read past the window (room-media.ts), as tdesktop's viewer
    // deletes the item it shows — read once more first, as a forward of it is (holdRoomMedia).
    const message = this.selected.actionMessage(request.messageId, request.version) ?? this.selected.sameMessage(request.messageId, request.seen) ??
      (request.kind === 'delete' ? await this.pastWindowMessage(chatId, request.messageId, request.version) : null) ??
      (request.kind === 'delete' ? this.sharedMediaMessage(chatId, request) : null)
    if (!message || this.closed || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('메시지가 변경되었습니다. 최신 메시지를 다시 선택해 주세요.'))
    const history = this.selected
    await this.actions.enqueue(chatId, { ...request, version: message.version }, message)
    // P2 gaps-77 E4 (iOS MorseMessageMutationJournal.swift:182): a deleted event message rings no reminder.
    if (request.kind === 'delete') this.eventReminders?.cancel([request.messageId])
    if (request.kind === 'delete' && !this.closed && this.selected === history) this.deletedChatListMessage(chatId, history.snapshot, request.messageId)
  }
  // The message as the server has it now, only while the viewer that read it past the window is open; gone or changed
  // since it was read, or one this account may not delete, it is refused as one of the history would be.
  private async pastWindowMessage(chatId: string, messageId: string, version: string): Promise<ChatMessage | null> {
    const media = this.roomMedia, dialog = this.index.get(chatId)
    if (this.locked || !dialog || media?.dialog.summary.id !== chatId || !await media.hold(messageId, version)) return null
    const message = media.forwardable(messageId, version)
    return message && !this.locked && this.roomMedia === media && canApplyAction({ kind: 'delete' }, message, dialog) ? message : null
  }
  // #804: one opened from the room's «미디어», which reaches further back than the chat has loaded. The list listens to its rows, and the queue reads
  // the message once more before it deletes it.
  private sharedMediaMessage(chatId: string, request: Pick<MessageActionRequest, 'messageId' | 'version' | 'seen'>): ChatMessage | null {
    const dialog = this.index.get(chatId), list = this.search
    const doc = !this.locked && dialog && list?.dialog.summary.id === chatId ? list.mediaDocument(request.messageId) : null
    const message = doc && dialog ? decodeMessage(doc, dialog) : null
    return message && (message.version === request.version || (request.seen !== undefined && messageContent(message) === request.seen)) ? message : null
  }
  // B165, tdesktop Histories::deleteMessages (data_histories.cpp:1019-1030): the message is gone from this window as
  // the request goes (message-overlay.ts), and when it was the row's newest the row takes the newest one left —
  // History::requestChatListMessage. Only with the newest page loaded is «the newest left» known; otherwise, or with
  // older messages not yet read, the row waits for the room document as before.
  // #906: one kept for this account alone is not in the room document, which says nothing when it goes; the row takes the newest of those by itself
  // (takeHeldLine), over the newest of the room's own.
  private deletedChatListMessage(chatId: string, snapshot: HistorySnapshot, messageId: string): void {
    if (this.held.has(chatId, messageId)) {
      this.goneHeld.add(`${chatId}/${messageId}`)
      if (this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() }
      return
    }
    if (snapshot.status !== 'ready' || snapshot.newerAvailable) return
    const messages = snapshot.messages.filter(message => !message.held), last = messages[messages.length - 1]
    if (last?.id !== messageId) return
    const next = messages[messages.length - 2]
    if (!next && snapshot.hasMore) return
    if (!this.chatListTops.replace(chatId, next ? { preview: messageListPreview(next), position: next.position, fromMe: next.senderId === this.profile.uid, messageId: next.id, senderId: rowSender(next) } : null)) return
    if (this.chatsCurrent && this.pinsCurrent) { this.rebuild(); this.events.changed() }
  }
  checkMessageAction(chatId: string, id: string) { return this.actions.inspect(chatId, id) }
  dismissMessageAction(chatId: string, id: string) { return this.actions.dismiss(chatId, id) }
  markVisibleRead(chatId: string, revision: number, messageId: string): Promise<boolean> {
    if (this.closed || !this.events.canRead() || this.status !== 'ready' || this.selected?.dialog.summary.id !== chatId) return Promise.resolve(false)
    const target = this.selected.visibleReadTarget(revision, messageId, this.profile.uid)
    if (target) this.notifications.observed(chatId, target)
    return target ? this.reads.observe(chatId, target) : Promise.resolve(false)
  }
  // B104 (a): the open chat shown at its bottom while the server still counts it unread is read once to its newest
  // message (history-reader.ts bottomReadTarget); the read goes as a recount (read-sync.ts observe).
  markBottomRead(chatId: string, revision: number): Promise<boolean> {
    if (this.closed || !this.events.canRead() || this.status !== 'ready' || this.selected?.dialog.summary.id !== chatId) return Promise.resolve(false)
    if ((this.index.get(chatId)?.summary.unreadCount ?? 0) <= 0) return Promise.resolve(false)
    const target = this.selected.bottomReadTarget(revision)
    if (target) this.notifications.observed(chatId, target)
    return target ? this.reads.observe(chatId, target) : Promise.resolve(false)
  }
  readingActivityChanged(): void {
    // Review 19:3x ①: a window that stops reading decides nothing new (ReadSync.observe), but what it decided goes on being
    // sent — the send under way is not cut, as tdesktop's read requests are not; reading again only asks for a look now.
    if (this.events.canRead()) this.reads.resume()
    this.syncPresence()
    this.notifications.resume('focus')
    this.channelInquiries.activity()
  }
  notificationHint(hint: NotificationHint): void { this.notifications.receive(hint); this.ahead.came(hint.chatId, hint.id) }
  // B327 (contracts/B327-notify-settings-sync.md): this device's settings with this account's personal · group · channel switches
  // (users/{uid} push*Enabled, read by the profile's own watch) — for its notices, its inquiry notices, its join notices and its
  // badge. The account's value wins, unasked; before the account is read, this device's stands, and while it cannot be read, what it last said.
  accountPreferences(): Preferences { return withNotifyKinds(this.events.notifications.preferences(), this.selfProfile?.snapshot.profile?.notifyKinds ?? this.kindsKnown) }
  private kindsKnown: NotifyKinds | null = null
  // One switch, one field, with its mask (#82 · the phones' own fields): another device's other switches are left as they are.
  // One after another: two presses of one switch reach the server in their order.
  setNotifyKind(kind: NotifyKind, on: boolean): Promise<void> {
    const write = this.kindWrites.then(() => this.writeNotifyKind(kind, on))
    this.kindWrites = write.catch(() => {}); return write
  }
  private kindWrites: Promise<void> = Promise.resolve()
  // The account's switches as last looked at: changed — here or on another device — what is shown is looked at again, and only what a switch now turned
  // off stands for goes (#1061). What is still being decided goes on, by the switches as they are then.
  private kindsSeen = ''
  private kindsLooked(): void {
    this.kindsKnown = this.selfProfile?.snapshot.profile?.notifyKinds ?? this.kindsKnown
    const { notifyPersonal, notifyGroup, notifyChannel } = this.accountPreferences(), now = [notifyPersonal, notifyGroup, notifyChannel].join()
    const before = this.kindsSeen; this.kindsSeen = now
    if (!before || before === now) return
    if (!notifyChannel) this.channelNewPosts.clearShown()
    this.notifications.resume('preferences')
  }
  private async writeNotifyKind(kind: NotifyKind, on: boolean): Promise<void> {
    const reader = this.reader
    if (this.closed || this.locked || !reader) throw new Error(tr('연결된 뒤 다시 시도해 주세요.'))
    const signal = this.credentials.signal
    await reader.updateUserFields(this.profile.uid, { [notifyKindFields[kind]]: { booleanValue: on } }, [notifyKindFields[kind]], signal)
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
  }
  notificationPreferencesChanged(): void { this.notifications.pause(); this.channelNewPosts.clearShown(); this.notifications.resume('preferences') }
  // #744: the computer locked, unlocked, asleep or awake, or the app's own lock. Nothing shown goes because of it but the words
  // the app's lock hides (tdesktop uses the lock to hide what a notification says, notifications_manager.cpp:1099-1103).
  // The app locked while the computer already was: setLocked had nothing to do, and these say names and words of their own.
  notificationLockChanged(): void { this.notifications.resume('lock'); this.inquiryNotifications.lockChanged(); this.channelNewPosts.lockChanged(); this.eventReminders?.lockChanged() }
  // B545 §5: the «반응» settings page reads what the watch last saw and writes only what changed; the watch then brings
  // the stored value, and until it does the page shows the write it asked for.
  reactionSettingsNow(): ReactionSettings {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.reactionSettings
  }
  async setReactionSettings(patch: ReactionSettingsPatch): Promise<ReactionSettings> {
    const reader = this.reader
    if (this.closed || this.locked || !reader) throw new Error(tr('연결된 뒤 다시 시도해 주세요.'))
    await reader.setReactionSettings(this.profile.uid, patch, this.credentials.signal)
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    this.reactionSettings = { ...this.reactionSettings, ...patch }
    return this.reactionSettings
  }
  // #113 ②: users/{uid}/settings/notify.contactJoined.muted — read when the notification page opens (one read), written
  // alone as the reaction settings are.
  async contactJoinedMuted(): Promise<boolean> {
    const reader = this.reader
    if (this.closed || this.locked || !reader) throw new Error(tr('연결된 뒤 다시 시도해 주세요.'))
    return contactJoinedMutedOf(await reader.getDocument(`${documents}/users/${this.profile.uid}/settings/notify`, this.credentials.signal))
  }
  async setContactJoinedMuted(muted: boolean): Promise<boolean> {
    const reader = this.reader
    if (this.closed || this.locked || !reader) throw new Error(tr('연결된 뒤 다시 시도해 주세요.'))
    await reader.setContactJoinedMuted(this.profile.uid, muted, this.credentials.signal)
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    return muted
  }
  // B545: users/{uid}/settings/notify, the account's reaction settings the phones write (contracts/B545-reaction-push.md
  // §5) — one document, watched while the reaction notices are on; nothing written reads as the defaults.
  // #338 ② restore (review 14:3x): once a sign-in, a notify document an earlier Desktop made in part gets its missing parts back.
  private notifyRepaired = false
  private repairNotifyOnce(): void {
    const reader = this.reader
    if (this.notifyRepaired || !reader || this.closed || this.locked) return
    this.notifyRepaired = true
    void reader.repairNotifyDocument(this.profile.uid, this.credentials.signal).catch(() => {})
  }
  private watchReactionSettings(): void {
    const reader = this.reader
    if (this.reactionSettingsWatch?.reader === reader) return
    this.reactionSettingsWatch?.stop(); this.reactionSettingsWatch = null
    if (!reader || this.closed) return
    const name = `${documents}/users/${this.profile.uid}/settings/notify`
    const stop = reader.watch({ documents: { documents: [name] } }, this.credentials.signal, {
      snapshot: rows => { this.reactionSettings = reactionSettingsOf(rows.get(name)); this.reactionSettingsRead = true },
      state: () => {}
    }, 1)
    this.reactionSettingsWatch = { reader, stop }
  }
  // 2-18 release review M1: the window asks for this in every chat it opens, a new 1:1 not made yet too (whose history it
  // never asks for) — so that one watches its queue here (watchPendingDeferred), for its list and for leaving it empty.
  async outgoing(chatId: string): Promise<OutgoingSnapshot> {
    this.wantedPending = this.index.has(chatId) ? null : chatId
    if (this.wantedPending) this.watchPendingDeferred(chatId)
    return this.delivery.snapshot(chatId)
  }
  inquirySendItems(): ReturnType<InquirySends['items']> { return this.inquirySends.items() }
  async startStoryCaptionDraft(target: StoryCaptionDraftStart): Promise<StoryCaptionDraftRecord> {
    const draft = this.ownStories.captionDraftSource(target)
    const validate = (): void => { this.ownStories.captionDraftSource(target) }
    const value = await this.delivery.storyCaptionDraftState<StoryCaptionDraftRecord>({ kind: 'story-caption-draft-seed', target: { storyId: target.storyId, privacy: target.privacy }, draft, revision: randomUUID() }, validate)
    validate(); return value
  }
  readStoryCaptionDraft(target: StoryCaptionDraftTarget): Promise<StoryCaptionDraftRecord> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.storyCaptionDraftState({ kind: 'story-caption-draft-read', target })
  }
  listStoryCaptionDrafts(): Promise<StoryCaptionDraftRow[]> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.storyCaptionDraftState({ kind: 'story-caption-draft-list' })
  }
  saveStoryCaptionDraft(request: StoryCaptionDraftWrite): Promise<StoryCaptionDraftRecord> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    // Previously opened input may flush while the view is locking.
    return this.delivery.storyCaptionDraftState({ kind: 'story-caption-draft-write', request })
  }
  async startNoteEditDraft(start: NoteEditDraftStart): Promise<NoteEditDraftRecord> {
    const target = { ...start, noteId: this.noteTextSaves.at(start.noteId) }
    const draft = this.spaceNotes.editDraftSource(target)
    const validate = (): void => { this.spaceNotes.editDraftSource(target) }
    const value = await this.delivery.noteEditDraftState<NoteEditDraftRecord>({ kind: 'note-edit-draft-seed', target: { noteId: target.noteId }, draft, revision: randomUUID() }, validate)
    validate(); return value
  }
  readNoteEditDraft(target: NoteEditDraftTarget): Promise<NoteEditDraftRecord> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    this.noteTextSaves.opened(target.noteId)
    return this.delivery.noteEditDraftState({ kind: 'note-edit-draft-read', target })
  }
  // #1148: what is written on after a new note was made of its page's first words.
  carryNewNote(request: NoteEditDraftCarry): Promise<NoteEditDraftRecord> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    return this.delivery.noteEditDraftState({ kind: 'note-edit-draft-carry', request: { ...request, noteId: this.noteTextSaves.at(request.noteId) }, revision: randomUUID() })
  }
  listNoteEditDrafts(): Promise<NoteEditDraftRow[]> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.noteEditDraftState({ kind: 'note-edit-draft-list' })
  }
  saveNoteEditDraft(request: NoteEditDraftWrite): Promise<NoteEditDraftRecord> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    // Previously opened input may flush while the view is locking.
    return this.delivery.noteEditDraftState({ kind: 'note-edit-draft-write', request: { ...request, noteId: this.noteTextSaves.at(request.noteId) } })
  }
  private requireStoryComposerPhotoAccess(): void {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
  }
  async storyVideoPublicationState(command: import('../storage/story-video-publication-table').StoryVideoPublicationCommand): Promise<import('../../shared/story-video-publication').PendingStoryVideoPublication | null> {
    this.requireStoryComposerPhotoAccess()
    if (command.kind !== 'story-video-publication-read' && this.storyVideoUpload.busy) throw new Error(tr('앞서 올리던 스토리를 정리하고 있어요. 잠시 후 다시 시도해 주세요.'))
    const value = await this.delivery.storyVideoPublicationState<import('../../shared/story-video-publication').PendingStoryVideoPublication | null>(command, () => this.requireStoryComposerPhotoAccess())
    this.requireStoryComposerPhotoAccess(); return value
  }
  async preparedStoryAudioSource(request:import('../../shared/story-prepared-audio').StoryPreparedAudioRequest):Promise<import('../../shared/story-composer-audio-storage').StoryComposerAudioStoredSource>{
    const validate=():void=>{this.requireStoryComposerPhotoAccess();if(this.storyVideoUpload.busy || this.storyPublication.snapshot.busy)throw new Error(tr('현재 게시 작업이 끝난 뒤 오디오를 열어 주세요.'))}
    validate()
    const value=request.kind==='photo'?await this.delivery.storyPublicationState<import('../../shared/story-composer-audio-storage').StoryComposerAudioStoredSource>({kind:'story-publication-audio-source',request},validate):await this.delivery.storyVideoPublicationState<import('../../shared/story-composer-audio-storage').StoryComposerAudioStoredSource>({kind:'story-video-publication-audio-source',request},validate)
    try{validate();return value}catch(error){value.bytes.fill(0);throw error}
  }
  storyComposerVideoViewAccess(): void { this.requireStoryComposerPhotoAccess() }
  async storyComposerVideoSource(reference: import('../../shared/story-composer-video-storage').StoryComposerVideoReference): Promise<import('../../shared/story-composer-video-storage').StoryComposerVideoStoredSource> {
    this.requireStoryComposerPhotoAccess()
    const value = await this.delivery.storyComposerVideoState<import('../../shared/story-composer-video-storage').StoryComposerVideoStoredSource>({ kind: 'story-composer-video-source', reference }, () => this.requireStoryComposerPhotoAccess())
    try { this.requireStoryComposerPhotoAccess(); return value }
    catch (error) { value.pair.video.fill(0); value.pair.poster.fill(0); throw error }
  }
  async storyComposerAudioSource(reference:import('../../shared/story-composer-audio-storage').StoryComposerAudioReference):Promise<import('../../shared/story-composer-audio-storage').StoryComposerAudioStoredSource>{
    this.requireStoryComposerPhotoAccess();const value=await this.delivery.storyComposerAudioState<import('../../shared/story-composer-audio-storage').StoryComposerAudioStoredSource>({kind:'story-composer-audio-source',reference},()=>this.requireStoryComposerPhotoAccess())
    try{this.requireStoryComposerPhotoAccess();return value}catch(error){value.bytes.fill(0);throw error}
  }
  async readStoryComposerAudio(target:StoryComposerDraftTarget):Promise<import('../../shared/story-composer-audio-storage').StoryComposerAudioRecord>{
    this.requireStoryComposerPhotoAccess();const value=await this.delivery.storyComposerAudioState<import('../../shared/story-composer-audio-storage').StoryComposerAudioRecord>({kind:'story-composer-audio-read',target},()=>this.requireStoryComposerPhotoAccess());this.requireStoryComposerPhotoAccess();return value
  }
  async saveStoryComposerAudio(request:import('../../shared/story-composer-audio-storage').StoryComposerAudioWrite,bytes?:Uint8Array):Promise<import('../../shared/story-composer-audio-storage').StoryComposerAudioRecord>{
    this.requireStoryComposerPhotoAccess();const value=await this.delivery.storyComposerAudioState<import('../../shared/story-composer-audio-storage').StoryComposerAudioRecord>({kind:'story-composer-audio-write',request,...(bytes?{bytes}:{})},()=>this.requireStoryComposerPhotoAccess());this.requireStoryComposerPhotoAccess();return value
  }
  async readStoryComposerVideo(target: StoryComposerDraftTarget): Promise<import('../../shared/story-composer-video-storage').StoryComposerVideoRecord> {
    this.requireStoryComposerPhotoAccess()
    const value = await this.delivery.storyComposerVideoState<import('../../shared/story-composer-video-storage').StoryComposerVideoRecord>({ kind: 'story-composer-video-read', target }, () => this.requireStoryComposerPhotoAccess())
    this.requireStoryComposerPhotoAccess(); return value
  }
  async saveStoryComposerVideo(request: import('../../shared/story-composer-video-storage').StoryComposerVideoWrite, pair?: import('../../shared/story-composer-video-storage').StoryComposerVideoPair): Promise<import('../../shared/story-composer-video-storage').StoryComposerVideoRecord> {
    this.requireStoryComposerPhotoAccess()
    const value = await this.delivery.storyComposerVideoState<import('../../shared/story-composer-video-storage').StoryComposerVideoRecord>({ kind: 'story-composer-video-write', request, ...(pair ? { pair } : {}) }, () => this.requireStoryComposerPhotoAccess())
    this.requireStoryComposerPhotoAccess(); return value
  }
  readStoryComposerPhoto(target: StoryComposerDraftTarget): Promise<StoryComposerPhotoRecord> {
    this.requireStoryComposerPhotoAccess()
    return this.delivery.storyComposerPhotoState({ kind: 'story-composer-photo-read', target }, () => this.requireStoryComposerPhotoAccess())
  }
  async storyComposerPhotoPreparation(target: StoryComposerPhotoTarget): Promise<BackgroundPhotoOwner> {
    if (this.storyPublication.snapshot.status !== 'ready' || this.storyPublication.snapshot.pending?.draftId === target.id) throw new Error(tr('앞서 올리던 스토리를 정리하고 있어요. 잠시 후 다시 시도해 주세요.'))
    this.requireStoryComposerPhotoAccess()
    const videoPublication = await this.storyVideoPublicationState({ kind: 'story-video-publication-read' })
    if (videoPublication?.draftId === target.id) throw new Error(tr('앞서 올리던 스토리를 정리하고 있어요. 잠시 후 다시 시도해 주세요.'))
    const record = await this.readStoryComposerDraft({ id: target.id })
    this.requireStoryComposerPhotoAccess()
    if (!record.draft || record.revision !== target.draftRevision) throw new Error(tr('현재 초안을 저장한 뒤 사진을 선택해 주세요.'))
    return { key: JSON.stringify([this.profile.uid, 'story-composer-pick', target.id, target.draftRevision]), validate: () => this.requireStoryComposerPhotoAccess(), load: async () => null }
  }
  saveStoryComposerPhoto(request: StoryComposerPhotoWrite, full?: Uint8Array, thumbnail?: Uint8Array): Promise<StoryComposerPhotoRecord> {
    this.requireStoryComposerPhotoAccess()
    return this.delivery.storyComposerPhotoState({ kind: 'story-composer-photo-write', request, ...(full ? { full } : {}), ...(thumbnail ? { thumbnail } : {}) }, () => this.requireStoryComposerPhotoAccess())
  }
  async storyComposerPhotoView(reference: StoryComposerPhotoReference): Promise<BackgroundPhotoOwner> {
    const record = await this.readStoryComposerPhoto({ id: reference.id })
    if (!record.photo || record.revision !== reference.revision || record.photo.id !== reference.photoId) throw new Error(tr('현재 기기 사진을 다시 확인해 주세요.'))
    return { key: JSON.stringify([this.profile.uid, 'story-composer-view', reference.id, reference.photoId, reference.revision]), validate: () => this.requireStoryComposerPhotoAccess(), load: async () => {
      const value = await this.delivery.storyComposerPhotoState<{ bytes: Uint8Array; sha256: string }>({ kind: 'story-composer-photo-source', reference }, () => this.requireStoryComposerPhotoAccess())
      return value.bytes
    } }
  }
  readStoryComposerDraft(target: StoryComposerDraftTarget): Promise<StoryComposerDraftRecord> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.storyComposerDraftState({ kind: 'story-composer-draft-read', target })
  }
  listStoryComposerDrafts(): Promise<StoryComposerDraftRow[]> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.storyComposerDraftState({ kind: 'story-composer-draft-list' })
  }
  saveStoryComposerDraft(request: StoryComposerDraftWrite): Promise<StoryComposerDraftRecord> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    // Only previously opened input may flush while locking or closing the view.
    return this.delivery.storyComposerDraftState({ kind: 'story-composer-draft-write', request })
  }
  readNoteDraft(target: NoteDraftTarget): Promise<NoteDraftRecord> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.noteDraftState({ kind: 'note-draft-read', target })
  }
  // #742: what «새 노트» opens with.
  openNoteDraft(): Promise<NoteDraftRecord> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.noteDraftState({ kind: 'note-draft-open' })
  }
  saveNoteDraft(request: NoteDraftWrite): Promise<NoteDraftRecord> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    // Only previously opened input may flush while locking or closing the view.
    return this.delivery.noteDraftState({ kind: 'note-draft-write', request })
  }
  readPostDraft(target: PostDraftTarget): Promise<PostDraftRecord> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.postDraftState({ kind: 'post-draft-read', target })
  }
  listPostDrafts(): Promise<PostDraftRecord[]> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.postDraftState({ kind: 'post-draft-list' })
  }
  savePostDraft(request: PostDraftWrite): Promise<PostDraftRecord> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    // Already opened local input may flush when the view locks or closes.
    return this.delivery.postDraftState({ kind: 'post-draft-write', request })
  }
  selectCommentDraftParent(request: CommentDraftParent): Promise<CommentDraftRecord> {
    const validate = (): void => {
      if (this.closed || this.locked) throw new Error(tr('현재 계정과 잠금을 확인해 주세요.'))
      if (request.parent) { if (request.surface === 'public-preview') this.channelPublicPreview.comments.replySource(request, request.parent); else this.channels.posts.comments.replySource(request, request.parent) }
    }
    validate(); return this.delivery.commentDraftState({ kind: 'comment-draft-parent', request }, validate)
  }
  readCommentDraft(target: CommentDraftTarget): Promise<CommentDraftRecord> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.commentDraftState({ kind: 'comment-draft-read', target })
  }
  listCommentDrafts(): Promise<CommentDraftRecord[]> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.commentDraftState({ kind: 'comment-draft-list' })
  }
  saveCommentDraft(request: CommentDraftWrite): Promise<CommentDraftRecord> {
    // Like chat drafts, an already opened own draft may flush while its view is locking/closing.
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    return this.delivery.commentDraftState({ kind: 'comment-draft-write', request })
  }
  draft(chatId: string) { return this.delivery.draft(chatId) }
  // #1146: one left on another device, or deleted, takes the words written under it along; the posts deleted since are asked for once.
  private draftPostsLooked = false
  private channelsListed(ids: string[]): void {
    if (this.closed) return
    void this.delivery.channelsListed(ids).then(async () => {
      if (this.draftPostsLooked || this.closed) return
      this.draftPostsLooked = true
      const drafts = await this.delivery.commentDraftState<CommentDraftRecord[]>({ kind: 'comment-draft-list' })
      if (!drafts.length || this.closed) return
      const reader = new FirestoreReader(this.credentials)
      try { await forgetDeletedPostDrafts(drafts, path => reader.getDocument(path, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35_000)])), (channelId, postId) => this.delivery.forgetChannelDrafts(channelId, postId)) }
      finally { reader.close() }
    }).catch(() => {})
  }
  // #1146: what was written under a channel this account left or deleted, or under its deleted post.
  forgetChannelDrafts(channelId: string, postId: string | null = null): void { void this.delivery.forgetChannelDrafts(channelId, postId).catch(() => {}) }
  // #713 · #714: like chat drafts, one already typed is written while its view is locking or closing.
  saveFieldDraft(field: FieldDraftKind, room: string, draft: FieldDraft | null): Promise<FieldDraft | null> {
    if (this.closed) throw new Error(tr('계정이 변경되었습니다.'))
    return this.delivery.fieldDraftState({ kind: 'field-draft-save', field, room, draft })
  }
  fieldDraft(field: FieldDraftKind, room: string): Promise<FieldDraft | null> {
    if (this.closed || this.locked) throw new Error(tr('잠금을 해제하고 현재 계정을 확인해 주세요.'))
    return this.delivery.fieldDraftState({ kind: 'field-draft-read', field, room })
  }
  // #714: the edit left in a chat, with its message as the server has it now (tdesktop reads one it does not hold,
  // history_widget.cpp updateReplyEditTexts). One that is gone takes the words with it; one that could not be read is null,
  // and the window waits for it to come into view.
  async editDraft(chatId: string): Promise<{ messageId: string; text: string; message: ChatMessage | null } | null> {
    const draft = await this.fieldDraft('edit', chatId)
    if (!draft) return null
    const dialog = this.index.get(chatId), reader = this.reader
    if (!dialog || !reader) return { ...draft, message: null }
    let doc: FirestoreDocument | null
    try { doc = await readMessage(reader, dialog, draft.messageId, AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35000)])) }
    catch { return { ...draft, message: null } }
    const message = doc && !this.hiddenMessages.has(chatId, draft.messageId) ? decodeMessage(doc, dialog) : null
    if (message) return { ...draft, message }
    // Not another edit begun meanwhile.
    if ((await this.fieldDraft('edit', chatId))?.messageId === draft.messageId) await this.saveFieldDraft('edit', chatId, null)
    return null
  }
  // B530: the draft is kept here first, then its cloud copy follows (at once when the room is left or the app quits).
  async saveDraft(chatId: string, text: string): Promise<void> {
    const replyTo = await this.delivery.saveDraft(chatId, text)
    this.cloudDrafts.changed(chatId, text, false, replyTo)
  }
  pushDraft(chatId: string): void { this.cloudDrafts.push(chatId) }
  // #315: the open chat's field took another device's words, whose reply comes with them.
  takeCloudDraft(chatId: string, text: string): Promise<boolean> { return this.cloudDrafts.taken(chatId, text) }
  // #315: the message being answered was chosen, changed or dropped — with words in the field, their copy says so too. Words alone go
  // by saveDraft; a reply alone stays on this device.
  private async replyKept(chatId: string): Promise<void> {
    const draft = await this.delivery.draftSync(chatId).catch(() => null)
    if (draft && !this.closed && draft.text.trim() !== '') this.cloudDrafts.changed(chatId, draft.text, false, draft.replyTo)
  }
  // #166 G16 «모든 초안 지우기» (TA DataSettingsActivity.java:200, Telegram messages.clearAllDrafts): this device's drafts
  // and reply targets, the open field (as another device's blank copy clears it), then the account's copies for the
  // other devices. left: copies that go when the account listens again.
  async clearAllDrafts(): Promise<{ cleared: number; left: number }> {
    if (this.closed || this.locked) throw new Error(tr('대화 목록과 연결을 확인해 주세요.'))
    const open = this.selected?.dialog.summary.id ?? null
    const before = open ? (await this.delivery.draftSync(open).catch(() => null))?.text ?? '' : ''
    const result = await this.cloudDrafts.clearAll(mark => this.delivery.clearDrafts(mark))
    if (open && before && !this.closed) this.events.cloudDraft(open, '', before)
    // Its reply bar goes too: one left standing was a reply this device no longer keeps, and refused every send after it.
    if (open && !this.closed) await this.draftReply.refresh(open)
    return result
  }
  // 1-07 release review ④: words given back become the draft only where none was written meanwhile. A lock closes the photo
  // box that took them (main-window.tsx, after main is locked), so like saveCommentDraft only a closed account refuses them.
  async giveBackComposerWords(chatId: string, text: string): Promise<boolean> {
    if (this.closed || !text.trim() || await this.draft(chatId) !== '') return false
    await this.saveDraft(chatId, text)
    return true
  }
  // #1148: a note's words for a chat stand in its field, after what is written there; the person sends them. Nothing goes from here.
  wordTargets(): ForwardTarget[] {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    return this.savedFirst(this.list.flatMap(dialog => { const target = this.forwardDestination(dialog.id); return !target || blockedPeerOf(dialog, this.profile.uid, this.contacts.snapshot.blocked ?? null) ? [] : [target] }))
  }
  async putWords(chatId: string, text: string): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    if (!text.trim()) return
    if (!this.forwardDestination(chatId, true)) throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.'))
    await this.saveDraft(chatId, draftText(wordsAfter(await this.draft(chatId), text)))
  }
  flushCloudDrafts(): Promise<void> { return this.cloudDrafts.flush() }
  // The open chat's people whose status its header shows: a 1:1's other person (a one-person watch, 'chat'), or a group's
  // other members up to the watch cap for «N명 온라인» (#74 ②, shared/presence.ts groupOnlinePeers — nobody in a larger
  // group), watched last and only all together (1-21 release review ⑦, accounts/presence.ts presenceTargets).
  private showChatPresence(chatId: string): void {
    const summary = this.index.get(chatId)?.summary
    const group = summary?.kind === 'group'
    this.presence.setPeers('chat', group ? [] : this.directPeers([chatId]))
    this.presence.setPeers('group', group ? groupOnlinePeers(summary.participantUids, this.profile.uid, discussionOwner(summary)) : [])
    // #74 ②4-2: above the bound the server counts it (accounts/presence.ts GroupOnlineCount).
    this.presence.setGroupCount(group && groupCountedByServer(summary.participantUids, this.profile.uid, discussionOwner(summary)) ? chatId : null)
    this.followContentReads(group && listenedRoom(summary) ? chatId : null)
  }
  // #179: the open group's own «played» list while voice_listened is on; the switch read again (kept a minute) as a chat opens.
  private followContentReads(groupId: string | null): void {
    this.contentReadOpen = this.locked ? null : groupId
    this.contentReadList.follow(this.voiceListened.on ? this.contentReadOpen : null)
    if (this.locked || this.closed) return
    this.voiceListenedRead ??= voiceListenedReader(this.credentials, this.profile.uid)
    void this.voiceListenedRead().then(value => {
      if (this.closed) return
      const changed = value.on !== this.voiceListened.on || value.since !== this.voiceListened.since
      this.voiceListened = value
      this.contentReadList.follow(value.on && !this.locked ? this.contentReadOpen : null)
      if (changed) this.events.changed()
    }).catch(() => {})
  }
  voiceListenedSnapshot(): VoiceListenedSnapshot | null {
    if (this.closed || this.locked) return null
    return { on: this.voiceListened.on, since: this.voiceListened.since, chatId: this.contentReadList.chatId, ids: this.contentReadList.ids, before: this.contentReadList.before,
      heard: this.contentReads.heardIn(this.selected?.dialog.summary.id ?? null) }
  }
  // #179: a received voice or round video message played here (renderer playback-bar.tsx → media-unread.tsx listenedNow).
  async markContentRead(chatId: string, messageId: string): Promise<boolean> {
    if (this.closed || this.locked || !this.voiceListened.on || !listenedRoom(this.index.get(chatId)?.summary)) return false
    await this.contentReads.mark(chatId, messageId)
    return true
  }
  // The other person of each 1:1 chat among these (memo and secret chats have none).
  directPeers(chatIds: string[]): string[] {
    return chatIds.flatMap(id => {
      const summary = this.index.get(id)?.summary
      const peer = summary?.kind === 'direct' && summary.participantUids.length === 2 && id !== `memo_${this.profile.uid}` ? summary.participantUids.find(uid => uid !== this.profile.uid) : undefined
      return peer ? [peer] : []
    })
  }
  replyDraft(chatId: string) { return this.draftReply.snapshot(chatId) }
  // Reminders start with the first request or the first ready list, after the delivery store exists.
  // P2 gaps-77 E5: on waking, the reminders are set again from the clock (EventReminders.resume).
  resumeReminders(): void { this.eventReminders?.resume() }
  private reminders(): EventReminders {
    this.eventReminders ??= new EventReminders(command => this.delivery.reminderState(command), {
      locked: () => this.locked || this.closed || this.events.notifications.locked(),
      dropped: () => this.closed || (this.events.notifications.dropped ? this.events.notifications.dropped() : this.events.notifications.locked()),
      hidden: () => Boolean(this.events.notifications.hidden?.()),
      // gaps-3 #4: a reminder goes by the same notification view as a message (shared/notify-view.ts).
      view: () => notifyView(this.events.notifications.preferences(), Boolean(this.events.notifications.hidden?.())),
      chatTitle: chatId => this.index.get(chatId)?.summary.title ?? '', gone: reminder => this.eventGone(reminder.chatId, reminder.id),
      show: (content, click, dismiss) => this.events.notifications.show(content, click, dismiss), open: chatId => this.events.notifications.open(chatId)
    })
    return this.eventReminders
  }
  // #748: whether an event's message went on any device: its room left, itself hidden for this account, cleared with the
  // history, or deleted for everyone (chats/{id}/revokedForAll). One not sent yet has none of these and is not gone.
  private async eventGone(chatId: string, messageId: string): Promise<boolean> {
    const reader = this.reader
    if (this.status !== 'ready' || !this.chatsCurrent || !reader) return false
    const dialog = this.index.get(chatId)
    if (!dialog || this.hiddenMessages.has(chatId, messageId)) return true
    const signal = AbortSignal.any([this.credentials.signal, AbortSignal.timeout(8000)]), room = `${documents}/chats/${chatId}`
    let found: FirestoreDocument | null, revoked: FirestoreDocument | null
    try { [found, revoked] = await Promise.all([reader.getDocument(`${room}/messages/${messageId}`, signal), reader.getDocument(`${room}/revokedForAll/${messageId}`, signal)]) }
    // #477: from before this account's line, as one cleared with the history is.
    catch (error) { if (beforeMyLine(dialog, error)) return true; throw error }
    if (revoked) return true
    const doc = found ?? this.held.get(chatId, messageId)
    if (!doc) return false
    const message = decodeMessage(doc, dialog)
    return !message || withinCutoff(message.position, dialog.cutoff)
  }
  scheduleEventReminder(request: EventReminderRequest): Promise<'done'> {
    if (this.closed || this.locked || !this.index.has(request.chatId)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.reminders().add(request)
  }
  // The chat list's «입력 중...»: who is typing in each of the first chats, named as the chat knows them.
  listTypingState(): Record<string, { until: number; names: string[] }> {
    if (this.closed || this.locked) return {}
    const result: Record<string, { until: number; names: string[] }> = {}
    for (const [chatId, entry] of Object.entries(this.listTyping.snapshot()) as [string, ListTypingEntry][]) {
      const dialog = this.index.get(chatId)
      if (dialog) result[chatId] = { until: entry.until, names: entry.uids.map(uid => dialog.participantNames[uid] || tr('멤버')) }
    }
    return result
  }
  // P2 gaps 11-27 #10: a group's header names who is typing, as the room knows them (as listTypingState does).
  typingState(): { chatId: string; until: number; names?: string[] } | null {
    const selected = this.selected, typing = this.closed || this.locked || !selected ? null : this.typing.snapshot()
    if (!selected || !typing) return null
    const dialog = selected.dialog
    return { chatId: typing.chatId, until: typing.until, ...(dialog.summary.kind === 'group' ? { names: (typing.uids ?? []).map(uid => dialog.participantNames[uid] || tr('멤버')) } : {}) }
  }
  // In the room: its chat is open, in front of this person (the same test as reading it), and it is a room the others
  // can see them in — not a secret chat, not the memo space. Anything else and the room is left.
  // #569: shared/account-tools.ts roomMarkShown.
  private markContacts: ReadonlySet<string> = new Set()
  private typedUnmarked = false
  private roomMarkShown(summary: DialogSummary): boolean {
    // The contacts as last read: a reconnect that reads them again does not take the mark back meanwhile.
    if (this.contacts.ready) this.markContacts = this.contacts.uids()
    return roomMarkShown(this.selfProfile.lastSeenRule, this.contacts.blocked, summary.participantUids.filter(uid => uid !== this.profile.uid), uid => this.markContacts.has(uid))
  }
  // The rule, the contacts or the blocked people changed: the open room is marked, or its mark taken back.
  private roomMarkChanged(): void {
    if (!this.roomPresence) return
    // Whom this account blocked decides whose writing it follows as well — and what it was itself writing to them is taken back.
    const open = this.selected?.dialog.summary
    if (open && blockedPeerOf(open, this.profile.uid, this.contacts.blocked)) this.stopTyping()
    this.syncPresence()
    if (open && !this.closed) this.followTyping(open)
    if (this.status === 'ready' && !this.closed) this.followListTyping()
  }
  // The header's «입력 중...» of the open room, and the list's (typingFollowed).
  private followTyping(summary: DialogSummary): void {
    if (!typingFollowed(summary, this.profile.uid, this.contacts.blocked)) { if (this.typing.room === summary.id) this.typing.clear(); return }
    if (this.typing.room !== summary.id && this.reader) this.typing.bind(summary.id, summary.kind === 'direct' ? this.directPeers([summary.id])[0] ?? null : null, this.reader)
  }
  private followListTyping(): void {
    this.listTyping.bind(this.locked ? [] : this.list.filter(dialog => typingFollowed(dialog, this.profile.uid, this.contacts.blocked)), this.locked ? null : this.reader)
  }
  private syncPresence(): void {
    const summary = this.selected?.dialog.summary
    const shown = summary && !this.closed && !this.locked && summary.kind !== 'secret' && !summary.id.startsWith('memo_') &&
      summary.participantUids.includes(this.profile.uid) && this.roomMarkShown(summary) ? summary.id : null
    const reading = this.events.canRead()
    // B7: the chat still open and only the window not reading (focus elsewhere for a moment) leaves late (room-presence.ts).
    this.roomPresence.set(shown && reading ? shown : null, Boolean(shown && !reading && this.roomPresence.room === shown))
  }
  // The composer's typing state for the open chat, written like iOS updateTypingStateIfNeeded.
  reportTyping(chatId: string, typing: boolean): void {
    const selected = this.selected?.dialog.summary, reader = this.reader
    if (this.closed || this.locked || !reader || !selected || selected.id !== chatId || selected.kind === 'secret' || chatId.startsWith('memo_') ||
      !selected.participantUids.includes(this.profile.uid) || !this.typing.shouldWrite(chatId, typing)) return
    if (selected.kind === 'direct' && blockedPeerOf(selected, this.profile.uid, this.contacts.blocked)) return
    const write = this.roomMarkShown(selected) ? reader.setChatWatcherTyping : reader.setTypingUnmarked
    this.typedUnmarked = write === reader.setTypingUnmarked
    void write.call(reader, chatId, this.profile.uid, typing, this.credentials.signal).catch(() => {})
  }
  private stopTyping(): void {
    const chatId = this.typing?.pendingStop(), reader = this.reader
    if (!chatId || !reader || !this.typing.shouldWrite(chatId, false)) return
    const write = this.typedUnmarked ? reader.setTypingUnmarked : reader.setChatWatcherTyping
    void write.call(reader, chatId, this.profile.uid, false, this.credentials.signal).catch(() => {})
  }
  deferredMessages(): DeferredMessagesSnapshot | null {
    const chatId = this.selected?.dialog.summary.id ?? this.pendingDeferred
    if (this.closed || this.locked || !chatId) return null
    const held = this.deferred.snapshot(chatId)
    if (!held) return null
    const snapshot = this.lateQueued.size ? { chatId, items: withLate(held.items, this.lateQueued) } : held
    // Contract attach-schedule: an attachment still going up (or refused) is listed as the queue lists it — «확인 중» or
    // «보내지 못했어요» — until the server's queue holds it.
    const shown = new Set(snapshot.items.map(item => `${item.kind}:${item.id}`))
    const uploading = this.delivery.queuedAttachments(chatId).filter(row => row.queued && !shown.has(`${row.queued.kind}:${row.id}`)).map(row => {
      const wire = row.wire as MediaSendWire, failed = row.state === 'failed'
      return { id: row.id, kind: row.queued!.kind, text: wire.type === 'file' ? '' : wire.type === 'image' ? wire.imageCaption ?? '' : wire.type === 'video' ? wire.videoCaption ?? '' : '',
        scheduledAt: row.queued!.scheduledAt, status: failed ? 'failed' as const : 'checking' as const, retry: failed || row.state === 'upload-failed',
        ...(wire.type === 'voice' ? { voice: { seconds: wire.voiceDuration ?? 0 } } : { media: { kind: wire.type as 'image' | 'video' | 'file', ...(wire.type === 'file' && row.upload?.name ? { name: row.upload.name } : {}),
          ...(wire.type === 'image' && (row.parts?.length ?? 0) > 1 ? { count: row.parts!.length } : {}) } }) }
    })
    return uploading.length ? { chatId, items: [...snapshot.items, ...uploading].sort((a, b) => (a.scheduledAt ?? Number.MAX_SAFE_INTEGER) - (b.scheduledAt ?? Number.MAX_SAFE_INTEGER) || a.id.localeCompare(b.id)) } : snapshot
  }
  // Contract attach-schedule «검토 정함 00:5x»: where a scheduled attachment goes — the open chat, its time (D2), the one
  // peer for «온라인시 보내기» (deferredTarget) — and never a 1:1 with a person this account blocked (Y1).
  private queuedSend(chatId: string, later: DeferredWhen): QueuedSend {
    // Review 11:3x Q3: a new 1:1 not made yet takes it too — its first upload makes the room (B548 directCreation) before
    // the queue document is written; «온라인시 보내기» waits for its one peer.
    const peer = this.delivery.pendingPeer(chatId)
    if (peer) {
      if (this.closed || this.locked || this.connection !== 'ready' || !this.reader) throw new Error(tr('대화를 다시 선택해 주세요.'))
      if (later.kind === 'scheduled') scheduleWindow(later.scheduledAt)
      if (blockedPeerOf(null, this.profile.uid, this.contacts.snapshot.blocked ?? null, peer)) throw new Error(tr('차단한 사용자입니다. 차단을 해제한 뒤 메시지를 보낼 수 있어요.'))
      return { kind: later.kind, scheduledAt: later.scheduledAt, recipientId: later.kind === 'online' ? peer : '' }
    }
    const target = this.deferredTarget({ chatId, kind: later.kind, scheduledAt: later.scheduledAt })
    if (blockedPeerOf(target.dialog, this.profile.uid, this.contacts.snapshot.blocked ?? null)) throw new Error(tr('차단한 사용자입니다. 차단을 해제한 뒤 메시지를 보낼 수 있어요.'))
    return { kind: later.kind, scheduledAt: later.scheduledAt, recipientId: target.recipientId }
  }
  // The uploaded attachment into the server's queue under its message's id (contract «쓰기»); no reader yet waits.
  private async writeQueuedAttachment(intent: StoredIntent): Promise<void> {
    const queued = intent.queued, reader = this.reader
    if (!queued || this.closed || this.locked || this.connection !== 'ready' || !reader) throw new NotEmitted()
    // Q3: a pending direct's room was made by the upload; the queued message goes to it, not as a first message naming its peer.
    const { peerUid: _peer, chatType: _type, ...wire } = intent.wire as unknown as Record<string, unknown>
    const fields = forwardQueueFields(wire, queued.kind, queued.scheduledAt, queued.recipientId)
    // Review 10:1x (#6): as a queued text's «다시 시도» (DeferredMessages.retry): already in the queue, or settled by the server
    // (users/{uid}/deferredOutcomes), answers it — nothing is written again; a refusal the server recorded fails the row.
    const check = this.deferredCheck(reader, queued.kind, intent.id, fields)
    if (await check.queued()) return
    const outcome = await check.outcome()
    if (outcome === 'sent') return
    if (outcome === 'rejected') throw Object.assign(new Error('queue refused'), { queueRefusal: 'QUEUE_REFUSED' })
    // Review 11:3x Q6: pressed in time (D2), up past it — written as it was, so the worker sends it on its next minute (TA
    // sends a passed one at once); the list and a notice say so.
    const late = queued.kind === 'scheduled' && (queued.scheduledAt ?? 0) <= Date.now()
    // Review 12-01 02:1x ① (R2): the document is written with exists:false; «already exists» under this id is the queued
    // send landing first (a lost answer, a press again) — read once more, it answers for itself.
    try { await check.create() }
    catch (error) { if ((error as { code?: number }).code !== grpcAlreadyExists || !(await check.queued())) throw error; return }
    // Self-review #7: cancelled while it was being written — what landed is taken away again, and (night queue 11-26) it is
    // neither noted late nor announced.
    if (this.queuedCancelled.delete(intent.id)) { await reader.deleteDeferredMessage(deferredCollections[queued.kind], intent.id, this.credentials.signal).catch(() => {}); return }
    if (late) { this.lateQueued.add(intent.id); this.events.queuedLate?.(intent.chatId) }
  }
  private readonly queuedCancelled = new Set<string>()
  private readonly lateQueued = new Set<string>()
  // Send menu «예약 전송» / «온라인시 보내기» (MorseDeferredOutgoingCoordinator.submit, text only).
  // Where a queued send goes, checked alike for the text and for the field's forward (contract F-forward «다름 5»): the
  // open chat, its time, and for «온라인시 보내기» the one peer.
  private deferredTarget(request: { chatId: string; kind: DeferredKind; scheduledAt: number | null }): DeferredTarget {
    const history = this.selected, reader = this.reader, dialog = history?.dialog.summary
    if (this.closed || this.locked || this.connection !== 'ready' || !reader || !dialog || dialog.id !== request.chatId || dialog.kind === 'secret' || !dialog.participantUids.includes(this.profile.uid)) {
      recordDeferredStep('chat-unavailable', `${request.kind} ${this.connection} reader=${reader ? 1 : 0} dialog=${dialog ? 1 : 0} same=${dialog?.id === request.chatId ? 1 : 0}`)
      throw new Error(tr('대화를 다시 선택해 주세요.'))
    }
    let recipientId = ''
    if (request.kind === 'scheduled') scheduleWindow(request.scheduledAt)
    else {
      // The server drains a recipient's queue when that person comes online. Review 11-23 13:4x: the share box's rule
      // (onlineSendRefusal, tdesktop CanScheduleUntilOnline) — a 1:1 with one other person, not an official account,
      // whose last seen is shown (the chat on screen's peer is watched, presence surface 'chat'); a peer who withdrew is none
      // (review 11-24 08:5x ①).
      recipientId = this.directPeers([dialog.id])[0] ?? ''
      const refusal = onlineSendRefusal({ chatId: dialog.id, kind: dialog.kind, official: Boolean(dialog.official), peerDeleted: Boolean(dialog.peerDeleted), peerUid: recipientId || null, peer: recipientId ? this.presence.snapshot()[recipientId] : null }, `memo_${this.profile.uid}`)
      if (refusal) {
        recordDeferredStep('online-refused', refusal)
        throw new Error(onlineSendRefusalText(refusal))
      }
    }
    return { reader, dialog, recipientId }
  }
  async sendDeferred(request: DeferredSendRequest): Promise<'done'> {
    const target = this.deferredTarget(request)
    await this.writeDeferredText(target, request)
    return 'done'
  }
  // The composer's text into the server's queue: the menu's own send, and the text before a forward's copies (review
  // 18:0x F4 — written only once all the copies are made).
  private async writeDeferredText({ reader, dialog, recipientId }: DeferredTarget, request: DeferredSendRequest): Promise<void> {
    const text = outgoingText(request.text)
    if (request.reply) this.draftReply.validate(dialog.id, request.reply)
    const fields = deferredFields(request, this.profile.uid, text, recipientId), collection = deferredCollections[request.kind]
    // N-36: the row «확인 중» while this is on its way, kept when its result is lost (DeferredMessages.submit).
    try {
      await this.deferred.submit({ chatId: dialog.id, kind: request.kind, id: request.messageId, text, scheduledAt: request.scheduledAt, fields },
        () => reader.createDeferredMessage(collection, request.messageId, fields, this.credentials.signal),
        () => reader.deleteDeferredMessage(collection, request.messageId, this.credentials.signal))
    }
    catch (error) {
      const failure = error as { uncertain?: boolean; code?: number }
      // The code only (review 11-05 16:2x): a write's detail can name a document path.
      recordDeferredStep('create-failed', `${request.kind} grpc-${failure.code ?? 0}`)
      throw new Error(failure.uncertain ? tr('예약 결과를 확인하지 못했습니다. 예약된 메시지 목록을 확인해 주세요.') : tr('메시지를 보내지 못했어요.'))
    }
    if (request.reply) await this.draftReply.cancel(dialog.id, request.reply.selectionId).catch(() => {})
  }
  // The second try's questions about one queued id (N-36 «다시 시도», and a forward's copy scheduled again — F6).
  private deferredCheck(reader: FirestoreReader, kind: DeferredKind, messageId: string, fields: LocalDeferred['fields']): DeferredCheck {
    const collection = deferredCollections[kind], signal = this.credentials.signal
    return {
      queued: async () => Boolean(await this.queueDocument(reader, kind, messageId)),
      outcome: async () => {
        const doc = await reader.getDocument(`${documents}/users/${this.profile.uid}/deferredOutcomes/${kind}_${messageId}`, signal)
        const state = doc ? stringField(doc.fields, 'state', 16) : ''
        return state === 'sent' ? 'sent' : doc ? 'rejected' : null
      },
      create: () => reader.createDeferredMessage(collection, messageId, fields, signal),
      remove: () => reader.deleteDeferredMessage(collection, messageId, signal)
    }
  }
  // Contract F-forward «다름 5»: the send menu's scheduled and online rows queue the field's forward too, once
  // forward_media_share is on (the copies need the share; off, the rows wait for text and the field keeps its forward).
  forwardScheduleAvailable(): Promise<boolean> {
    return this.closed || this.locked ? Promise.resolve(false) : this.shareSwitch().catch(() => false)
  }
  // The field's forward queued after the text (compose.tsx sendLater queues the text first): read again, shared into this
  // chat, each copy written to the server's queue in order; the field is cleared once all are there, and keeps the
  // forward when any is refused or fails (the ones written stay in the list, where they can be cancelled).
  async scheduleForwardDraft(request: ForwardScheduleRequest): Promise<ForwardScheduleResult> {
    const target = this.deferredTarget(request), { reader, dialog } = target
    const held = this.forwardDrafts.get(dialog.id)
    if (!held) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    const text: DeferredSendRequest | null = request.text ? { chatId: dialog.id, messageId: request.text.messageId, kind: request.kind, text: request.text.text,
      scheduledAt: request.scheduledAt, silent: request.silent, reply: request.text.reply } : null
    if (text) { outgoingText(text.text); if (text.reply) this.draftReply.validate(dialog.id, text.reply) }
    // Self-review F1: one forward at a time — a send (now) or another schedule waits for this one, and this one for them.
    if (this.forwardPreparation || this.forwardBusy) throw new Error(tr('이전 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    this.forwardBusy = true
    try {
      if (!await this.shareSwitch()) throw new Error(tr('이 전달은 지금 보내기로만 할 수 있습니다.'))
      const signal = AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35000)])
      const sources = await this.readForwardDraft(held, signal)
      if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
      // Contract «검토 정함 18:2x» (F3): all gone — the field empties and the text goes alone, with the send's words for
      // originals gone; some gone — refused whole, nothing written.
      const left = draftSourcesLeft(held.sources.length, sources.length)
      if (left === 'gone') {
        this.forwardDrafts.clear(dialog.id, held.revision)
        const gone = tr('전달하지 못했어요. 메시지를 다시 골라 주세요.')
        if (!text) throw new Error(gone)
        await this.writeDeferredText(target, text)
        return { partial: gone }
      }
      if (left === 'some') throw new Error(tr('이 전달은 지금 보내기로만 할 수 있습니다.'))
      // Review 18:0x F4: every copy made first — shared, built, checked — and nothing written, the text neither, if one
      // cannot go. Self-review F2: they take the held draft's option, and none is made once the bar was closed or changed.
      const entries = await prepareForwardCopies({ uid: this.profile.uid, chatId: dialog.id, sourceChatId: held.sourceChatId, draftKey: held.key, kind: request.kind,
        scheduledAt: request.scheduledAt, recipientId: target.recipientId, silent: request.silent, drop: held.drop, sources,
        still: () => this.forwardDrafts.get(dialog.id)?.revision === held.revision,
        share: async ids => this.forwardShare(held.sourceChatId, [dialog.id]).objects(ids, signal),
        prepare: (step, silent) => prepareForwardBatch(this.credentials, () => sources, 1, signal, () => {}, this.forwardStickerReference, step, silent) })
        .catch((error: unknown): never => { throw forwardScheduleFailure(error, request.kind) })
      // Again after {partial} (F6 · 19:4x): what is taken is skipped; one the server refused cannot go into the queue under its
      // id again, so the whole goes «지금 보내기» only — refused before anything is written.
      const states = await this.forwardCopyStates(reader, dialog.id, entries.map(entry => entry.id))
      if (!copiesWritable(states)) throw new Error(tr('이 전달은 지금 보내기로만 할 수 있습니다.'))
      // Then the text, then the copies, each its own write (review 17:4x).
      if (text) await this.writeDeferredText(target, text)
      const kind = request.kind
      try {
        await writeForwardCopies(entries, states, this.copyWriter(reader, dialog.id, kind), this.forwardCopiesTried)
      } catch (error) {
        // The text is queued (the composer clears it); the field keeps the forward, and scheduling it again writes only
        // what is not queued yet (F6).
        const failure = forwardScheduleFailure(error, request.kind)
        if (text) return { partial: failure.message }
        throw failure
      }
      this.forwardDrafts.clear(dialog.id, held.revision)
    } finally { this.forwardBusy = false }
    return 'done'
  }
  // How a forward's copies go into one chat's queue, each its own write (writeForwardCopies). Self-review A1 · A3: a lost copy
  // is tried again in the queue it was written to, with the fields it went with; a refusal it finds closes it.
  private copyWriter(reader: FirestoreReader, chatId: string, kind: DeferredKind): Parameters<typeof writeForwardCopies>[2] {
    const collection = deferredCollections[kind]
    return {
      retry: async entry => {
        const own = this.deferred.localEntry(chatId, 'scheduled', entry.id) ? 'scheduled' as const : 'online' as const
        await this.deferred.retry(chatId, own, entry.id, this.deferredCheck(reader, own, entry.id, this.deferred.localEntry(chatId, own, entry.id)!.fields))
        return this.deferred.localEntry(chatId, own, entry.id)?.state === 'rejected' ? 'closed' : 'taken'
      },
      submit: entry => this.deferred.submit(entry, () => reader.createDeferredMessage(collection, entry.id, entry.fields, this.credentials.signal),
        () => reader.deleteDeferredMessage(collection, entry.id, this.credentials.signal))
    }
  }
  // Contract «다름 6»: a chat the share box queues into — one the box lists (forwardDestination), and for «온라인시 보내기»
  // each chosen 1:1 whose last seen is shown, not an official account (tdesktop CanScheduleUntilOnline,
  // history_view_schedule_box.cpp:299-308; every one chosen, review 09:5x ①).
  private sheetTarget(chatId: string, kind: DeferredKind): { chatId: string; recipientId: string } {
    const target = this.forwardDestination(chatId, true)
    if (!target) throw new Error(tr('전달 대상이 변경되었습니다. 대화를 다시 확인해 주세요.'))
    if (kind === 'scheduled') return { chatId, recipientId: '' }
    const peer = this.directPeers([chatId])[0] ?? ''
    const refusal = onlineSendRefusal({ chatId, kind: target.kind, official: Boolean(target.official), peerUid: peer || null, peer: peer ? this.presence.snapshot()[peer] : null }, `memo_${this.profile.uid}`)
    if (refusal) throw new Error(onlineSendRefusalText(refusal))
    return { chatId, recipientId: peer }
  }
  // Contract F-forward «다름 6» (review 11-20 09:1x): the share box's «예약 전송» · «리마인더 설정» · «온라인시 보내기» —
  // tdesktop's ShareBox::submit(options) forwards into every chat chosen with the schedule date and silence
  // (share_box.cpp:1865-1880), and no chat's field is opened. The originals are read again (one gone refuses all); every chat's
  // copies are made, each chat shared into once, and checked before anything is written (F4 over the chats); then each chat's
  // copies are written in order, a millisecond apart. No text. The ids are the box's (pressed again, the same — F6); a field's
  // draft («받는 이 바꾸기») keeps its own, as the composer's schedule names them, and leaves its field once all are queued.
  async scheduleForwardSheet(request: ForwardSheetScheduleRequest): Promise<ForwardScheduleResult> {
    const reader = this.reader
    if (this.closed || this.locked || this.connection !== 'ready' || !reader) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
    if (request.kind === 'scheduled') scheduleWindow(request.scheduledAt)
    const targets = request.targets.map(chatId => this.sheetTarget(chatId, request.kind))
    const draftChatId = 'draftChatId' in request.items ? request.items.draftChatId : null
    const held = draftChatId ? this.forwardDrafts.get(draftChatId) : null
    if (draftChatId && !held) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
    const run = held ? { sourceChatId: held.sourceChatId, sources: held.sources, key: held.key, drop: held.drop }
      : { sourceChatId: (request.items as { sources: ForwardSource[] }).sources[0]!.chatId, sources: (request.items as { sources: ForwardSource[] }).sources, key: `sheet:${request.id}`, drop: null }
    if (this.forwardPreparation || this.forwardBusy) throw new Error(tr('이전 전달 준비가 끝난 뒤 다시 시도해 주세요.'))
    this.forwardBusy = true
    try {
      if (!await this.shareSwitch()) throw new Error(tr('이 전달은 지금 보내기로만 할 수 있습니다.'))
      const signal = AbortSignal.any([this.credentials.signal, AbortSignal.timeout(35000)])
      const sources = await this.readForwardDraft(run, signal)
      if (this.closed || this.locked) throw new Error(tr('계정과 화면 잠금 상태를 확인해 주세요.'))
      if (draftSourcesLeft(run.sources.length, sources.length) !== 'all') throw new Error(tr('전달하지 못했어요. 메시지를 다시 골라 주세요.'))
      const still = (): boolean => !this.closed && !this.locked && (!held || this.forwardDrafts.get(draftChatId!)?.revision === held.revision)
      const made: { chatId: string; entries: ForwardCopyEntry[] }[] = []
      for (const target of targets) {
        const entries = await prepareForwardCopies({ uid: this.profile.uid, chatId: target.chatId, sourceChatId: run.sourceChatId, draftKey: run.key, kind: request.kind,
          scheduledAt: request.scheduledAt, recipientId: target.recipientId, silent: request.silent, drop: run.drop, sources, still, comment: request.comment,
          share: async ids => this.forwardShare(run.sourceChatId, [target.chatId]).objects(ids, signal),
          prepare: (step, silent) => prepareForwardBatch(this.credentials, () => sources, 1, signal, () => {}, this.forwardStickerReference, step, silent) })
          .catch((error: unknown): never => { throw forwardScheduleFailure(error, request.kind) })
        made.push({ chatId: target.chatId, entries })
      }
      const states = new Map<string, CopyState>()
      for (const { chatId, entries } of made) for (const [id, state] of await this.forwardCopyStates(reader, chatId, entries.map(entry => entry.id))) states.set(id, state)
      if (!copiesWritable(states)) throw new Error(tr('이 전달은 지금 보내기로만 할 수 있습니다.'))
      // A write that fails ends it there: the box stays, and pressing again writes only what is not queued yet (F6).
      // Self-review ②: once the writes began, some copies may be queued — {partial}, so the box sends nothing now.
      try {
        for (const { chatId, entries } of made) await writeForwardCopies(entries, states, this.copyWriter(reader, chatId, request.kind), this.forwardCopiesTried)
      } catch (error) {
        forwardScheduleFailure(error, request.kind)
        return { partial: tr('일부만 예약됐어요. 각 대화의 예약된 메시지를 확인해 주세요.') }
      }
      if (held) this.forwardDrafts.clear(draftChatId!, held.revision)
    } finally { this.forwardBusy = false }
    return 'done'
  }
  async cancelDeferred(chatId: string, kind: DeferredKind, messageId: string): Promise<'done'> {
    // Night queue 11-26 (iOS lateMessageIds): a cancel, or a failed row dropped, ends its late note.
    this.lateQueued.delete(messageId)
    // Contract attach-schedule: one still going up is taken off this device's queue. Self-review #7: a write in flight is
    // taken away once it lands (writeQueuedAttachment), and what the server's queue already holds is deleted below.
    if (this.delivery.queuedAttachments(chatId).some(row => row.id === messageId && row.queued?.kind === kind)) {
      this.queuedCancelled.add(messageId)
      await this.delivery.discard(chatId, messageId).catch(() => {})
      if (!this.deferred.queued(chatId, kind, messageId)) return 'done'
    }
    const reader = this.reader
    if (this.closed || this.locked || !reader || !this.deferredOpen(chatId) || !this.deferred.has(chatId, kind, messageId)) throw new Error(tr('예약된 메시지를 다시 확인해 주세요.'))
    const remove = () => reader.deleteDeferredMessage(deferredCollections[kind], messageId, this.credentials.signal)
    try {
      if (!this.deferred.queued(chatId, kind, messageId) && this.deferred.localEntry(chatId, kind, messageId)) await this.deferred.cancelLocal(chatId, kind, messageId, remove)
      else await remove()
    } catch { throw new Error(tr('예약을 취소하지 못했어요')) }
    this.eventReminders?.cancel([messageId])
    return 'done'
  }
  // N-36 «다시 시도»: one whose result was lost goes again under the same id — unless the server's queue or its outcome
  // (users/{uid}/deferredOutcomes/{kind}_{id}, which only the server writes) already answers for it.
  async retryDeferred(chatId: string, kind: DeferredKind, messageId: string): Promise<'done'> {
    const row = this.delivery.queuedAttachments(chatId).find(each => each.id === messageId && each.queued?.kind === kind)
    if (row) {
      // Self-review #4: refused or late → into the queue again, its time checked again (D2); a failed upload → upload again.
      // 2-18 release review M2: not one whose answer was lost (QUEUE_UNKNOWN) — its write reads the queue and the outcome
      // first and writes a late one as it was (writeQueuedAttachment, Q6).
      if (row.state === 'failed' && row.reason !== 'QUEUE_UNKNOWN' && row.queued?.kind === 'scheduled' && (row.queued.scheduledAt ?? 0) <= Date.now()) throw new Error(tr('예약 시간은 지금 이후 1년 안으로 골라 주세요.'))
      await (row.state === 'failed' ? this.delivery.retryQueued(chatId, messageId) : this.delivery.retry(chatId, messageId))
      return 'done'
    }
    const reader = this.reader, entry = this.deferred.localEntry(chatId, kind, messageId)
    if (this.closed || this.locked || this.connection !== 'ready' || !reader || !this.deferredOpen(chatId) || !entry) throw new Error(tr('예약된 메시지를 다시 확인해 주세요.'))
    try {
      await this.deferred.retry(chatId, kind, messageId, this.deferredCheck(reader, kind, messageId, entry.fields))
    } catch (error) {
      const failure = error as { uncertain?: boolean; code?: number; detail?: string }
      // The code only: a write's detail can name a document path, and with it an id (review 11-05 16:2x).
      recordDeferredStep('retry-failed', `${kind} grpc-${failure.code ?? 0}`)
      throw new Error(failure.uncertain ? tr('예약 결과를 확인하지 못했습니다. 예약된 메시지 목록을 확인해 주세요.') : tr('메시지를 보내지 못했어요.'))
    }
    return 'done'
  }
  private pinLimit(): number { return this.selfProfile.snapshot.profile?.premium ? premiumPinLimit : freePinLimit }
  pinnedMessages(): PinnedMessagesSnapshot | null {
    const history = this.selected
    return this.closed || this.locked || !history ? null : this.pins.snapshot(history.dialog.summary.id, this.pinLimit())
  }
  // Message menu «고정»/«고정 해제» (ChatRoomView togglePinForMe / togglePinForAll).
  async pinMessage(request: PinMessageRequest): Promise<'done'> {
    const history = this.selected, reader = this.reader, chatId = request.chatId
    // P2 gaps-84 P3 (iOS toggleBookmark): a pin for me is kept on this device, offline too; only one for everyone needs the connection.
    if (this.closed || this.locked || (request.scope === 'all' && (this.connection !== 'ready' || !reader)) || !history || history.dialog.summary.id !== chatId || history.dialog.summary.kind === 'secret') throw new Error(tr('대화를 다시 선택해 주세요.'))
    const current = this.pins.pinned(chatId, request.messageId)
    if (request.pin) {
      const message = history.snapshot.messages.find(item => item.id === request.messageId)
      if (!message || !message.version || !message.serverConfirmed || message.system || message.encrypted) throw new Error(tr('고정할 수 있는 메시지가 아닙니다.'))
      if (!current && this.pins.count(chatId) >= this.pinLimit()) throw new Error(tr('메시지는 최대 {0}개까지 고정할 수 있어요.', [this.pinLimit()]))
    }
    if (request.scope === 'me') { await this.pins.setForMe(chatId, request.messageId, request.pin); return 'done' }
    // Release security pass 12-01 P3: who may pin for everyone, as the window asks it (#100 canPinForAll).
    // The room as the list has it now (a right granted or taken since it was opened), as the window's menu reads it.
    if (!canPinForAll(this.index.get(chatId)?.summary ?? history.dialog.summary, this.profile.uid)) throw new Error(tr('고정 방식을 다시 선택해 주세요.'))
    // #906: one kept for this account alone, or one in a room with someone this account blocked, is pinned for everyone on this device only (§9-6 of
    // contracts/blocked-peer-answer-draft.md): the room document is read by both.
    const summary = this.index.get(chatId)?.summary ?? history.dialog.summary
    if (request.pin ? this.held.has(chatId, request.messageId) || blockedPeerOf(summary, this.profile.uid, this.contacts.blocked) : this.pins.forAllHere(chatId, request.messageId)) {
      await this.pins.setForAllHere(chatId, request.messageId, request.pin)
      if (request.pin || !summary.pinnedForAll?.includes(request.messageId)) return 'done'
    }
    this.pins.expectForAll(chatId, request.messageId, request.pin)
    try { await reader!.setPinnedForAll(chatId, request.messageId, request.pin, this.credentials.signal) }
    catch (error) {
      this.pins.forgetExpected(request.messageId)
      throw new Error(pinForAllFailureText(error, request.pin))
    }
    return 'done'
  }
  jumpPinned(chatId: string, messageId: string): Promise<HistorySnapshot> {
    if (this.closed || this.connection !== 'ready' || this.status !== 'ready' || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const target = this.pins.position(chatId, messageId)
    if (!target) throw new Error(tr('고정된 메시지를 확인할 수 없습니다.'))
    return this.selected.jump(target)
  }
  // B343: whether the server translates for this account now (the switch above), and its translations of received text in
  // the open chat — the same messages translationSource allows, by id (the server reads them itself).
  serverTranslationOn(): boolean { return !this.closed && !this.locked && this.serverTranslation }
  async translateOnServer(chatId: string, messageIds: readonly string[], target?: string): Promise<Record<string, TranslationResult>> {
    const items = messageIds.map(id => ({ id, text: this.translationSource(chatId, id) }))
    if (!this.serverTranslationOn()) return Object.fromEntries(items.map(item => [item.id, { status: 'unavailable' } as TranslationResult]))
    return Object.fromEntries(await this.serverTranslator.translate(chatId, items, translationTarget(target)))
  }
  // A text message in the open chat to translate — the menu's «번역» on any of them, one's own too (B356); «전체번역»
  // asks only for received ones (the window's translatableOnScreen).
  translationSource(chatId: string, messageId: string): string {
    // B343b: a 1:1 inquiry room's message (its key is inquiryQueueChatId), as a chat's — the same rule (menuTranslatable).
    const room = translationRoom(chatId)
    if (room.kind === 'inquiry') {
      const item = this.closed || this.locked ? null : this.channelInquiries.openMessage(room.roomId, messageId)
      // Caption translation: the words are the ones the window draws (inquiryChatMessage — a caption as its text, a photo
      // with no attachment as a text «사진\n…»), so the menu, the source and the bubble agree (review 11-21 23:0x #2).
      const shown = item ? inquiryChatMessage(item, room.roomId) : null
      if (!shown || !menuTranslatable(shown, 'inquiry')) throw new Error(tr('번역할 수 있는 메시지가 아닙니다.'))
      return translationText(shown, 'inquiry')
    }
    const history = this.selected
    if (this.closed || this.locked || !history || history.dialog.summary.id !== chatId || history.dialog.summary.kind === 'secret') throw new Error(tr('대화를 다시 선택해 주세요.'))
    const message = history.snapshot.messages.find(item => item.id === messageId)
    if (!message || !menuTranslatable(message, history.dialog.summary.kind)) throw new Error(tr('번역할 수 있는 메시지가 아닙니다.'))
    return translationText(message, history.dialog.summary.kind)
  }
  // backlog #228: what a voice message's sender has written in this chat, newest first — the language it is written out in
  // (shared/voice-transcript-locale.ts). Only the open chat's loaded messages; a secret chat, an inquiry room or a voice
  // message not on screen gives none (the app's language, as before).
  // backlog #228 v3 (review 12-07 09:5x, iOS 7160c1e4 transcriptLanguageTexts): the sender's latest texts, and the other
  // side's — the room's others, neither the sender nor this account — newest first, up to 20 each.
  voiceSpeakerTexts(chatId: string, messageId: string): { sender: string[]; others: string[] } {
    const history = this.selected, none = { sender: [], others: [] }
    if (this.closed || this.locked || !history || history.dialog.summary.id !== chatId || history.dialog.summary.kind === 'secret') return none
    const messages = history.snapshot.messages, voice = messages.find(item => item.id === messageId)
    // Review 14:4x (the three apps' rule): one's own voice message is written out in the app's language.
    if (!voice || voice.senderId === this.profile.uid) return none
    const texts: string[] = [], others: string[] = []
    for (let index = messages.length - 1; index >= 0 && (texts.length < speakerTextLimit || others.length < speakerTextLimit); index--) {
      const item = messages[index]!
      if (item.kind !== 'text' || item.system || !item.text.trim()) continue
      if (item.senderId === voice.senderId) { if (texts.length < speakerTextLimit) texts.push(item.text) }
      else if (item.senderId !== this.profile.uid && others.length < speakerTextLimit) others.push(item.text)
    }
    return { sender: texts, others }
  }
  selectReply(chatId: string, messageId: string, version: string): Promise<void> {
    if (!this.contextMessage(chatId, messageId, version)?.reply) throw new Error(tr('답장할 최신 메시지를 다시 선택해 주세요.'))
    return this.draftReply.select(chatId, messageId)
  }
  cancelReply(chatId: string, selectionId: string): Promise<void> {
    if (this.closed || this.locked || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
    return this.draftReply.cancel(chatId, selectionId)
  }
  // Backlog #56 (tdesktop Manager::notificationReplied, window/notifications_manager.cpp:1417-1458): a reply written in this
  // account's notification goes into its chat as the person's own text — in a group as a reply to the notified message
  // (:1425-1434; a 1:1's stays plain), in its topic — and the chat is read to it, as sending reads it (ApiWrap::sendAction
  // readTillEnd, apiwrap.cpp:3838-3852). Not while the app is locked; the composer is left as it is.
  // readTo: the newest of the chat's notifications the reply took away (notifications.ts newestShown, 1-21 review ⑥).
  // Review 11-30 18:0x ④: what is not queued refuses, and the notification says so (notifications.ts replyFailed); the read
  // after a queued reply is its own matter and does not make the reply a failure.
  async notificationReply(chatId: string, message: { id: string; position: MessagePosition; categoryId?: string }, text: string, readTo: MessagePosition = message.position): Promise<void> {
    if (this.closed || this.locked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const dialog = this.index.get(chatId)
    if (!dialog) throw new Error(tr('대화를 다시 선택해 주세요.'))
    if (blockedPeerOf(dialog.summary, this.profile.uid, this.contacts.snapshot.blocked ?? null)) throw new Error(tr('차단한 사용자입니다. 차단을 해제한 뒤 메시지를 보낼 수 있어요.'))
    await this.delivery.enqueueNoticeReply(chatId, text, randomUUID(), dialog.summary.kind === 'direct' ? undefined : message.id, message.categoryId)
    await this.reads.observePressed(chatId, readTo).catch(() => {})
  }
  // «읽음으로 표시» in a notification: the chat read to the newest notified message, decided by the press (ReadSync.observePressed).
  async notificationRead(chatId: string, position: MessagePosition): Promise<void> {
    if (this.closed || this.locked || !this.index.has(chatId)) return
    await this.reads.observePressed(chatId, position)
  }
  async sendText(chatId: string, text: string, id: string, reply: ReplyBinding | null = null, silent = false, event?: EventFields, note?: NoteFields): Promise<void> {
    if (this.locked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    await this.delivery.enqueue(chatId, text, id, reply, () => {
      if (this.locked || this.selected?.dialog.summary.id !== chatId) throw new Error(tr('대화를 다시 선택해 주세요.'))
      this.draftReply.validate(chatId, reply!)
    }, silent, event, note)
    this.cloudDrafts.sent(chatId)
    await this.draftReply.refresh(chatId)
  }
  // #1191: a poll made in a room, in answer to what its field answers. It goes to its own room, whichever is on screen by now: a notification pressed while
  // it was written opened another. The queue holds the answer to the room's own (requireReply); the open room's is checked whole first.
  async sendPoll(chatId: string, poll: PollDraft, id: string, reply: ReplyBinding | null = null): Promise<void> {
    if (this.locked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    await this.delivery.enqueuePoll(chatId, poll, id, reply, () => {
      if (this.closed || this.locked) throw new Error(tr('대화를 다시 선택해 주세요.'))
      if (reply && this.selected?.dialog.summary.id === chatId) this.draftReply.validate(chatId, reply)
    })
    await this.draftReply.refresh(chatId)
  }
  retry(chatId: string, id: string) { return this.delivery.retry(chatId, id) }
  discard(chatId: string, id: string) { return this.delivery.discard(chatId, id) }
  // B423 — tdesktop Stories::applyDeleted (data_stories.cpp:899), the one place a story is dropped once the server says
  // its media is not there: the row, the chat header's ring and the stories fetched ahead lose it (story-bar.ts), an open
  // list loses it and its viewer closes if it is on screen (peer-stories.ts, channel-stories.ts), and it is not asked for
  // again while its copy stays.
  private storyDeleted(storyPath: string, source: 'viewer' | 'row' | 'channel'): void {
    if (this.closed) return
    if (!this.storyBarApi.gone(storyPath)) recordStoryStep('story-deleted', `source=${source}`)
    this.storyBarApi.applyDeleted(storyPath)
    this.peerStories.applyDeleted(storyPath)
    this.channelStories.applyDeleted(storyPath)
    this.events.changed()
  }
  // B416 B: whether the stories row is on screen in a visible window (the renderer says so, as for channel stories).
  setStoryRowShown(shown: boolean): void {
    if (this.closed || this.storyRowShown === shown) return
    this.storyRowShown = shown
    if (shown) this.storyPreloader.poke(); else this.storyPreloader.pause()
  }
  async close(purge: boolean): Promise<void> {
    if (this.closed) return
    this.keptHistories.clear(); this.keptSharedMedia.clear(); this.settleListed(false)
    this.roomPresence.close(); this.closed = true; this.chatFlags.close(); this.dialogPreferenceSends.close(); this.held.close(); this.firstList.cleared(); this.widerBlocks.close(); this.folderChanges.close(); this.noteChanges.close(); this.leftNames.close(); this.viewerNames.close(); this.openingRooms.close(); this.videoFrames.close(); this.roundLoops.end(); this.channelFilms.end(); clearTimeout(this.listRetry); if (this.rowExpiryTimer) clearTimeout(this.rowExpiryTimer); this.stopReachability(); this.userpics.close(); this.photoAddresses.close(); this.mediaFiles.close(); this.eventReminders?.close(); const presenceClose = this.presence.close(); const peopleClose = this.channelPeople.close(); const storyClose = this.ownStories.close(), noteClose = this.spaceNotes.close(); this.channelNewPosts.close(); this.channels.close(); this.channelHome.closeAll(); this.hiddenPosts.close(); this.channelStories.close(); this.channelInquiries.close(); void this.inquirySends.close(); void this.channelOperations.close(); void this.historyClears.close(); void this.hiddenUploads.close(); this.hiddenRowLines.close(); this.expiredRowLines.close(); this.inquiryRows.close(); this.inquiryNotifications.close(); this.peerPhotos.dispose(); this.folders.close(); this.joinApprovals.close(); this.dialogPreferences.close(); this.cloudDrafts.close(); this.discussionAvatars.close(); this.personalChannels.close(); this.postCards.close(); this.deletedPhotos.close(); this.photoPreviews.close(); this.sendingMedia.clear(); this.hiddenChats.close(); this.hiddenMessages.close(); this.chatFlags.close(); this.topicDeletions.close(); this.channelReadMarks.close(); this.contactFlags.close(); this.stickerPacks.close(); this.stickerLibrary.close(); this.serverTranslator.close(); this.storyBarApi.close(); this.storyPreloader.close(); this.stop(); this.selfProfile.connection(false); this.contacts.connection(false); this.clearVisible('loading')
    this.discussionJoin.pause(); this.commentCreation.pause(); this.postCreation.pause(); this.inquirySends.pause(); this.channelOperations.pause(); this.historyClears.pause(); this.hiddenUploads.pause(); this.channelCreation.pause(); this.noteCreation.pause(); this.storyCaptionSave.pause(); this.storyRemoval.pause(); this.storyPrivacyMove.pause(); this.storyHiddenChange.pause(); this.storyReplyDraft.pause(); this.storyPublication.pause(); this.storyVideoUpload.pause(); this.noteEditComparison.pause(); this.storyHiddenAudience.pause(); this.storyViewRecords.pause(); this.peerStories.pause(); this.peerStoryPhoto.pause(); this.peerStoryVideo.pause(); this.peerStoryPhotoAudio.pause(); 
    await storyClose
    await noteClose
    await presenceClose
    await peopleClose
    await this.voiceDraftStorage.close();await this.backgroundStorage.close()
    await this.postCreation.close()
    this.storyMedia.close()
    await this.peerStoryVideo.close()
    await this.peerStoryPhoto.close()
    await this.peerStoryPhotoAudio.close()
    this.peerStories.dispose()
    await this.storyViewRecords.close()
    await this.storyHiddenAudience.close()
    this.noteEditComparison.close()
    await this.storyVideoUpload.close()
    await this.storyPublication.close()
    await this.storyHiddenChange.close()
    await this.storyReplyDraft.close()
    await this.storyPrivacyMove.close()
    await this.storyRemoval.close()
    await this.storyCaptionSave.close()
    await this.noteTextSaves.close()
    await this.noteCreation.close()
    await this.channelCreation.close()
    await this.commentCreation.close()
    await this.discussionJoin.close()
    await this.channelJoinDecisions.close()
    await this.channelAccess.close()
    await this.channelPhotoUpload.close()
    await this.groupPhotoUpload.close()
    await this.forwardPreparation?.task?.catch(() => {})
    await this.participantAdd.close()
    await this.groupName.close()
    await this.groupAnnouncement.close()
    await this.memberRightsEditor.close()
    await this.dialogAvatars.close(); await this.groupPhoto.close(); await this.groupPhotoEditor.close()
    await this.dialogPins.close()
    await this.manualUnread.close()
    await this.contacts.close()
    await this.channelPublicPreview.close()
    this.channelDiscovery.close()
    await this.contactDiscovery.close()
    await this.selfProfile.close()
    this.reactionSettingsWatch?.stop(); this.reactionSettingsWatch = null
    await this.notifications.close()
    this.videosAhead.close()
    await this.media.close()
    await this.files.close(purge)
    await this.reads.close()
    this.contentReads.close(); this.contentReadList.close()
    await this.actions.close()
    await this.delivery.close(purge)
  }
}

// MorseChatForumFirestore.categoriesToFirestore: sorted, icon and isGeneral only when set.
function forumCategoriesValue(categories: ForumCategory[]): WireObject {
  return { arrayValue: { values: [...categories].sort((a, b) => a.sortOrder - b.sortOrder).map(category => ({ mapValue: { fields: {
    id: { stringValue: category.id }, name: { stringValue: category.name }, sortOrder: { integerValue: String(category.sortOrder) },
    ...(category.icon ? { icon: { stringValue: category.icon } } : {}), ...(category.isGeneral ? { isGeneral: { booleanValue: true } } : {}) } } })) } }
}

// A room's last message time as the list showed it (lastMessageAt): the A4 boundary is found at or before it.
function seenTop(top: MessagePosition | null | undefined): { seconds: number; nanoseconds: number } | null {
  return top && (top.seconds > 0 || top.nanoseconds > 0) ? { seconds: top.seconds, nanoseconds: top.nanoseconds } : null
}

// Each source of a batch with the message it becomes in every target, in the batch's order.
function batchStickerTargets(request: ForwardBatchRequest): { source: ForwardSource; messageIds: string[] }[] {
  return request.sources.map((source, index) => ({ source, messageIds: request.targets.map(target => target.messageIds[index]!) }))
}
