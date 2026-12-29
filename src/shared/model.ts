// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { defaultChatTheme, type ChatThemeId } from './chat-themes'
import type { MotionStrength } from './chat-motion'
import type { StoryReplyWireFields } from './story-reply-send'
import type { EventWire } from './event-date'
import type { NoteWire } from './note-message'
import type { DiscussionJoinRequest, DiscussionJoinAction, DiscussionJoinSnapshot } from './channel-discussion-join'
import type { MemberLimits } from './member-limits'
import type { ChannelJoinDecisionRequest, ChannelJoinDecisionAction, ChannelJoinDecisionSnapshot } from './channel-join-decisions'
import type { ChannelAccessRequest, ChannelAccessAction, ChannelAccessEditSnapshot } from './channel-access-edit'
import type { ChannelPhotoBinding, ChannelPhotoUploadRequest, ChannelPhotoUploadAction, ChannelPhotoUploadSnapshot } from './channel-photo-upload'
import type { ShortcutCommand } from './shortcuts'
import type { Language } from './i18n'
import type { LeftPlace } from './left-place'
import type { AuthenticationBridge, AuthenticationSnapshot } from './auth'
import { cacheLimitsDefaults } from './cache-limits'
import { autoDownloadSettingsDefaults } from './auto-download-defaults'
import type { OutgoingSnapshot, PendingDirect } from './delivery'
import type { PollWire } from './poll-draft'
import type { PostReadMark, ReadCursor, ReadSyncState } from './read-receipts'
import type { MessageActionRequest, MessageActionsSnapshot, ReactionSummary } from './message-actions'
import type { AttachmentSummary, MediaReady, MediaRequest } from './media'
import type { AttachmentDraft, AttachmentPickMode, AttachmentDropMode } from './uploads'
import type { NotificationStatus } from './notifications'
import type { SearchSnapshot } from './search'
import type { BioEdit, BioSaveResult, ProfileSnapshot } from './profile'
import type { ContactsSnapshot, ContactSearchSnapshot } from './contacts'
import type { ContactDetailsEdit } from './contact-details'
import type { ReplyBinding, ReplyDraftSnapshot } from './reply-draft'
import type { ForwardProgress, ForwardRequest, ForwardSource, ForwardTarget } from './forward'
import type { MediaMetadata } from './media-metadata'
import type { ForwardBatchRequest } from './forward-batch'
import type { ParticipantAddRequest, ParticipantAddResult, ParticipantsSnapshot } from './participants'
import type { DialogPinOrderRequest, DialogPinRequest, DialogPinSnapshot } from './dialog-pins'
import type { ManualUnreadRequest, ManualUnreadSnapshot } from './manual-unread'
import { defaultChatBackground, type BackgroundPhotoScope, type ChatBackground, type ChatBackgroundEdit, type ChatBackgroundRecord } from './chat-background'
import type { ProfileNameEdit, ProfileNameSaveResult } from './profile-name'
import type { ProfilePhotoClear, ProfilePhotoClearResult } from './profile-photo-clear'
import type { ProfilePhotoHistoryAction, ProfilePhotoUploadAction } from './profile-photo-upload'
import type { ContactPhotoBinding, ContactPhotoEdit, ContactPhotoStorage, ContactPhotoRemoval } from './contact-photo'
import type { BackgroundStorageSnapshot, BackgroundStorageRemoval } from './background-storage'
import type { GroupCreateRequest } from './group-create'
import type { GroupMembersRequest } from './group-members'
import type { GroupLeaveRequest } from './group-leave'
import type { GroupRemovalRequest } from './group-removal'
import type { GroupNameEdit, GroupNameResult } from './group-name'
import type { GroupPhotoBinding, GroupPhotoUploadRequest, GroupPhotoUploadAction, GroupPhotoUploadSnapshot } from './group-photo-upload'
import type { GroupPhotoRequest, GroupPhotoClear, GroupPhotoResult } from './group-photo'
import type { GroupAnnouncementEdit, GroupAnnouncementResult } from './group-announcement'

export type ThemePreference = 'system' | 'dark' | 'black' | 'light'
export type Area = 'chats' | 'contacts' | 'channels' | 'notes' | 'settings'
export type ConnectionState = 'offline' | 'connecting' | 'registering' | 'ready' | 'suspended' | 'rejected'
// B100: what the list and the chat title say about the connection — the way updates arrive (the chat list's Firestore
// listen) and the network, as Telegram's title says what its update connection is doing. The message server's socket
// is not part of it: sends go by the callables without it (A15).
export type LinkState = 'ready' | 'waiting-network' | 'connecting' | 'updating'

// A recovery code change (A3): the new code, whether the server confirmed it, and — made by Apple/Google — whether it
// waits for the person to confirm again (§9).
// `expired` (A3 §10): a change that waited past seven days and was not sent again; `previous` is its old code.
export interface BackupCodeChange { backupCode: string; confirmed: boolean; needsProof?: boolean; expired?: boolean; previous?: string }
// #579: a code whose box the person has not closed with its button: the change as it stands now, the account's Morse ID, and whether
// that account is on this device (one just made may not have connected).
// `unsure` (#830): the answer to making the account never came, so there may be none.
export interface ShownBackupCode extends BackupCodeChange { userId: string; connected: boolean; unsure?: boolean }
// B178 §2-5: the screens that show people on rows of their own, each with its own set of uids whose official marks are
// read while they are shown — a profile over the search's results, or a channel's subscribers beside a group's members,
// must not clear each other's.
export type PeopleSurface = 'members' | 'blocked' | 'lookup' | 'profile' | 'subscribers'
export interface Preferences {
  theme: ThemePreference
  // Chat themes (user 12-06 21:4x): the chat's picture and colours; the mode stays `theme` (shared/chat-themes.ts).
  chatTheme: ChatThemeId
  // Chat theme motion (contract chat-themes §9): «끔 · 은은하게 · 또렷하게» for the moving themes (shared/chat-motion.ts).
  chatMotion: MotionStrength
  // P2 gaps-20 #2 (tdesktop readThemeAfterSwitch, window_theme.cpp:1257): the night theme the night switch turns back to.
  nightTheme: 'dark' | 'black'
  messageFontSize: number
  chatBackground: ChatBackground
  enterToSend: boolean
  notifications: boolean
  showNotificationPreview: boolean
  // gaps-3 #4: tdesktop's «Show sender name» (NotifyView ShowName) — the chat's name with no words; shared/notify-view.ts.
  showNotificationName: boolean
  // B374: null until chosen; on Windows that means the tray (close-to-tray.ts).
  closeToTrayChoice: boolean | null
  storyStealth: boolean
  showUnreadBadge: boolean
  // tdesktop D17 (settings_advanced.cpp:361): the window title carries the unread count («Morse (n)») — on unless turned off.
  titleUnreadCount: boolean
  // #174 D24 (tdesktop noWarningExtensions · ipRevealWarning, data_document_resolver.cpp:185-198): the kinds of received
  // file opened without asking, and whether a file that may reveal the address is asked about.
  noWarningExtensions: string[]
  // #174 D15 (tdesktop «Show Translate Button», language_box.cpp:1557-1575): whether the message menu offers «번역». On by
  // default — different from tdesktop (core_settings.h:1186, off), approved 12-04: translation is Morse's main feature.
  translateButton: boolean
  ipRevealWarning: boolean
  // D19 (tdesktop core_settings.h:1177 · settings_advanced.cpp:571-588): on macOS a ⌘Q on the keyboard asks first — on unless turned off.
  macWarnBeforeQuit: boolean
  // D12 (tdesktop DoubleClickQuickAction): what a double click on a message does on this device.
  doubleClickAction: import('./reaction-settings').DoubleClickAction
  autoDeleteDefaultSeconds: number
  // MorseMessenger iOS chatAutoTranslateGemini: "전체번역" in every chat but memo.
  autoTranslateChats: boolean
  // Telegram's automatic media download (Data::AutoDownload; contracts/auto-download.md, #163): for photos, videos and
  // files, whether they come without being pressed, from which kinds of room, and videos and files up to what size. A
  // photo shows in its bubble; a video or a file comes into the sealed cache, so it opens at once.
  autoDownload: import('./auto-download-defaults').AutoDownloadSettings
  // #161 (contracts/cache-limits.md): the account cache's size and how long it keeps what is not used (days, 0 = never) —
  // tdesktop's «Manage local storage»; the same for every account on this device.
  cacheLimits: import('./cache-limits').CacheLimits
  // #174 (D20): the graphics card's help; read at start (boot.ts), so a change takes a restart.
  hardwareAcceleration: boolean
  // D16: whether a save asks where (null: not chosen — shared/download-path.ts askDownloadDefault decides).
  askDownloadPath: boolean | null
  // Telegram's record button (Core::Settings::recordVideoMessages): a click switches between a voice and a
  // video message, and the choice is kept.
  recordVideoMessages: boolean
  // iOS ChatSettingsView «입력 중 표시 보내기» and PowerSavingView «입력 중 표시 끄기» (MorsePowerSaving).
  sendTypingIndicator: boolean
  disableTypingIndicators: boolean
  // Telegram Core::Settings::mainMenuAccountsShown: the main menu's account list is open until the person closes it.
  mainMenuAccountsShown: boolean
  // iOS NotificationSettingsView (MorsePushPreferences): 1:1 and group notifications, sound, notifications while
  // the app is in use, and the badge counting messages or chats.
  notifyPersonal: boolean
  notifyGroup: boolean
  // «채널»: new posts of subscribed channels (pushChannelEnabled).
  notifyChannel: boolean
  notificationSound: boolean
  inAppNotifications: boolean
  // P2 gaps 3 #5: tdesktop Core::Settings::notifyFromAll — off, only the account in use notifies.
  notifyAllAccounts: boolean
  // B378: tdesktop Core::Settings flashBounceNotify (core_settings.h:1092, on by default): a new message flashes the
  // taskbar button on Windows or bounces the Dock icon on a Mac while the window is not in front. Apart from
  // notifications, as tdesktop alerts apart from its toasts (notifications_manager.cpp:753-789).
  flashOnNotification: boolean
  // B378 (Windows only, tdesktop AutostartSupported specific_win.cpp:441 vs specific_mac.h:15-17): start with Windows
  // (cAutoStart, kept here as tdesktop keeps it — the login item follows it), and on such a start stay in the tray
  // (cStartMinimized, never over a local passcode: mainwindow.cpp:124-128).
  autoStart: boolean
  startMinimized: boolean
  badgeMode: 'messages' | 'chats'
  // F-AC-005: tdesktop «Include muted chats» (Core::Settings includeMutedCounter, on by default, core_settings.h:1103).
  badgeIncludeMuted: boolean
  // iOS ChatSettingsView «맞춤법 검사» (chatSpellCheckEnabled).
  spellCheck: boolean
  // tdesktop Core::Settings suggestStickersByEmoji (core_settings.h:494-498, on by default :1134): the stickers of the one
  // emoji in the field show over it (gaps-4 #11).
  suggestStickersByEmoji: boolean
  // tdesktop Core::Settings suggestEmoji («Suggest emoji», settings_chat.cpp:1480-1490): the emoji strip over the field (#90).
  suggestEmoji: boolean
  // tdesktop Core::Settings loopAnimatedStickers (settings_chat.cpp:1525-1531): off, a chat's sticker plays once.
  loopAnimatedStickers: boolean
  // P2 gaps-5: tdesktop Core::Settings largeEmoji (core_settings.h:452-456, on by default :1130): a message of emoji alone
  // is drawn large with no bubble.
  largeEmoji: boolean
  // iOS DataStorageView «사진 화질» (PhotoSendQuality).
  photoSendQuality: import('./photo-quality').PhotoSendQuality
  // B365: the send box's last «고화질» pick; null follows photoSendQuality.
  photoSendHd: boolean | null
  // iOS DataStorageView «영상 화질» (videoQuality).
  videoSendQuality: import('./photo-quality').PhotoSendQuality
  // iOS PowerSavingView (MorsePowerSaving): automation and the options that mean something on a desktop.
  powerSavingAuto: boolean
  powerSavingAlwaysOn: boolean
  compressMediaUploads: boolean
  reduceMessageAnimations: boolean
  // Review 12-02 19:0x (D26): tdesktop power saving «Stickers in chats» (settings_power_saving.cpp:148) — a chat's sticker still.
  pauseChatStickers: boolean
  // iOS LanguagePickerView (talky.appLanguage): null until chosen, when the system's language is used if Morse has it.
  language: Language | null
}
export const defaultPreferences: Preferences = {
  theme: 'system', chatTheme: defaultChatTheme, chatMotion: 'subtle', nightTheme: 'dark', messageFontSize: 14, chatBackground: defaultChatBackground, enterToSend: true, notifications: true, showNotificationPreview: false, showNotificationName: false,
  storyStealth: false, closeToTrayChoice: null, showUnreadBadge: true, titleUnreadCount: true, noWarningExtensions: [], ipRevealWarning: true, translateButton: true, macWarnBeforeQuit: true, doubleClickAction: 'reply', autoDeleteDefaultSeconds: 0, autoTranslateChats: false,
  suggestStickersByEmoji: true, suggestEmoji: true, loopAnimatedStickers: true,
  largeEmoji: true,
  autoDownload: autoDownloadSettingsDefaults, cacheLimits: cacheLimitsDefaults, hardwareAcceleration: true, askDownloadPath: null, recordVideoMessages: false, sendTypingIndicator: true, disableTypingIndicators: false,
  notifyPersonal: true, notifyGroup: true, notifyChannel: true, notificationSound: true, inAppNotifications: true, notifyAllAccounts: true, flashOnNotification: true, autoStart: false, startMinimized: false, badgeMode: 'messages', badgeIncludeMuted: true, spellCheck: true,
  photoSendQuality: 'auto', photoSendHd: null, videoSendQuality: 'auto', powerSavingAuto: true, powerSavingAlwaysOn: false, pauseChatStickers: false, compressMediaUploads: false, reduceMessageAnimations: false, mainMenuAccountsShown: true, language: null
}

export interface AccountProfile {
  uid: string
  userId: string
  displayName: string
  photoURL?: string
}

// Full server precision is retained, including timestamp ties across history pages.
export interface MessagePosition {
  seconds: number
  nanoseconds: number
  id: string
}

// B111: the server's publicProfiles.official values; both read as Telegram's verified mark.
export type OfficialKind = 'support' | 'system'

export interface DialogSummary {
  // A10 §4: the operator closed this room; its messages are not shown (shared/sanctions.ts).
  restricted?: boolean
  // B52: in a 1:1, whether the peer withdrew.
  peerDeleted?: boolean
  // A13 §9-2 / B111: in a 1:1, the peer is an official account — 'support' (the support account) or 'system' (Morse's
  // notices) — as its public profile's `official` field says (written by the server; never judged by a name).
  official?: OfficialKind
  composeAccess?: boolean
  // #1191: only those who run the channel write in this discussion room, where the server keeps every poll anonymous.
  broadcast?: boolean
  // B113: Morse's official notice chat «Morse» (type 'system'), a 1:1 with the service account as Telegram's 777000 —
  // read-only, no last seen, no person's actions (tdesktop isServiceUser).
  service?: true
  composeMessage?: string
  historyAccess?: 'loading' | 'blocked' | 'ready'
  historyMessage?: string
  avatar?: import('./group-photo').GroupPhotoImage | null
  id: string
  version: string
  kind: 'direct' | 'group' | 'secret'
  title: string
  participantUids: string[]
  preview: string
  unreadCount: number
  markedUnread: boolean
  readPositions: Record<string, ReadCursor>
  // gaps-4 #14: a group's withdrawn members (participantInfo accountDeleted), not counted among a message's readers.
  withdrawnUids?: string[]
  // B604 덧 #1: in a channel's discussion room, the channel post read mark this account's unread count reflects
  // (chats/{id}.channelPostReadAt.{uid} · channelPostReadPostId.{uid}, talky-shared morse-channel-post-read.js
  // appliedChannelPostReadMark): post copies at or before it were read in the channel and are not unread here.
  postReadMark?: PostReadMark
  // How far the other people have read what this account sent (outboxReadTill).
  outboxRead: ReadCursor | null
  // A message of mine in this room that did not go, and whether the newest one of mine is still on its way.
  sends?: { sending: boolean; failed: boolean }
  // What this device was writing in the room and has not sent (Telegram's lng_from_draft line).
  draft?: string
  readSync: ReadSyncState
  pinned: boolean
  pinVersion: string
  // B502: the pin's rank (0 while unpinned); pinned rows are ordered by it, highest first.
  pinRank?: number
  muted: boolean
  // gaps-3 #10: the chat's own sound is off («소리 끄기», the dialog preference's sound "none").
  soundOff?: true
  archived: boolean
  // #172: archived (and muted) by the server as a new chat from a stranger — its bar offers «보관 해제» (shared/peer-bar.ts).
  autoArchived?: true
  discussion?: boolean
  // A channel discussion room (A1 §3-6): whether this account — the channel's owner or a canDeleteMessages admin —
  // deletes others' messages there for everyone. Others delete only their own.
  moderates?: boolean
  // chats/{id}.channelId of a channel discussion group: the chat keeps only the picture address the
  // server copied when it was created, so the row falls back to the channel's own picture.
  channelId?: string
  // The discussion group of a channel that is not public (or whose channel could not be read): iOS
  // ChannelDiscussionProtection keeps it out of screenshots and screen recordings.
  contentProtected?: boolean
  autoDeleteSeconds?: number
  autoDeleteMyOnly?: boolean
  createdBy?: string
  // chats/{id}.pinnedForAllMessageIds ("모두에게 고정").
  pinnedForAll?: string[]
  // #100: a discussion this account pins in (owner or canPinMessages admin) · a public group (chats.isPublic).
  pins?: boolean
  // #761: a discussion this account takes people out of and lets back into (the channel's owner or a canManageSubscribers admin).
  managesPeople?: boolean
  publicGroup?: boolean
  // #100 ③: chats.memberRights of a plain private group, when the room has the field (none = open).
  memberRights?: import('./group-member-rights').MemberRights
  // #477: the group shows new members nothing from before they came (chats.newMemberHistory); not there, it shows all of it.
  newMemberHistory?: 'joined'
  // chats.unseenReactionByUid[me]: someone else's newest reaction to my message, until this account sees it.
  // B545: actorUid — who reacted, for the reaction notification (contracts/B545-reaction-push.md §9).
  unseenReaction?: { messageId: string; emoji: string; reactionVersion: number; actorUid?: string }
  // A group's topics when isForumEnabled, and the topic this device shows (null: «모두»).
  forum?: import('./forum').ForumState
  forumSelected?: string | null
  // Topics this device is deleting; `failed` once it stopped and waits to be asked again.
  forumDeleting?: { id: string; failed: boolean }[]
  top: MessagePosition | null
  // B474: a boundary (this account's «나에게만» clear, the room's «기록 모두 지우기», a discussion's history policy) covers
  // the row's newest message. Telegram keeps that message as an empty «history cleared» item at its own date
  // (History::clear → applyEditionToHistoryCleared, history.cpp:4480-4486), so the row keeps its place and draws no
  // date (dialogs_layout.cpp:807 paints PaintDialogDate only for a non-empty item). The row still sorts by `top`.
  topCleared?: true
  // B291: the row's newest message is this account's (chats.lastSenderId, and not a channel post's mirror —
  // lastSenderType 'channel_post'), and its id (lastMessageId); what the row's send state is drawn from
  // (row-send-state.ts). Absent on a line the server wrote before it kept them.
  topFromMe?: true
  topMessageId?: string
  // Backlog #60: who wrote a group's newest message (lastSenderId, which the server writes with every line), and
  // the name the row puts before the line (session applyNames: «나», the name this account saved, the room's copy), as
  // tdesktop's HistoryItem::toPreview does for any chat that is not a user's (history_item.cpp:5017-5023).
  topSenderId?: string
  topSender?: string
}

export type MessageKind = 'text' | 'image' | 'video' | 'voice' | 'file' | 'sticker' | 'channelPost' | 'location' | 'event'
  | 'poll' | 'call' | 'unsupported'

// 투표. 질문과 선택지는 만들 때 굳고 바뀌지 않는다. 집계(voteCounts, totalVoters, closed)는 서버만 쓰고,
// 클라이언트가 보낸 값은 서버가 버린다 — 여기서도 문서가 말하는 것을 그대로 읽되 신뢰의 출처는 서버다.
// 내 표(mine)는 익명 투표에서도 읽을 수 있다. 남의 표는 공개 투표일 때만 보인다.
export interface MessagePoll {
  question: string
  options: string[]
  anonymous: boolean
  multipleAnswers: boolean
  quiz: boolean
  correctOption: number | null
  // 표를 바꾸거나 거둘 수 있는가. false 면 서버가 POLL_REVOTE_FORBIDDEN 으로 거절한다.
  canRevote: boolean
  // 선택지를 섞어 보여 주라는 표시. 서버가 담은 배열 차례는 그대로다 — voteCounts[i] 가 options[i] 에 붙는다.
  shuffleOptions: boolean
  voteCounts: number[]
  totalVoters: number
  closed: boolean
  mine: number[] | null
}
// Who chose what in a poll that shows it (#1192 11): the newest vote first, the numbers those of the same read.
export interface PollVoters { voteCounts: number[]; totalVoters: number; voters: { uid: string; name: string; options: number[]; at: number | null }[] }
// unasked: its original is past the bound of those asked for, and is asked for when this answer is on screen (replyShown).
export type ReplyPreview = { state: 'loading' | 'unavailable' | 'error'; unasked?: true } |
  { state: 'ready'; senderName: string; kind: MessageKind; text: string }
export interface ChatMessage {
  id: string
  chatId: string
  senderId: string
  senderName?: string
  kind: MessageKind
  text: string
  // B113: a notice of the official notice chat, drawn by its kind in this window's language (system-notices.ts).
  notice?: import('./system-notices').SystemNotice
  // #420: the line a voice call left (kind 'call'), worded by call-line.ts.
  call?: import('./call-line').CallLine
  position: MessagePosition
  // #906: kept for this account alone (held-messages.ts). It is drawn as any sent message and nothing says so; it is never read, and what is done to it is done there.
  held?: true
  // #1182: gone for everyone else, and had back by this account alone: the server takes nothing that is done to it.
  alone?: true
  // #906: this account's own reactions to it are kept apart from the message, whose version does not move with them: their own.
  ownReactions?: string
  // The same of its words, given after the other side blocked this account.
  ownWords?: string
  serverConfirmed: boolean
  encrypted: boolean
  silent?: boolean
  circular?: boolean
  // B195: the server's sticker document this sticker names (stickerId·stickerKind·stickerSetId), when the sender sent a
  // reference; an older sticker has only its bytes.
  sticker?: { id: string; kind: 'png' | 'gif' | 'mp4'; setId?: string }
  // B263: the «Forwarded from» header the server wrote from the original (forwardInfo) — tdesktop HistoryMessageForwarded.
  forward?: ForwardInfo
  // #993: a channel's post for subscribers only, shared here; drawn in place of the text (shared/post-card.ts).
  postCard?: import('./post-card').PostCard
  mediaMetadata?: MediaMetadata | null
  readEligible: boolean
  state: 'pending' | 'sent' | 'failed'
  categoryId?: string
  replyToId?: string
  storySource?: import('./message-story-source').MessageStorySource | null
  reply?: ReplyPreview
  edited: boolean
  // #179: when someone other than its sender first played this voice or round video message (server time, ms).
  contentReadAt?: number
  version: string
  system: boolean
  // #477: this account came in with this line and the group shows it nothing from before — the messages begin here.
  startsHere?: true
  // B440a: a group's member service line (memberAdded, memberRemoved, memberLeft, groupOwnerChanged).
  memberService?: string
  // A channel post mirrored into the channel's discussion room (server onChannelPostCreated).
  // The shape the post was published in (PostAspectRatio: 원본 / 1:1 / 4:5 / 16:9), so its picture in the
  // discussion room keeps its place before it is drawn. «원본» has none until the picture itself says.
  channelPost?: { channelId: string; postId: string; channelName: string; ratio?: number }
  reactions: ReactionSummary[]
  attachments?: AttachmentSummary[]
  caption?: string
  // P2 gaps-23 ★10: a location message's place, as its sender named it (locationName).
  place?: string
  poll?: MessagePoll
  // #963: an event's title and time, beside the words its sender wrote; event-date.ts says when they are what is shown.
  event?: import('./event-date').EventFields
  // #1172: a note beside its words (note-message.ts); its lines are checked by anyone in the room.
  note?: import('./note-message').MessageNote
}

// #963: an event's title and time go beside its words (event-date.ts), never outside a secret message's seal.
export interface TextSendWire extends StoryReplyWireFields, EventWire, NoteWire {
  id: string
  chatId: string
  senderId: string
  type: 'text'
  text: string
  isSilent: boolean
  isEncrypted: false
  protocolVersion: 3
  // B253: a forwarded copy says so (server canonical keeps only true); the server then leaves it out of the sender's
  // Recents, as Telegram puts only stickers that were sent there (forwardMessages does not).
  isForwarded?: true
  // B263 (contracts/B263-forwarded-from.md §2-1): the forward's original, read by the server to write forwardInfo (the
  // «Forwarded from» header) — in the digest, never stored, sent only with isForwarded.
  forwardSource?: ForwardWireSource
  // #993: the card the server will write for this send, kept here only to be drawn meanwhile; never sent (outbox.ts).
  postCard?: import('./post-card').PostCard
  replyToId?: string
  // iOS stampOutgoingCategoryIfNeeded: a message sent into a group with topics carries one.
  categoryId?: string
  peerUid?: string
  chatType?: 'direct'
  // Read by the server only when this first message creates the direct chat.
  autoDeleteSeconds?: number
  autoDeleteMyOnly?: boolean
}

export interface SendAcknowledgement {
  id: string
  chatId: string
  senderId: string
  createdAt: number
  alreadyExisted: boolean
}
export interface MediaSendWire extends Omit<TextSendWire, 'type'>, MediaMetadata {
  type: 'image' | 'video' | 'file' | 'voice' | 'sticker'
  mediaUrl: string
  mediaKeys?: string[]
  fileName?: string
  fileSize?: number
  imageCaption?: string
  videoCaption?: string
  thumbnailUrl?: '__blind__'
  // B195: a sticker sent as a reference to the server's own copy (sticker_files/{stickerId}.{stickerKind}, registered in
  // stickerFiles) — tdesktop SendExistingDocument → MTP_inputMediaDocument (api_sending.cpp:701-716). No bytes go up and
  // mediaUrl stays empty: the server fills it and the size from the registry (morse-message-authority stickerFileFields).
  stickerId?: string
  stickerKind?: 'png' | 'gif' | 'mp4'
  stickerSetId?: string
}
// #1191: a poll — its question and answers beside it, no text of its own (the server's canonical).
export interface PollSendWire extends Omit<TextSendWire, 'type'>, PollWire { type: 'poll' }
export type SendWire = TextSendWire | MediaSendWire | PollSendWire
export interface OutgoingOperation {
  sequence: number
  wire: TextSendWire
  attempts: number
  nextAttemptAt: number
}
export interface HistoryPage { messages: ChatMessage[]; before: MessagePosition | null; hasMore: boolean }
export type ReadStatus = 'loading' | 'ready' | 'error'
export interface HistorySnapshot extends HistoryPage {
  revision: number
  status: ReadStatus | 'unsupported'
  message: string
  newerAvailable: boolean
  // B184: the newest message of the window (raw cursor) — where reading further down starts while newerAvailable.
  after?: MessagePosition | null
  // #659: another page above would push the newest messages out of the window.
  full?: true
  focusMessageId?: string
  // Review 11-25 12:0x: which jump set focusMessageId (HistoryReader's move count) — the same message pressed again is a
  // new jump the window centres and marks again, as the inquiry room's focus {id, seq} says (channel-inquiries.ts).
  focusSeq?: number
  // B610-D: the page is the one kept from this chat's last open (B87), not yet a current snapshot of the listen.
  kept?: boolean
  // #294 (가): that kept page is older than the room's newest message (B606) — drawn at once, but the unread entry, a notice's
  // message and the left place wait for the first current snapshot, and nothing is read from it.
  keptStale?: boolean
  // Self-review 2 #2: this window is the one an unread entry that waited for the network read around its first unread
  // (#5-D, entry-wait.ts armUnread) — the window opens it under the divider. Any other focus (a search result, a pinned
  // message, a date, a reply, a notice) has none and is centred and marked.
  // Review 19:3x ② (B606 #3): 'read' — the page around the read position itself (no first unread in the pages after it);
  // the room stands there with no divider.
  entry?: 'unread' | 'read'
  // Self-review 3 M1: main waits to read around this room's first unread for an unread entry that met no network
  // (entry-wait.ts armUnread). The window holds reading meanwhile (B617) and lets go once this is gone, however it ended.
  unreadWait?: true
  // The quotes of the messages still on their way from this device, by the id they answer: read the same way as a
  // sent message's quote, so the bubble shows the same quote before and after the server has it (B46).
  replyQuotes?: Record<string, ReplyPreview>
}
export interface DesktopSnapshot {
  revision: number
  appVersion: string
  platform: 'macOS' | 'Windows' | 'unsupported'
  preferences: Preferences
  systemDark: boolean
  // Review 21:2x ⑦: the mac window shows the sidebar material behind the chat list (main window-look.ts).
  windowGlass?: boolean
  accounts: AccountProfile[]
  activeAccountUid: string | null
  connection: ConnectionState
  // B100: the active account's update path and the network, for «네트워크 대기 중» / «연결 중…» / «업데이트 중…» only;
  // `connection` is whether the account is usable.
  link: LinkState
  // P2 gaps-20 #12: when a stopped chat list listens again (ms, this machine's clock), or null.
  linkRetryAt?: number | null
  dialogs: DialogSummary[]
  // Dialogs that are open without being rows of the list (deleted here, or nothing left after a delete for everyone):
  // Telegram keeps a History per peer whether or not it is in the chat list. Look a chat up with dialogById().
  openDialogs: DialogSummary[]
  dialogStatus: ReadStatus
  dialogMessage: string
  dialogPin: DialogPinSnapshot | null
  manualUnread: ManualUnreadSnapshot | null
  dialogActionsAvailable: boolean
  signInAvailable: boolean
  authentication: AuthenticationSnapshot
  appLock: import('./app-lock').AppLockSnapshot
  accountStates: import('./auth').AccountAuthState[]
  addingAccount: boolean
  maxAccounts: number
  // Last seen of the people on screen for the active account (presenceRedacted/{me}/{peer}).
  presence: Record<string, import('./presence').PeerPresence>
  // 1-21 release review ⑦: the open group's other members are all watched, so its header may count who is online.
  groupOnlineCounted?: boolean
  // #74 ②4-2: the server's count of the open group's others online, when it has more than the watch bound.
  groupServerOnline?: import('./presence').GroupServerOnline | null
  // #179: the «played» dot's switch, its `since`, the open group's own list and what this device played (shared/voice-listened.ts).
  voiceListened?: import('./voice-listened').VoiceListenedSnapshot | null
  pinnedMessages: import('./pinned-messages').PinnedMessagesSnapshot | null
  // names: who is typing in a group (P2 gaps 11-27 #10).
  typing: { chatId: string; until: number; names?: string[] } | null
  // Telegram's dialog row «typing…»: who is typing in the chat list's first chats.
  listTyping?: Record<string, { until: number; names: string[] }>
  postLikers: import('./post-likers').PostLikersSnapshot | null
  stickers: import('./stickers').StickerItem[] | null
  // B210: the server's recent stickers of this account, newest first (Telegram's getRecentStickers).
  recentStickers: import('./stickers').StickerItem[] | null
  // The sticker set sheet that is open, and the sets this account installed (null until known).
  stickerPack: import('./sticker-packs').StickerPackSnapshot | null
  stickerPacks: import('./sticker-packs').StickerPack[] | null
  deferredMessages: import('./deferred-send').DeferredMessagesSnapshot | null
  channelInquiries: import('./channel-inquiries').ChannelInquiriesSnapshot | null
  // 1:1 channel inquiry rooms shown in the chat list beside the chats.
  inquiryRows: import('./channel-inquiries').InquiryRow[]
  // What this account has sent into inquiry rooms and the server has not accepted yet, kept on the device.
  inquirySends: import('./channel-inquiries').InquirySendItem[]
  // Likes, new words and deletes of channel posts and comments still on their way or refused (channel-operations.ts).
  channelOperations: import('./channel-operations').ChannelOperationItem[]
  // The active account's chat folders as they are on the server; null until they are known.
  chatFolders: import('./chat-folders').ChatFolder[] | null
  notifications: NotificationStatus
  platformIntegration: { trayAvailable: boolean; message: string }
  // B51: translation, voice to text and background removal on this device (shared/translation.ts).
  onDevice: import('./translation').OnDeviceFeatures
  // B343: where a translation is made now — this device, the server (its switch on), or none.
  translationRoute: import('./translation').TranslationRoute
  // B409-2: the server's time minus this computer's, in ms (main server-clock.ts); a message on its way is dated with it.
  serverClockOffset?: number
  // B58: whether a two-finger swipe may go back (the Mac's «Swipe between pages»; always on elsewhere).
  swipeBack: boolean
  selfProfile: ProfileSnapshot | null
  contacts: ContactsSnapshot | null
  channels: import('./channels').ChannelsSnapshot | null
  // The channels linked to the profiles on screen and the chooser's list of this account's channels.
  personalChannels: import('./personal-channel').PersonalChannelsSnapshot | null
  // #993: how this account stands with the channels of the shared posts on screen (post-card.ts).
  postCards: import('./post-card').PostCardView[] | null
  participants: ParticipantsSnapshot | null
  contactSearch: ContactSearchSnapshot | null
  pendingDirects: PendingDirect[]
  // B49: the 1:1 rooms that are not rows of the list, for the chat-list search (shared/dialog-search.ts).
  unlistedDirects: import('./dialog-search').UnlistedDirect[]
  // #1166: the 1:1s deleted for me only that can still be had back, the ones with the longest left first.
  recentlyDeleted: import('./recently-deleted').RecentlyDeletedChat[]
  channelJoinDecisions: ChannelJoinDecisionSnapshot | null
  channelAccess: ChannelAccessEditSnapshot | null
  channelPhotoUpload: ChannelPhotoUploadSnapshot | null
  groupPhotoUpload: GroupPhotoUploadSnapshot | null
  channelPublicPreview: import('./channel-public-preview').PublicChannelPreviewSnapshot | null
  ownStories: import('./own-stories').OwnStoriesSnapshot | null
  spaceNotes: import('./space-notes').SpaceNotesSnapshot | null
  channelDiscovery: import('./channel-discovery').ChannelDiscoverySnapshot | null
  channelHome: import('./channel-home').ChannelHomeSnapshot | null
  // #621: the picture or video open in the viewer from the feed. It stands when the feed itself is left or read again.
  // postId: its post, null once that is hidden or deleted.
  channelHomeMedia: { postId: string | null; media: import('./channel-post-media').ChannelPostMediaSnapshot | null } | null
  channelStories: import('./channel-stories').ChannelStoriesSnapshot | null
  appUpdate: import('./app-updates').AppUpdateSnapshot
  versionGate: import('./app-updates').AppVersionGateSnapshot
  peerStoryPhoto: import('./peer-stories').PeerStoryPhotoSnapshot | null
  peerStoryVideo: import('./peer-stories').PeerStoryVideoSnapshot | null
  peerStoryPhotoAudio: import('./peer-stories').PeerStoryPhotoAudioSnapshot | null
  peerStoriesDeleted: import('./peer-stories').PeerStoriesDeleted | null
  storyPublication: import('./story-publication').StoryPublicationSnapshot | null
  storyReplyDraft: import('./story-reply-draft').StoryReplyDraftSnapshot | null
  storyHiddenChange: import('./story-hidden-change').StoryHiddenChangeSnapshot | null
  storyPrivacyMove: import('./story-privacy-move').StoryPrivacyMoveSnapshot | null
  storyRemoval: import('./story-removal').StoryRemovalSnapshot | null
  storyCaptionSave: import('./story-caption-save').StoryCaptionSaveSnapshot | null
  noteCreation: import('./space-note-creation').NoteCreationSnapshot | null
  channelCreation: import('./channel-creation').ChannelCreationSnapshot | null
  postCreation: import('./channel-post-creation').PostCreationSnapshot | null
  commentCreation: import('./channel-comment-creation').CommentCreationSnapshot | null
  canReadCommentDrafts: boolean
  discussionJoin: DiscussionJoinSnapshot | null
}

// Data::Changes equivalent: only the top-level slices and dialog rows that
// changed since `base` are sent. A renderer at another revision resyncs.
export interface DataBatch {
  base: number
  revision: number
  fields: Partial<Omit<DesktopSnapshot, 'revision' | 'dialogs'>>
  dialogs?: { order: string[]; upsert: DialogSummary[]; remove: string[] }
}

export type DesktopEvent =
  | { type: 'data'; batch: DataBatch }
  | {type:'voice-capture-revoked';id:string}
  // #854: a lock came upon a recording, and it is over: what waits in its bar may wait this long again.
  | {type:'voice-capture-locked';id:string}
  | { type: 'background-photo-availability'; available: boolean }
  // #293: a two-finger scroll began, was let go or started to coast (main/platform/scroll-phases.ts); at: Date.now() milliseconds.
  | { type: 'scroll-phase'; phase: 'began' | 'ended' | 'momentum'; at: number }
  // Review 11:1x ①: the person went away from the computer or came back (main's reading-idle.ts); reads wait meanwhile.
  | { type: 'reading-idle'; idle: boolean }
  // Self-review 6 F6: a menu over the window closed; what reads looks again.
  | { type: 'reading-resumed' }
  | { type: 'chat-background-changed'; accountUid: string; chatId: string; background: ChatBackgroundRecord }
  | { type: 'forward-progress'; accountUid: string; progress: ForwardProgress }
  // Review 11:3x Q6: a scheduled attachment went up past its time and was queued to go at once (said once).
  | { type: 'queued-late'; accountUid: string; chatId: string }
  // #1003: no more accounts can be widened today, said by the server after the box had gone (said once).
  | { type: 'wider-block-limited'; accountUid: string }
  | { type: 'note-change-refused'; accountUid: string; change: import('./note-changes').NoteChange['kind'] }
  | { type: 'folder-change-refused'; accountUid: string; change: import('./chat-folders').FolderChange['kind'] }
  // F-forward: a chat's forward draft was set, changed or taken away (read it again with forwardDraft).
  | { type: 'forward-draft-changed'; accountUid: string; chatId: string }
  // B277 ②: the stories row as main listens to it.
  | { type: 'story-bar-changed'; accountUid: string; result: import('./story-bar').StoryBarResult }
  | { type: 'story-view-records-changed'; accountUid: string; result: import('./story-view-records').StoryViewRecordsResult }
  | { type: 'snapshot'; snapshot: DesktopSnapshot }
  | { type: 'messages-changed'; accountUid: string; chatId: string }
  | { type: 'history-changed'; accountUid: string; chatId: string; history: HistorySnapshot }
  | { type: 'queued-voice-revoked'; requestId:string }
  | { type: 'outgoing-changed'; accountUid: string; chatId: string; outgoing: OutgoingSnapshot }
  | { type: 'reply-draft-changed'; accountUid: string; chatId: string; reply: ReplyDraftSnapshot }
  // offer: another reply comes with these words (#315) — taken by takeCloudDraft, not saved as words typed here.
  | { type: 'cloud-draft-changed'; accountUid: string; chatId: string; text: string; previous: string | null; offer?: boolean }
  | { type: 'actions-changed'; accountUid: string; chatId: string; actions: MessageActionsSnapshot }
  | { type: 'media-progress'; accountUid: string; requestId: string; loaded: number; total: number | null }
  | { type: 'file-state'; accountUid: string; chatId: string; messageId: string; index: number; state: import('./media').FileState }
  | { type: 'shortcut'; command: ShortcutCommand }
  // P2 gaps-17 #10: the app menu's «Morse 정보».
  | { type: 'show-about' }
  | { type: 'open-notification-chat'; accountUid: string; chatId: string; messageId?: string }
  | { type: 'open-notification-inquiry'; accountUid: string; channelId: string; inquiryId: string }
  | { type: 'open-notification-channel'; accountUid: string; channelId: string }
  | { type: 'search-changed'; accountUid: string; chatId: string; search: SearchSnapshot }
  | { type: 'room-media-changed'; accountUid: string; chatId: string; media: import('./media-strip').RoomMediaSnapshot }
  | { type: 'error'; message: string }
  // #861: what became of a profile save whose answer never came, read from the server.
  | { type: 'profile-answered'; accountUid: string; saved: boolean; message: string }
  // A picked video is being compressed before the send box opens.
  | { type: 'attachment-preparing'; active: boolean }
  // A morse:// or talky:// link is waiting for the window (takeOpenLink).
  | { type: 'open-link' }
  // B594 덧: an account left this Desktop for good; the window forgets what it kept for it (takeForgottenAccounts).
  | { type: 'accounts-forgotten' }
  // macOS hides the window buttons in full screen, so the title strip they need goes away.
  | { type: 'full-screen'; value: boolean }
  // #506: the app is closing to install the update; the window says so until it goes.
  | { type: 'installing-update' }
  | { type: 'prepare-close'; requestId: string }
  // B348/B348b: draw the Windows taskbar overlay or the tray icon (the unread count) at this many pixels and give it
  // back with appBadgeDrawn.
  | { type: 'draw-app-badge'; key: string; count: number; muted: boolean; pixels: number; target: 'taskbar' | 'tray' }

// #293 (swipe-diagnostics.ts): one swipe as the window saw it — times are Date.now() milliseconds.
export interface SwipeReport {
  start: number; end: number; kind: 'back' | 'reply'; reason: 'idle' | 'lifted' | 'momentum' | 'leave' | 'unmount'
  finished: boolean; reachedAt: number | null; lastWheelAt: number; wheelsAfterReach: number; liftedAt?: number
}
export interface DesktopBridge {
  // The language this window was started in; a change is saved and applies after relaunchApp.
  readonly language: Language
  relaunchApp(): Promise<void>
  // Whether power saving's «업로드 자동 압축» applies now (the window knows the battery).
  setPowerSavingState(compressUploads: boolean): Promise<void>
  setContentProtection(enabled: boolean): Promise<void>
  // The web address of the morse:// or talky:// link the app was opened with, once.
  takeOpenLink(): Promise<string | null>
  // B594 덧: the accounts that left this Desktop for good since the window last asked, once each.
  takeForgottenAccounts(): Promise<string[]>
  // 0.241.36: whether the last run ended without quitting (crash-diagnostics.ts), told once; and the logs folder.
  takeCrashNotice(): Promise<boolean>
  // #865: the last run closed to install an update, and this is still the version it was; told once.
  takeUpdateNotInstalled(): Promise<boolean>
  // F-ST-004 B (contract §7): the «문제 보고» file as it will be sent, under a token the send takes.
  problemReportPreview(accountUid: string, includeAccount: boolean): Promise<ProblemReportPreview>
  sendProblemReport(accountUid: string, chatId: string, token: string): Promise<boolean>
  openLogsFolder(): Promise<void>
  // Review 11-30 19:3x ③: missing — the people the server left out (blocked either way with this account); #171 privacy —
  // of those, the ones left out by their own rule, who may be sent the group's link (sendGroupInviteLinks).
  createGroup(accountUid: string, request: GroupCreateRequest): Promise<{ result: 'listed' | 'done' | 'unconfirmed'; missing: string[]; privacy: string[] }>
  addGroupMembers(accountUid: string, request: GroupMembersRequest): Promise<{ result: 'done' | 'unconfirmed'; missing: string[]; privacy: string[] }>
  leaveGroup(accountUid: string, request: GroupLeaveRequest): Promise<'done' | 'unconfirmed'>
  removeGroupMember(accountUid: string, request: GroupRemovalRequest): Promise<'done' | 'unconfirmed'>
  closeFriendList(accountUid: string): Promise<string[]>
  setCloseFriend(accountUid: string, peerUid: string, add: boolean): Promise<void>
  memberLimits(accountUid: string): Promise<MemberLimits>
  // `invite`: the code of a channel's invitation link (#494).
  joinChannel(accountUid: string, channelId: string, invite?: string): Promise<'joined' | 'joined-discussion-full' | 'pending' | 'unconfirmed'>
  // #519: whether an invitation link asks the channel's owner first.
  channelInviteApproval(accountUid: string): Promise<boolean>
  makeChannelInvite(accountUid: string, request: { channelId: string; asksOwner: boolean }): Promise<string>
  channelInviteAsks(accountUid: string, channelId: string, invite: string): Promise<boolean>
  wroteChannelPost(accountUid: string, request: { channelId: string; postId: string }): Promise<boolean>
  leaveChannel(accountUid: string, channelId: string): Promise<'done' | 'gone' | 'unconfirmed'>
  // #840: where this account stands with a channel now; null when it cannot be read.
  channelStanding(accountUid: string, channelId: string): Promise<import('./channel-membership-info').ChannelStanding | null>
  deleteChannel(accountUid: string, channelId: string): Promise<'done' | 'unconfirmed'>
  storyBar(accountUid: string, peers: string[], force: boolean): Promise<import('./story-bar').StoryBarResult>
  // B482: a person's stories go to the archive's row (hidden) or back to the chat list's.
  setStoryPeerHidden(accountUid: string, peerUid: string, hidden: boolean): Promise<void>
  peerStoryEntry(accountUid: string, peerUid: string): Promise<import('./story-bar').StoryBarEntry | null>
  clearChatHistory(accountUid: string, chatId: string): Promise<'done' | 'unconfirmed'>
  // B327: cleared for this account on all its devices; the row stays.
  clearChatHistoryForMe(accountUid: string, chatId: string): Promise<'done' | 'unconfirmed'>
  // Telegram's "Delete chat": for me only hides the room here, for everyone removes it.
  // gaps-4 #10: the contacts box sorting by last seen (main listens to this viewer's presence copies meanwhile).
  setContactsPresenceOrder(accountUid: string, on: boolean): Promise<void>
  deleteChat(accountUid: string, chatId: string, forEveryone: boolean): Promise<'done' | 'unconfirmed'>
  hideMessages(accountUid: string, chatId: string, messageIds: string[]): Promise<'done' | 'too-many'>
  setContactFlags(accountUid: string, uid: string, patch: { favorite?: boolean; archived?: boolean }): Promise<'done'>
  setChatFlags(accountUid: string, chatId: string, patch: { muted?: boolean; archived?: boolean; category?: string | null; muteFor?: number; silent?: boolean }): Promise<'done'>
  setGroupForum(accountUid: string, chatId: string, enabled: boolean): Promise<'done'>
  addForumCategory(accountUid: string, chatId: string, name: string): Promise<'done'>
  // `since` (clipboardMark): not written, and false, when the clipboard has changed from there.
  copyImage(png: Uint8Array, since?: string): Promise<boolean>
  clipboardMark(): Promise<string>
  renameForumCategory(accountUid: string, chatId: string, categoryId: string, name: string): Promise<'done'>
  deleteForumCategory(accountUid: string, chatId: string, categoryId: string): Promise<'done'>
  // #1166: a 1:1 deleted for me only, had back; 'gone': there was nothing left to have back.
  restoreChat(accountUid: string, chatId: string): Promise<'done' | 'gone'>
  discussionSizeOn(accountUid: string): Promise<boolean>
  pollMakingOn(accountUid: string): Promise<boolean>
  sendPoll(accountUid: string, chatId: string, poll: import('./poll-draft').PollDraft, operationId: string, reply?: ReplyBinding | null): Promise<void>
  recentlyDeletedOn(accountUid: string): Promise<boolean>
  recentlyDeletedBothOn(accountUid: string): Promise<boolean>
  // #1172: whether a note goes to a chat as it looks (note_checklists).
  noteChecklistsOn(accountUid: string): Promise<boolean>
  // The Mac's own share menu, with words alone.
  shareWords(words: string): Promise<void>
  forgetDeletedChats(accountUid: string, chatIds: string[]): Promise<void>
  prepareMemoChat(accountUid: string): Promise<string>
  blockedUsers(accountUid: string): Promise<import('./account-tools').BlockedUser[]>
  // wider (#1003): the person's other accounts too; `limited` when no more can be widened today.
  setBlockedUser(accountUid: string, target: import('./account-tools').BlockTarget, blocked: boolean, wider?: boolean): Promise<{ limited: boolean }>
  // backlog #192: the person of a 1:1, from the chat list's row (their Morse ID read by main).
  blockChatPeer(accountUid: string, chatId: string, blocked: boolean, wider?: boolean): Promise<{ limited: boolean }>
  closePoll(accountUid: string, chatId: string, messageId: string, version: string): Promise<void>
  signInSessions(accountUid: string): Promise<import('./account-tools').SignInSessions>
  showPeople(accountUid: string, surface: PeopleSurface, uids: string[]): Promise<void>
  revokeSignInSessions(accountUid: string, sessionId: string | null): Promise<{ gone: boolean }>
  setSessionTtl(accountUid: string, days: number): Promise<void>
  // A null current code uses the code kept on this device for an Apple sign-up.
  changeBackupCode(accountUid: string, currentCode: string | null): Promise<BackupCodeChange>
  hasStoredBackupCode(accountUid: string): Promise<boolean>
  shownBackupCodes(): Promise<ShownBackupCode[]>
  confirmBackupCode(code: string): Promise<void>
  // A3 §9: the linked Apple/Google identities that can make a new code without the old one.
  backupCodeIdentities(accountUid: string): Promise<{ kinds: ('apple' | 'google')[]; needsProof: boolean; refused: boolean }>
  // null: the person closed the Apple/Google window.
  changeBackupCodeByProvider(accountUid: string, kind: 'apple' | 'google'): Promise<BackupCodeChange | null>
  // A13-2 ③: the account's two-step password — its state, and setting, changing, turning off or resetting it.
  twoStepSettings(accountUid: string): Promise<import('./two-step').TwoStepSettings>
  updateTwoStep(accountUid: string, request: import('./two-step').TwoStepRequest): Promise<import('./two-step').TwoStepOutcome>
  privacyRule(accountUid: string, key: import('./account-tools').PrivacyKey): Promise<import('./account-tools').PrivacyRule>
  setPrivacyRule(accountUid: string, key: import('./account-tools').PrivacyKey, value: import('./account-tools').PrivacyRule): Promise<void>
  report(accountUid: string, request: import('./reports').ReportRequest): Promise<void>
  accountPrivacy(accountUid: string): Promise<import('./account-tools').AccountPrivacy>
  // #832: these two and setAccountAutoDeleteDefault answer with what stands on the server afterwards; 'unconfirmed' when neither the write nor a read said.
  setPrivateMode(accountUid: string, value: boolean): Promise<boolean | 'unconfirmed'>
  setAutoDeleteMonths(accountUid: string, months: number): Promise<number | 'unconfirmed'>
  // #113: users/{uid}.privacy.inviteAddBack through syncPrivacySettings; 'unsupported' from a server before 1-05.
  setInviteAddBack(accountUid: string, value: boolean): Promise<'done' | 'unsupported'>
  // #87: users/{uid}.privacy.hideReadTime through syncPrivacySettings; 'unsupported' from a server before 1-05.
  setHideReadTime(accountUid: string, value: boolean): Promise<'done' | 'unsupported'>
  // #179: a received voice or round video message played here; false when it is not told (switch off, locked, no such room).
  markContentRead(accountUid: string, chatId: string, messageId: string): Promise<boolean>
  // #172: users/{uid}.privacy.archiveAndMuteNewNonContacts through syncPrivacySettings; 'unsupported' from an older server.
  setArchiveUnknown(accountUid: string, value: boolean): Promise<'done' | 'unsupported'>
  // #170 B: my picture rule and whether the server keeps it (its switch).
  profilePhotoPrivacyOn(accountUid: string): Promise<boolean>
  // #173: my messages rule and whether the server keeps it (its switch).
  messagePrivacy(accountUid: string): Promise<import('./account-tools').MessagePrivacy>
  setMessagePrivacy(accountUid: string, value: import('./account-tools').MessagePrivacy): Promise<void>
  messagePrivacyOn(accountUid: string): Promise<boolean>
  widerBlockOn(accountUid: string): Promise<boolean>
  // D12: the account's quick reaction; null = none chosen (#925: the one left last goes).
  quickReaction(accountUid: string): Promise<string | null>
  setQuickReaction(accountUid: string, emoji: string | null): Promise<void>
  // #173 preview lock: may this account start the 1:1 not made yet in this room.
  directStart(accountUid: string, chatId: string): Promise<import('./account-tools').DirectStart>
  requestDataExport(accountUid: string): Promise<import('./account-tools').DataExport>
  openDataExport(url: string): Promise<void>
  deleteAccount(accountUid: string, password?: string | null): Promise<import('./two-step').DeleteAccountOutcome>
  createInviteLink(accountUid: string): Promise<import('./account-tools').InviteLink>
  // Review 11-30 14:0x · 15:3x ③: opening a link looks at it (no write); adding its maker uses it (add: true) and writes the
  // contact from its answer.
  checkInviteLink(accountUid: string, link: string): Promise<import('./account-tools').InviteCreator>
  addInviteContact(accountUid: string, link: string): Promise<ParticipantAddResult>
  // #118: a group's invite links (shared/group-invite.ts).
  sendGroupInviteLinks(accountUid: string, request: import('./group-add-privacy').GroupInviteSendRequest): Promise<{ sent: number }>
  groupAddPrivacyOn(accountUid: string): Promise<boolean>
  // #903: whether a group's owner may make and send its invite links (group_invite_links).
  groupInviteLinksOn(accountUid: string): Promise<boolean>
  // #477: whether a group's owner may choose what new members see of the past (group_new_member_history), and the choice.
  newMemberHistoryOn(accountUid: string): Promise<boolean>
  setNewMemberHistory(accountUid: string, edit: import('./group-history').NewMemberHistoryEdit): Promise<import('./group-history').NewMemberHistoryResult>
  // #761: who was taken out of a channel's discussion room, and letting one of them back.
  discussionBans(accountUid: string, channelId: string): Promise<import('./discussion-bans').DiscussionBan[]>
  // #626: whether a channel's owner may block from the channel (inquiry_block_hide), who is blocked there, and one more or one less.
  inquiryBlockOn(accountUid: string): Promise<boolean>
  inquiryBans(accountUid: string, channelId: string): Promise<import('./inquiry-bans').InquiryBan[]>
  setInquiryBan(accountUid: string, edit: import('./inquiry-bans').InquiryBanEdit): Promise<void>
  takeOutOfDiscussion(accountUid: string, edit: import('./discussion-bans').DiscussionRestore): Promise<'done' | 'unconfirmed'>
  restoreDiscussionMember(accountUid: string, edit: import('./discussion-bans').DiscussionRestore): Promise<void>
  createGroupInvite(accountUid: string, request: import('./group-invite').GroupInviteRequest): Promise<Pick<import('./group-invite').GroupInviteLink, 'token' | 'url' | 'expiresAt' | 'usageLimit'>>
  listGroupInvites(accountUid: string, chatId: string): Promise<import('./group-invite').GroupInviteLink[]>
  revokeGroupInvite(accountUid: string, token: string): Promise<void>
  checkGroupInvite(accountUid: string, token: string): Promise<import('./group-invite').GroupInvitePreview>
  joinGroupInvite(accountUid: string, token: string): Promise<import('./group-invite').GroupInviteJoin>
  chatFolders(accountUid: string): Promise<import('./chat-folders').ChatFolder[]>
  // Kept on this device and sent as soon as there is a line; a refusal comes as «folder-change-refused».
  saveChatFolder(accountUid: string, folder: import('./chat-folders').ChatFolder, create: boolean): Promise<void>
  deleteChatFolder(accountUid: string, folderId: string): Promise<void>
  reorderChatFolders(accountUid: string, folderIds: string[]): Promise<void>
  setChatAutoDelete(accountUid: string, chatId: string, seconds: number): Promise<'done' | 'unconfirmed'>
  accountAutoDeleteDefault(accountUid: string): Promise<number>
  setAccountAutoDeleteDefault(accountUid: string, seconds: number): Promise<number | 'unconfirmed'>
  openSubscriberInquiry(accountUid: string, channelId: string): Promise<string>
  openInquiryList(accountUid: string, request: import('./channel-inquiries').InquiryListRequest): Promise<void>
  closeInquiryList(accountUid: string, requestId: string): Promise<void>
  openInquiryThread(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest): Promise<void>
  closeInquiryThread(accountUid: string, requestId: string): Promise<void>
  inquiryReadView(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest, view: import('./channel-inquiries').InquiryReadView): Promise<void>
  // Plan 2026-11-15-inquiry-older-pages: the page before the open room's oldest message; its live page again.
  inquiryOlder(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest): Promise<void>
  inquiryLatest(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest): Promise<void>
  inquiryNewer(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest): Promise<void>
  // Review 14:4x: the open inquiry room's search, as a chat's.
  searchInquiry(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest, searchId: string, query: string): Promise<SearchSnapshot>
  moreInquirySearch(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest, searchId: string): Promise<SearchSnapshot>
  jumpInquirySearch(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest, searchId: string, messageId: string): Promise<void>
  closeInquirySearch(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest, searchId: string): Promise<void>
  sendInquiryMessage(accountUid: string, request: import('./channel-inquiries').InquiryTextRequest & { replyToId?: string }): Promise<'queued'>
  pickInquiryPhoto(accountUid: string): Promise<Uint8Array | null>
  sendInquiryPhoto(accountUid: string, request: import('./channel-inquiries').InquiryPhotoRequest, bytes: Uint8Array): Promise<'queued'>
  pickInquiryAttachment(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest, mode: import('./channel-inquiries').InquiryAttachmentMode): Promise<import('./uploads').AttachmentDraft | null>
  sendInquiryAttachment(accountUid: string, request: import('./channel-inquiries').InquiryAttachmentRequest, video: import('./uploads').VideoFacts | null): Promise<'queued'>
  discardInquiryAttachment(accountUid: string, id: string): Promise<void>
  // A message of the device's inquiry queue: sent again once the server refused it, or taken away.
  retryInquirySend(accountUid: string, id: string): Promise<void>
  enqueueChannelOperation(accountUid: string, request: import('./channel-operations').ChannelOperationRequest): Promise<'queued'>
  retryChannelOperation(accountUid: string, id: string): Promise<void>
  discardChannelOperation(accountUid: string, id: string): Promise<void>
  discardInquirySend(accountUid: string, id: string): Promise<void>
  finishInquiryVoice(accountUid: string, target: import('./channel-inquiries').InquiryVoiceTarget, bytes: Uint8Array): Promise<import('./voice-capture').VoiceCapturePreview>
  sendInquiryVoice(accountUid: string, request: import('./channel-inquiries').InquiryVoiceRequest): Promise<'queued'>
  beginInquiryVoice(accountUid: string, target: import('./channel-inquiries').InquiryVoiceTarget): Promise<import('./voice-capture').VoiceCaptureGrant>
  // A recording step for voice-check.log: a fixed step name and, for a failure, the error's name only.
  recordVoiceStep(step: { surface: 'chat' | 'inquiry'; step: string; name?: string; detail?: string }): void
  // A video message: the grant covers the camera too; activation uses the voice grant's own call.
  beginRoundVideo(accountUid: string, target: import('./voice-capture').VoiceCaptureTarget): Promise<import('./voice-capture').VoiceCaptureGrant>
  // #754: a video message that ended without being sent, a chat's or an inquiry's (chatId is then the inquiry's id).
  restRoundVideo(accountUid: string, target: import('./voice-capture').VoiceCaptureTarget): Promise<void>
  sendRoundVideo(accountUid: string, request: import('./round-video').RoundVideoSendRequest, bytes: Uint8Array): Promise<void>
  beginInquiryRoundVideo(accountUid: string, target: import('./channel-inquiries').InquiryVoiceTarget): Promise<import('./voice-capture').VoiceCaptureGrant>
  sendInquiryRoundVideo(accountUid: string, request: import('./channel-inquiries').InquiryVoiceTarget & { messageId: string; duration: number; thumb: string; replyToId?: string }, bytes: Uint8Array): Promise<'queued'>
  activateInquiryVoice(accountUid: string, target: import('./channel-inquiries').InquiryVoiceTarget): Promise<import('./voice-capture').VoiceCaptureGrant>
  editInquiryMessage(accountUid: string, request: import('./channel-inquiries').InquiryTextRequest): Promise<void>
  deleteInquiryMessage(accountUid: string, request: import('./channel-inquiries').InquiryTargetRequest): Promise<void>
  // Posts of a channel on screen: the channel's read mark (users/{uid}/channelReadMarks) moves to the furthest.
  channelPostsSeen(accountUid: string, channelId: string, postIds: string[]): Promise<void>
  reactInquiryMessage(accountUid: string, request: import('./channel-inquiries').InquiryReactionRequest): Promise<void>
  pinInquiryMessage(accountUid: string, request: import('./channel-inquiries').InquiryTargetRequest & { pinned: boolean }): Promise<void>
  setInquiryAutoDelete(accountUid: string, request: import('./channel-inquiries').InquiryAutoDeleteRequest): Promise<void>
  scheduleInquiryMessage(accountUid: string, request: import('./channel-inquiries').InquiryScheduleRequest): Promise<void>
  cancelInquiryScheduled(accountUid: string, request: import('./channel-inquiries').InquiryTargetRequest): Promise<void>
  inquiryForwardTargets(accountUid: string, source: ForwardSource): Promise<ForwardTarget[]>
  forwardInquiryText(accountUid: string, request: ForwardRequest): Promise<void>
  forwardInquiryMedia(accountUid: string, request: ForwardRequest): Promise<void>
  forwardInquiryBatch(accountUid: string, request: import('./forward-batch').ForwardBatchRequest): Promise<void>
  inquiryForwardRooms(accountUid: string, source: ForwardSource): Promise<import('./channel-inquiries').InquiryForwardRoom[]>
  forwardToInquiries(accountUid: string, request: import('./channel-inquiries').InquiryForwardRequest): Promise<import('./channel-inquiries').InquiryForwardOutcome>
  hideInquiryMessages(accountUid: string, inquiryId: string, messageIds: string[]): Promise<'done' | 'too-many'>
  // A profile picture opened from a profile, and the earlier ones this device remembers of that person.
  openProfilePhotos(accountUid: string, peerUid: string): Promise<{ count: number }>
  openRecaptchaTerms(which: 'privacy' | 'terms'): Promise<void>
  showProfilePhoto(accountUid: string, peerUid: string, index: number): Promise<import('./profile').AlbumPhoto | null>
  closeProfilePhotos(accountUid: string): Promise<void>
  sendInquirySticker(accountUid: string, request: import('./channel-inquiries').InquiryTargetRequest, stickerId: string): Promise<'queued'>
  sendInquiryPackSticker(accountUid: string, request: import('./channel-inquiries').InquiryTargetRequest, setId: string, itemId: string): Promise<'queued'>
  clearInquiryHistory(accountUid: string, request: import('./channel-inquiries').InquiryThreadRequest): Promise<'done' | 'unconfirmed'>
  refreshDiscussionJoin(accountUid: string): Promise<void>
  prepareDiscussionJoin(accountUid: string, request: DiscussionJoinRequest): Promise<void>
  discussionJoinAction(accountUid: string, action: DiscussionJoinAction): Promise<void>
  pickBackgroundPhoto(scope: BackgroundPhotoScope): Promise<{ id: string; bytes: Uint8Array } | null>
  prepareBackgroundPhoto(id: string, bytes: Uint8Array): Promise<void>
  releaseBackgroundPhoto(id: string): Promise<void>
  backgroundPhotoURL(scope: BackgroundPhotoScope, id: string): Promise<string>
  releaseBackgroundPhotoURL(token: string): Promise<void>
  chatBackground(accountUid: string, chatId: string): Promise<ChatBackgroundRecord>
  saveChatBackground(accountUid: string, chatId: string, edit: ChatBackgroundEdit): Promise<ChatBackgroundRecord>
  backgroundStorage(accountUid: string): Promise<BackgroundStorageSnapshot>
  removeStoredBackground(accountUid: string, removal: BackgroundStorageRemoval): Promise<void>
  setManualUnread(accountUid: string, request: ManualUnreadRequest): Promise<ManualUnreadSnapshot['state'] | null>
  checkManualUnread(accountUid: string, chatId: string): Promise<void>
  setDialogPin(accountUid: string, request: DialogPinRequest): Promise<DialogPinSnapshot['state'] | null>
  setDialogPinOrder(accountUid: string, request: DialogPinOrderRequest): Promise<void>
  checkDialogPin(accountUid: string, chatId: string): Promise<void>
  openParticipants(accountUid: string, chatId: string, requestId: string): Promise<void>
  closeParticipants(accountUid: string, requestId: string): Promise<void>
  addParticipantContact(accountUid: string, request: ParticipantAddRequest): Promise<ParticipantAddResult>
  addChatContact(accountUid: string, request: import('./participants').ChatContactRequest): Promise<import('./participants').ParticipantAddResult>
  addInquiryContact(accountUid: string, request: import('./channel-inquiries').InquiryContactRequest): Promise<import('./participants').ParticipantAddResult>
  deleteInquiryRoom(accountUid: string, inquiryId: string): Promise<'done' | 'unconfirmed'>
  // B521: reads the row's unread rooms to their newest message; how many rooms it read.
  readInquiryRow(accountUid: string, rowId: string): Promise<number>
  reactionSettings(accountUid: string): Promise<import('./reaction-settings').ReactionSettings>
  setReactionSettings(accountUid: string, patch: import('./reaction-settings').ReactionSettingsPatch): Promise<import('./reaction-settings').ReactionSettings>
  // #113 ②: the phones' invite notice (users/{uid}/settings/notify.contactJoined.muted).
  contactJoinedMuted(accountUid: string): Promise<boolean>
  setContactJoinedMuted(accountUid: string, muted: boolean): Promise<boolean>
  goneInquiries(accountUid: string, inquiryIds: string[]): Promise<{ answered: boolean; gone: string[]; waiting?: string[]; stayed?: string[] }>
  // B327: the account's personal · group · channel switch (contracts/B327-notify-settings-sync.md).
  setNotifyKind(accountUid: string, kind: import('./notify-kinds').NotifyKind, on: boolean): Promise<void>
  saveGroupName(accountUid: string, request: GroupNameEdit): Promise<GroupNameResult>
  refreshChannelJoinDecisions(accountUid: string): Promise<void>
  prepareChannelJoinDecision(accountUid: string, request: ChannelJoinDecisionRequest): Promise<void>
  channelJoinDecisionAction(accountUid: string, action: ChannelJoinDecisionAction): Promise<void>
  refreshChannelAccess(accountUid: string): Promise<void>
  prepareChannelAccess(accountUid: string, request: ChannelAccessRequest): Promise<void>
  channelAccessAction(accountUid: string, action: ChannelAccessAction): Promise<void>
  pickChannelPhoto(accountUid: string, binding: ChannelPhotoBinding): Promise<{ id: string; bytes: Uint8Array } | null>
  queueChannelPhoto(accountUid: string, request: ChannelPhotoUploadRequest, bytes: Uint8Array): Promise<void>
  channelPhotoUploadAction(accountUid: string, action: ChannelPhotoUploadAction): Promise<void>
  pickGroupPhoto(accountUid: string, binding: GroupPhotoBinding): Promise<{ id: string; bytes: Uint8Array } | null>
  queueGroupPhoto(accountUid: string, request: GroupPhotoUploadRequest, bytes: Uint8Array): Promise<void>
  pickNewGroupPhoto(accountUid: string, chatId: string): Promise<{ id: string; bytes: Uint8Array } | null>
  queueNewGroupPhoto(accountUid: string, request: GroupPhotoUploadRequest, bytes: Uint8Array): Promise<void>
  groupPhotoUploadAction(accountUid: string, action: GroupPhotoUploadAction): Promise<void>
  loadGroupPhoto(accountUid: string, request: GroupPhotoRequest): Promise<void>
  setVisibleDialogPhotos(accountUid: string, chatIds: string[]): Promise<void>
  setVisibleContactPhotos(accountUid: string, uids: string[]): Promise<void>
  rebaseNoteEditDraft(accountUid: string, request: import('./space-note-edit-rebase').NoteEditRebaseRequest): Promise<import('./space-note-edit-drafts').NoteEditDraftRecord>
  compareNoteEditDraft(accountUid: string, request: import('./space-note-edit-comparison').NoteEditComparisonRequest): Promise<import('./space-note-edit-comparison').NoteEditComparisonResult>
  closeNoteEditComparison(accountUid: string, id: string): Promise<void>
  startStoryCaptionDraft(accountUid: string, target: import('./story-caption-drafts').StoryCaptionDraftStart): Promise<import('./story-caption-drafts').StoryCaptionDraftRecord>
  readStoryCaptionDraft(accountUid: string, target: import('./story-caption-drafts').StoryCaptionDraftTarget): Promise<import('./story-caption-drafts').StoryCaptionDraftRecord>
  saveStoryCaptionDraft(accountUid: string, request: import('./story-caption-drafts').StoryCaptionDraftWrite): Promise<import('./story-caption-drafts').StoryCaptionDraftRecord>
  startNoteEditDraft(accountUid: string, target: import('./space-note-edit-drafts').NoteEditDraftStart): Promise<import('./space-note-edit-drafts').NoteEditDraftRecord>
  readNoteEditDraft(accountUid: string, target: import('./space-note-edit-drafts').NoteEditDraftTarget): Promise<import('./space-note-edit-drafts').NoteEditDraftRecord>
  carryNewNote(accountUid: string, request: import('./space-note-edit-drafts').NoteEditDraftCarry): Promise<import('./space-note-edit-drafts').NoteEditDraftRecord>
  saveNoteEditDraft(accountUid: string, request: import('./space-note-edit-drafts').NoteEditDraftWrite): Promise<import('./space-note-edit-drafts').NoteEditDraftRecord>
  setSpaceNotePin(accountUid: string, request: import('./space-note-pin').NotePinRequest): Promise<import('./space-note-pin').NotePinResult>
  readStoryViewRecords(accountUid: string, request: import('./story-view-records').StoryViewRecordsRequest): Promise<import('./story-view-records').StoryViewRecordsResult>
  readStoryHiddenAudience(accountUid: string, request: import('./story-hidden-audience').StoryHiddenAudienceRequest): Promise<import('./story-hidden-audience').StoryHiddenAudienceResult>
  closeStoryViewRecords(accountUid: string, id: string): Promise<void>
  storyViewers(accountUid: string, id: string, open: boolean): Promise<void>
  closeStoryHiddenAudience(accountUid: string, id: string): Promise<void>
  sendStoryReply(accountUid: string, request: import('./story-reply-send').StoryReplySendRequest): Promise<import('./story-reply-send').StoryReplySendReceipt>
  saveStoryReplyText(accountUid: string, request: import('./story-reply-text').StoryReplyTextWrite): Promise<import('./story-reply-text').StoryReplyTextRecord>
  refreshStoryReplyDraft(accountUid: string): Promise<void>
  prepareStoryReplyDraft(accountUid: string, request: import('./story-reply-draft').StoryReplyDraftPrepare): Promise<void>
  storyReplyDraftAction(accountUid: string, action: import('./story-reply-draft').StoryReplyDraftAction): Promise<void>
  refreshStoryHiddenChange(accountUid: string): Promise<void>
  refreshStoryPrivacyMove(accountUid: string): Promise<void>
  refreshStoryRemoval(accountUid: string): Promise<void>
  showNoteTrash(accountUid: string, requestId: string, open: boolean): Promise<void>
  readNoteText(accountUid: string, noteId: string): Promise<{ title: string; body: string } | null>
  // Kept on this device and sent as soon as there is a line; a refusal comes as «note-change-refused».
  changeNotes(accountUid: string, change: import('./note-changes').NoteChange): Promise<void>
  prepareStoryHiddenChange(accountUid: string, request: import('./story-hidden-change').StoryHiddenChangePrepare): Promise<void>
  prepareStoryPrivacyMove(accountUid: string, request: import('./story-privacy-move').StoryPrivacyMovePrepare): Promise<void>
  prepareStoryRemoval(accountUid: string, request: import('./story-removal').StoryRemovalPrepare): Promise<void>
  storyHiddenChangeAction(accountUid: string, action: import('./story-hidden-change').StoryHiddenChangeAction): Promise<void>
  storyPrivacyMoveAction(accountUid: string, action: import('./story-privacy-move').StoryPrivacyMoveAction): Promise<void>
  storyRemovalAction(accountUid: string, action: import('./story-removal').StoryRemovalAction): Promise<void>
  refreshStoryCaptionSave(accountUid: string): Promise<void>
  prepareStoryCaptionSave(accountUid: string, request: import('./story-caption-save').StoryCaptionSavePrepare): Promise<void>
  storyCaptionSaveAction(accountUid: string, action: import('./story-caption-save').StoryCaptionSaveAction): Promise<void>
  // The note's device draft goes to the server (contracts/360-note-autosave.md); tells how that ended.
  saveSpaceNoteText(accountUid: string, noteId: string): Promise<import('./space-note-text-save').NoteSaveResult>
  // The words are let go, or the note is deleted: no save of it goes from here on.
  stopSpaceNoteText(accountUid: string, noteId: string): Promise<void>
  refreshNoteCreation(accountUid: string): Promise<void>
  prepareNoteCreation(accountUid: string, request: import('./space-note-creation').NoteCreationPrepare): Promise<void>
  noteCreationAction(accountUid: string, action: import('./space-note-creation').NoteCreationAction): Promise<void>
  refreshStoryPublication(accountUid: string): Promise<void>
  prepareStoryPublication(accountUid: string, request: import('./story-publication').StoryPublicationPrepare): Promise<void>
  storyPublicationAction(accountUid: string, action: import('./story-publication').StoryPublicationAction): Promise<void>
  previewStoryComposerVideo(accountUid: string, source: import('./story-composer-video').StoryVideoSource): Promise<string>
  prepareStoryVideoPoster(accountUid: string, request: import('./story-composer-video').StoryVideoPosterRequest, bytes: Uint8Array): Promise<import('./story-composer-video').StoryVideoPoster>
  beginVoiceCapture(accountUid:string,target:import('./voice-capture').VoiceCaptureTarget):Promise<import('./voice-capture').VoiceCaptureGrant>
  activateVoiceCapture(accountUid:string,target:import('./voice-capture').VoiceCaptureTarget):Promise<import('./voice-capture').VoiceCaptureGrant>
  finishVoiceCapture(accountUid:string,target:import('./voice-capture').VoiceCaptureTarget,bytes:Uint8Array):Promise<import('./voice-capture').VoiceCapturePreview>
  // #532: the previewed recording cut to [from, to] seconds; the cut takes its place.
  trimVoiceCapture(accountUid:string,target:import('./voice-capture').VoiceCaptureTarget,sha256:string,from:number,to:number):Promise<{capture:import('./voice-capture').VoiceCapturePreview;duration:number}>
  sendVoiceCapture(accountUid:string,request:import('./voice-send').VoiceSendRequest,later?:import('./deferred-send').DeferredWhen):Promise<'queued'|'already'>
  resolveVoiceDraftNavigation(accountUid:string,request:import('./voice-draft-storage').VoiceDraftStorageNavigation):Promise<import('./voice-draft-storage').VoiceDraftNavigationResult>
  voiceDraftStorage(accountUid:string):Promise<import('./voice-draft-storage').VoiceDraftStorageSnapshot>
  removeStoredVoiceDraft(accountUid:string,removal:import('./voice-draft-storage').VoiceDraftStorageRemoval):Promise<void>
  readVoiceDraft(accountUid:string,chatId:string):Promise<import('./voice-draft').VoiceDraftRecord>
  writeVoiceDraft(accountUid:string,request:import('./voice-draft').VoiceDraftWrite):Promise<import('./voice-draft').VoiceDraftRecord>
  restoreVoiceDraft(accountUid:string,reference:import('./voice-draft').VoiceDraftReference):Promise<{record:import('./voice-draft').VoiceDraftRecord;preview:import('./voice-capture').VoiceCapturePreview}>
  openQueuedVoice(accountUid:string,request:import('./voice-queue-preview').VoiceQueueOpen):Promise<import('./voice-queue-preview').VoiceQueueView>
  releaseQueuedVoice(requestId:string):Promise<void>
  // #854: under a lock too — what was recorded goes to the chat's kept voice; `bytes` when it had not been handed over yet.
  keepVoiceCapture(accountUid:string,target:import('./voice-capture').VoiceCaptureTarget,request:import('./voice-capture').VoiceKeepRequest,bytes?:Uint8Array):Promise<import('./voice-draft').VoiceDraftRecord>
  releaseVoiceCapture(id:string):Promise<void>
  readStoryComposerAudio(accountUid:string,target:import('./story-composer-drafts').StoryComposerDraftTarget):Promise<import('./story-composer-audio-storage').StoryComposerAudioRecord>
  saveStoryComposerAudio(accountUid:string,request:import('./story-composer-audio-storage').StoryComposerAudioWrite):Promise<import('./story-composer-audio-storage').StoryComposerAudioRecord>
  previewStoryComposerAudio(accountUid:string,source:import('./story-composer-audio').StoryAudioSource):Promise<string>
  confirmStoryComposerAudio(accountUid:string,request:import('./story-composer-audio').StoryAudioConfirm):Promise<import('./story-composer-audio').StoryAudioReady>
  pickStoryComposerAudio(accountUid: string, target: import('./story-composer-photo').StoryComposerPhotoTarget): Promise<import('./story-composer-audio').StoryAudioCandidate | null>
  releaseStoryComposerAudio(id: string): Promise<void>
  pickStoryComposerVideo(accountUid: string, target: import('./story-composer-photo').StoryComposerPhotoTarget): Promise<import('./story-composer-video').StoryVideoCandidate | null>
  releaseStoryComposerVideo(id: string): Promise<void>
  checkStoryVideoPublication(accountUid: string, request: import('./story-video-observation').StoryVideoObservationRequest): Promise<import('./story-video-observation').StoryVideoObservation>
  publishStoryVideoPublication(accountUid: string, request: import('./story-video-publication-commit').StoryVideoPublishRequest): Promise<import('./story-video-publication').PendingStoryVideoPublication>
  uploadStoryVideoPublication(accountUid: string, request: import('./story-video-publication').StoryVideoUploadRequest): Promise<import('./story-video-publication').PendingStoryVideoPublication>
  pauseStoryVideoUpload(accountUid: string): Promise<void>
  readStoryVideoPublication(accountUid: string): Promise<import('./story-video-publication').PendingStoryVideoPublication | null>
  prepareStoryVideoPublication(accountUid: string, request: import('./story-video-publication').StoryVideoPublicationPrepare): Promise<import('./story-video-publication').PendingStoryVideoPublication | null>
  dismissStoryVideoPublication(accountUid: string, id: string): Promise<null>
  readStoryComposerVideo(accountUid: string, target: import('./story-composer-drafts').StoryComposerDraftTarget): Promise<import('./story-composer-video-storage').StoryComposerVideoRecord>
  saveStoryComposerVideo(accountUid: string, request: import('./story-composer-video-storage').StoryComposerVideoWrite): Promise<import('./story-composer-video-storage').StoryComposerVideoRecord>
  readStoryComposerPhoto(accountUid: string, target: import('./story-composer-drafts').StoryComposerDraftTarget): Promise<import('./story-composer-photo').StoryComposerPhotoRecord>
  pickStoryComposerPhoto(accountUid: string, target: import('./story-composer-photo').StoryComposerPhotoTarget): Promise<{ id: string; bytes: Uint8Array } | null>
  saveStoryComposerPhoto(accountUid: string, request: import('./story-composer-photo').StoryComposerPhotoWrite, full?: Uint8Array, thumbnail?: Uint8Array): Promise<import('./story-composer-photo').StoryComposerPhotoRecord>
  readStoryComposerDraft(accountUid: string, target: import('./story-composer-drafts').StoryComposerDraftTarget): Promise<import('./story-composer-drafts').StoryComposerDraftRecord>
  saveStoryComposerDraft(accountUid: string, request: import('./story-composer-drafts').StoryComposerDraftWrite): Promise<import('./story-composer-drafts').StoryComposerDraftRecord>
  readNoteDraft(accountUid: string, target: import('./space-note-drafts').NoteDraftTarget): Promise<import('./space-note-drafts').NoteDraftRecord>
  openNoteDraft(accountUid: string): Promise<import('./space-note-drafts').NoteDraftRecord>
  saveNoteDraft(accountUid: string, request: import('./space-note-drafts').NoteDraftWrite): Promise<import('./space-note-drafts').NoteDraftRecord>
  searchNotePage(accountUid: string, request: import('./space-note-search').NotePageSearch): Promise<import('./space-note-search').NotePageSearchResult>
  openOwnStoryAudio(accountUid: string, request: import('./own-story-audio').OwnStoryAudioRequest): Promise<void>
  closeOwnStoryAudio(accountUid: string, selectionId: string): Promise<void>
  openOwnStoryVideo(accountUid: string, request: import('./own-story-video').OwnStoryVideoRequest): Promise<void>
  closeOwnStoryVideo(accountUid: string, selectionId: string): Promise<void>
  openOwnStoryPhoto(accountUid: string, request: import('./own-story-photo').OwnStoryPhotoRequest): Promise<void>
  closeOwnStoryPhoto(accountUid: string, selectionId: string): Promise<void>
  openPeerStories(accountUid: string, request: import('./peer-stories').PeerStoriesRequest): Promise<import('./peer-stories').PeerStoriesResult>
  closePeerStories(accountUid: string, id: string): Promise<void>
  peerStorySeen(accountUid: string, target: import('./peer-stories').PeerStoryTarget): Promise<void>
  readPeerStoryReaction(accountUid: string, target: import('./peer-stories').PeerStoryTarget): Promise<string | null>
  setPeerStoryReaction(accountUid: string, request: import('./peer-stories').PeerStoryReaction): Promise<string | null>
  openPeerStoryLink(accountUid: string, request: import('./peer-stories').PeerStoryLink): Promise<void>
  openPeerStoryPhoto(accountUid: string, request: import('./peer-stories').PeerStoryPhotoRequest): Promise<void>
  preloadPeerStoryPhoto(accountUid: string, request: import('./peer-stories').PeerStoryPhotoRequest): Promise<void>
  closePeerStoryPhoto(accountUid: string, selectionId: string): Promise<void>
  openPeerStoryVideo(accountUid: string, request: import('./peer-stories').PeerStoryVideoRequest): Promise<void>
  preloadPeerStoryVideo(accountUid: string, request: import('./peer-stories').PeerStoryVideoRequest): Promise<void>
  closePeerStoryVideo(accountUid: string, selectionId: string): Promise<void>
  openPeerStoryPhotoAudio(accountUid: string, request: import('./peer-stories').PeerStoryPhotoAudioRequest): Promise<void>
  closePeerStoryPhotoAudio(accountUid: string, selectionId: string): Promise<void>
  openOwnStories(accountUid: string, request: import('./own-stories').OwnStoriesRequest): Promise<void>
  pageOwnStories(accountUid: string, request: import('./own-stories').OwnStoriesPageRequest): Promise<void>
  closeOwnStories(accountUid: string, requestId: string): Promise<void>
  openStoryCaptionLink(accountUid: string, request: import('./story-caption-link').StoryCaptionLinkRequest): Promise<void>
  selectOwnStory(accountUid: string, request: import('./own-stories').OwnStorySelection): Promise<void>
  openSpaceNotes(accountUid: string, requestId: string): Promise<void>
  closeSpaceNotes(accountUid: string, requestId: string): Promise<void>
  spaceNotesPreview(accountUid: string): Promise<import('./space-notes').NotesListPreview | null>
  selectSpaceNote(accountUid: string, request: import('./space-notes').SpaceNoteSelection): Promise<void>
  // resting: not seen only because the window is hidden, with a channel surface open in it (its reads rest, what they showed stays).
  setChannelsVisible(accountUid: string, visible: boolean, resting?: boolean): Promise<void>
  refreshChannels(accountUid: string): Promise<void>
  openChannelPhotoClear(accountUid: string, request: import('./channel-photo-clear').ChannelPhotoClear): Promise<void>
  clearChannelPhoto(accountUid: string, request: import('./channel-photo-clear').ChannelPhotoClear): Promise<import('./channel-photo-clear').ChannelPhotoClearResult>
  closeChannelPhotoClear(accountUid: string, requestId: string): Promise<void>
  openChannelName(accountUid: string, request: import('./channel-name').ChannelNameEdit): Promise<void>
  saveChannelName(accountUid: string, request: import('./channel-name').ChannelNameEdit): Promise<import('./channel-name').ChannelNameResult>
  closeChannelName(accountUid: string, requestId: string): Promise<void>
  openChannelTags(accountUid: string, request: import('./channel-tags').ChannelTagsEdit): Promise<void>
  saveChannelTags(accountUid: string, request: import('./channel-tags').ChannelTagsEdit): Promise<import('./channel-tags').ChannelTagsResult>
  closeChannelTags(accountUid: string, requestId: string): Promise<void>
  openChannelIntroduction(accountUid: string, request: import('./channel-introduction').ChannelIntroductionEdit): Promise<void>
  saveChannelIntroduction(accountUid: string, request: import('./channel-introduction').ChannelIntroductionEdit): Promise<import('./channel-introduction').ChannelIntroductionResult>
  closeChannelIntroduction(accountUid: string, requestId: string): Promise<void>
  discussionLeaveWork(accountUid: string, request: import('./channel-discussion-navigation').ChannelDiscussionNavigation): Promise<import('./channel-discussion-leave-work').DiscussionLeaveWork>
  resolveDiscussionDeparture(accountUid: string, request: import('./channel-discussion-navigation').ChannelDiscussionNavigation): Promise<Omit<import('./group-leave').GroupLeaveRequest, 'id'>>
  discussionRowDeparture(accountUid: string, chatId: string): Promise<import('./channel-discussion-navigation').ChannelDiscussionNavigation>
  resolveChannelDiscussion(accountUid: string, request: import('./channel-discussion-navigation').ChannelDiscussionNavigation): Promise<import('./channel-discussion-navigation').ChannelDiscussionDestination>
  openChannelAdminAppointment(accountUid: string, request: import('./channel-admin-appointment').ChannelAdminAppointment): Promise<void>
  appointChannelAdmin(accountUid: string, request: import('./channel-admin-appointment').ChannelAdminAppointment): Promise<import('./channel-admin-appointment').ChannelAdminAppointmentResult>
  closeChannelAdminAppointment(accountUid: string, requestId: string): Promise<void>
  openChannelAdminRemoval(accountUid: string, request: import('./channel-admin-removal').ChannelAdminRemoval): Promise<void>
  removeChannelAdmin(accountUid: string, request: import('./channel-admin-removal').ChannelAdminRemoval): Promise<import('./channel-admin-removal').ChannelAdminRemovalResult>
  closeChannelAdminRemoval(accountUid: string, requestId: string): Promise<void>
  openChannelAdminPermissions(accountUid: string, request: import('./channel-admin-permissions').ChannelAdminPermissionsEdit): Promise<void>
  saveChannelAdminPermissions(accountUid: string, request: import('./channel-admin-permissions').ChannelAdminPermissionsEdit): Promise<import('./channel-admin-permissions').ChannelAdminPermissionsResult>
  closeChannelAdminPermissions(accountUid: string, requestId: string): Promise<void>
  openChannelAdmins(accountUid: string, request: import('./channel-admins').ChannelAdminsSelection): Promise<void>
  closeChannelAdmins(accountUid: string, requestId: string): Promise<void>
  openChannelSubscribers(accountUid: string, request: import('./channel-subscribers').ChannelSubscribersSelection): Promise<void>
  // Decide-73 A1: the next page after the subscribers read so far.
  moreChannelSubscribers(accountUid: string, requestId: string): Promise<void>
  // Decide-73 Q7: the inquiry row ids (sub_inq_… · own_inq_…) this account muted in the window.
  setInquiryMutes(accountUid: string, ids: string[]): Promise<void>
  // … and the ones it put away: the app's number leaves out what stands behind them.
  setInquiryArchiveState(accountUid: string, ids: string[]): Promise<void>
  closeChannelSubscribers(accountUid: string, requestId: string): Promise<void>
  openChannelJoinRequests(accountUid: string, request: import('./channel-join-requests').ChannelJoinRequestsSelection): Promise<void>
  closeChannelJoinRequests(accountUid: string, requestId: string): Promise<void>
  openPublicPreviewPhotos(accountUid: string, request: import('./channel-public-preview').PublicChannelPhotosRequest): Promise<void>
  closePublicPreviewPhotos(accountUid: string, requestId: string): Promise<void>
  copyListedChannelShareText(accountUid: string, request: import('./channel-share').ChannelShareRequest): Promise<void>
  copyListedChannelLink(accountUid: string, request: import('./channel-share').ChannelShareRequest): Promise<void>
  copyPublicChannelShareText(accountUid: string, request: import('./channel-share').ChannelShareRequest): Promise<void>
  copyPublicChannelLink(accountUid: string, request: import('./channel-share').ChannelShareRequest): Promise<void>
  openPublicPreviewMembership(accountUid: string, request: import('./channel-membership-info').ChannelMembershipRequest): Promise<void>
  closePublicPreviewMembership(accountUid: string, requestId: string): Promise<void>
  showChannelCover(accountUid: string, request: import('./channels').ChannelCoverRequest): Promise<void>
  hideChannelCover(accountUid: string, requestId: string): Promise<void>
  setVisibleChannelPhotos(accountUid: string, ids: string[]): Promise<void>
  openPersonalChannel(accountUid: string, request: import('./personal-channel').PersonalChannelCardRequest): Promise<void>
  closePersonalChannel(accountUid: string, requestId: string): Promise<void>
  openOwnedChannels(accountUid: string, requestId: string): Promise<void>
  closeOwnedChannels(accountUid: string, requestId: string): Promise<void>
  savePersonalChannel(accountUid: string, link: import('./personal-channel').PersonalChannelLink): Promise<'done' | 'unconfirmed'>
  resolveChannelPostPin(accountUid: string, request: import('./channel-post-pin-resolution').ChannelPostPinResolution): Promise<import('./channel-post-pin-resolution').ChannelPostPinResolutionResult>
  clearChannelPostExtraPin(accountUid: string, request: import('./channel-post-extra-pin').ChannelPostExtraPinRequest): Promise<import('./channel-post-extra-pin').ChannelPostExtraPinResult>
  saveChannelPostPin(accountUid: string, request: import('./channel-post-pin-edit').ChannelPostPinEdit): Promise<import('./channel-post-pin-edit').ChannelPostPinResult>
  setPostVisibility(accountUid: string, request: import('./channel-post-visibility').PostVisibilityRequest): Promise<import('./channel-post-visibility').PostVisibilityResult>
  openPublicPreviewComments(accountUid: string, request: import('./channel-comments').ChannelCommentsRequest): Promise<void>
  closePublicPreviewComments(accountUid: string, selectionId: string): Promise<void>
  // Decide-76 C5: the next page of the post's comments.
  morePublicPreviewComments(accountUid: string, selectionId: string): Promise<void>
  openPublicPreviewMedia(accountUid: string, request: import('./channel-post-media').ChannelPostMediaRequest): Promise<void>
  prefetchPublicPreviewMedia(accountUid: string, request: import('./channel-post-media').ChannelPostMediaRequest): Promise<void>
  closePublicPreviewMedia(accountUid: string, selectionId: string): Promise<void>
  openPublicChannelLink(accountUid: string, request: import('./channel-share').PublicChannelLinkRequest): Promise<void>
  openPublicChannelPreview(accountUid: string, request: import('./channel-public-preview').PublicChannelPreviewRequest): Promise<void>
  closePublicChannelPreview(accountUid: string, requestId: string): Promise<void>
  openPublicPreviewChannelFeed(accountUid: string, requestId: string): Promise<void>
  loadPublicPreviewPosts(accountUid: string, requestId: string): Promise<void>
  searchPublicChannels(accountUid: string, request: import('./channel-discovery').ChannelDiscoveryRequest): Promise<void>
  // iOS channel tab: recent posts of the account's channels, the discover rail and categories.
  // B364: view — the feed's width and pixel ratio, for the size of the server copy its pictures take.
  openChannelHome(accountUid: string, view?: import('./photo-sizes').ChannelFeedView): Promise<void>
  // #557: a feed card of several pictures is on this one (0 when it first comes on screen); the one after it is read ahead.
  showChannelHomePage(accountUid: string, channelId: string, postId: string, page: number): Promise<void>
  checkAppUpdate(): Promise<void>
  installAppUpdate(): Promise<void>
  // The version gate's page (app_config/desktop storeUrl or the release page), and quitting from its screen.
  openUpdatePage(): Promise<void>
  quitApp(): Promise<void>
  // #516: the media viewer's own window — asked for (over the whole screen or in the chat window's place), shown once it is
  // drawn, reshaped, and let go.
  viewerWindow(step: 'open-full' | 'open-small' | 'show' | 'full' | 'small' | 'close'): Promise<void>
  // The server turned this version away: update now (tdesktop Core::UpdateApplication).
  updateApplication(): Promise<void>
  closeChannelHome(accountUid: string): Promise<void>
  // #451: a post left out of the first list, on the account (or back in it).
  setChannelPostHidden(accountUid: string, channelId: string, postId: string, hidden: boolean): Promise<void>
  refreshChannelHome(accountUid: string): Promise<void>
  // #891: the next posts under the ones the tab has; and a post of it that was opened, read again (one deleted since leaves the tab).
  moreChannelHome(accountUid: string): Promise<void>
  openedChannelHomePost(accountUid: string, channelId: string, postId: string): Promise<void>
  setVisibleChannelStories(accountUid: string, channelIds: string[]): Promise<void>
  setStoryRowShown(accountUid: string, shown: boolean): Promise<void>
  setChannelStoryScreen(accountUid: string, channelId: string | null): Promise<void>
  channelStoryMedia(accountUid: string, channelId: string, storyId: string): Promise<import('./channel-stories').ChannelStoryMedia>
  markChannelStoryViewed(accountUid: string, channelId: string, storyId: string): Promise<void>
  reactToChannelStory(accountUid: string, channelId: string, storyId: string, emoji: string): Promise<string | null>
  publishChannelStory(accountUid: string, input: import('./channel-stories').ChannelStoryPublish): Promise<void>
  removeChannelStory(accountUid: string, channelId: string, storyId: string): Promise<void>
  openChannelCategory(accountUid: string, category: string): Promise<void>
  closeChannelCategory(accountUid: string): Promise<void>
  closeChannelDiscovery(accountUid: string, requestId: string): Promise<void>
  refreshChannelCreation(accountUid: string): Promise<void>
  // #564: null — to be made the way before (prepareChannelCreation).
  makeChannel(accountUid: string, request: import('./channel-creation').ChannelCreationPrepare): Promise<import('./channel-creation').MadeChannel | null>
  prepareChannelCreation(accountUid: string, request: import('./channel-creation').ChannelCreationPrepare): Promise<void>
  channelCreationAction(accountUid: string, action: import('./channel-creation').ChannelCreationAction): Promise<void>
  refreshPostCreation(accountUid: string): Promise<void>
  preparePostCreation(accountUid: string, request: import('./channel-post-creation').PostCreationPrepare, photos?: import('./channel-post-photo').PostMediaInput[]): Promise<void>
  pickChannelPostMedia(accountUid: string, remaining: number): Promise<import('./channel-post-photo').PickedPostMedia[]>
  // #609: files dropped or pasted onto the post box, read as picked ones are.
  addChannelPostMedia(accountUid: string, remaining: number, files: File[]): Promise<import('./channel-post-photo').PickedPostMedia[]>
  previewChannelPostVideo(accountUid: string, id: string): Promise<string>
  // #612: the picked file as it goes up unchanged but for its place, moment and device; null when it has to be made anew.
  originalChannelPostVideo(accountUid: string, id: string): Promise<import('./channel-post-photo').OriginalPostVideo | null>
  releaseChannelPostVideo(accountUid: string, id: string): Promise<void>
  // #1085: the photos and videos of the post still here.
  postCreationMedia(accountUid: string, id: string): Promise<import('./channel-post-photo').PostMediaInput[]>
  postCreationAction(accountUid: string, action: import('./channel-post-creation').PostCreationAction): Promise<void>
  prepareCommentCreation(accountUid: string, request: import('./channel-comment-creation').CommentCreationPrepare): Promise<void>
  commentCreationAction(accountUid: string, action: import('./channel-comment-creation').CommentCreationAction): Promise<void>
  readPostDraft(accountUid: string, target: import('./channel-post-drafts').PostDraftTarget): Promise<import('./channel-post-drafts').PostDraftRecord>
  savePostDraft(accountUid: string, request: import('./channel-post-drafts').PostDraftWrite): Promise<import('./channel-post-drafts').PostDraftRecord>
  selectCommentDraftParent(accountUid: string, request: import('./channel-comment-drafts').CommentDraftParent): Promise<import('./channel-comment-drafts').CommentDraftRecord>
  readCommentDraft(accountUid: string, target: import('./channel-comment-drafts').CommentDraftTarget): Promise<import('./channel-comment-drafts').CommentDraftRecord>
  saveCommentDraft(accountUid: string, request: import('./channel-comment-drafts').CommentDraftWrite): Promise<import('./channel-comment-drafts').CommentDraftRecord>
  openChannelComments(accountUid: string, request: import('./channel-comments').ChannelCommentsRequest): Promise<void>
  closeChannelComments(accountUid: string, selectionId: string): Promise<void>
  moreChannelComments(accountUid: string, selectionId: string): Promise<void>
  openChannelPosts(accountUid: string, request: import('./channel-posts').ChannelPostsRequest): Promise<void>
  openChannelHomeMedia(accountUid: string, request: import('./channel-post-media').ChannelPostMediaRequest): Promise<void>
  prefetchChannelHomeMedia(accountUid: string, request: import('./channel-post-media').ChannelPostMediaRequest): Promise<void>
  closeChannelHomeMedia(accountUid: string, selectionId: string): Promise<void>
  openChannelPostMedia(accountUid: string, request: import('./channel-post-media').ChannelPostMediaRequest): Promise<void>
  prefetchChannelPostMedia(accountUid: string, request: import('./channel-post-media').ChannelPostMediaRequest): Promise<void>
  closeChannelPostMedia(accountUid: string, selectionId: string): Promise<void>
  closeChannelPosts(accountUid: string, requestId: string): Promise<void>
  // #619 S12: the posts of the open channel now on screen; `all` for one drawn with every picture it has.
  showChannelPostPictures(accountUid: string, requestId: string, posts: { id: string; all: boolean }[]): Promise<void>
  // #616: the arrow of a picture automatic download held back, pressed: in the open channel (postId and its index), or in the channel tab.
  fetchChannelPicture(accountUid: string, place: 'channel' | 'home' | 'card', picture: { channelId: string; postId: string; index: number }): Promise<void>
  clearGroupPhoto(accountUid: string, request: GroupPhotoClear): Promise<GroupPhotoResult>
  saveGroupAnnouncement(accountUid: string, request: GroupAnnouncementEdit): Promise<GroupAnnouncementResult>
  // #100 ③: the creator's «멤버 권한» (shown only while group_member_rights is on).
  groupMemberRightsOn(accountUid: string): Promise<boolean>
  saveMemberRights(accountUid: string, request: import('./group-member-rights').MemberRightsEdit): Promise<import('./group-member-rights').MemberRightsResult>
  forwardTargets(accountUid: string, source: ForwardSource): Promise<ForwardTarget[]>
  cancelChannelForward(accountUid: string, operationId: string): Promise<boolean>
  channelForwardTargets(accountUid: string, share: import('./channel-share').ChannelShareRequest): Promise<ForwardTarget[]>
  // #993: whether a post is shared with friends as contracts/993 says (channel_post_share, with the two switches of a post's copies).
  channelPostShareOn(accountUid: string): Promise<boolean>
  showPostCards(accountUid: string, cards: import('./post-card').ShownPostCard[]): Promise<void>
  // Backlog #37 ①-가: whether a subscribers-only post may be forwarded (channel_forward_media).
  channelForwardMediaOn(accountUid: string): Promise<boolean>
  forwardChannelPostLink(accountUid: string, request: import('./channel-share').ChannelPostForwardRequest): Promise<import('./channel-share').ChannelPostForwarded>
  forwardText(accountUid: string, request: ForwardRequest): Promise<void>
  forwardBatch(accountUid: string, request: ForwardBatchRequest): Promise<void>
  forwardMedia(accountUid: string, request: ForwardRequest): Promise<void>
  cancelForward(accountUid: string, operationId: string): Promise<boolean>
  // F-forward: the forward waiting in a chat's field (contracts/F-forward-draft.md).
  setForwardDraft(accountUid: string, chatId: string, sources: ForwardSource[]): Promise<import('./forward-draft').ForwardDraftView>
  forwardDraft(accountUid: string, chatId: string): Promise<import('./forward-draft').ForwardDraftView | null>
  setForwardDraftDrop(accountUid: string, chatId: string, drop: import('./forward').ForwardDrop | null): Promise<import('./forward-draft').ForwardDraftView | null>
  clearForwardDraft(accountUid: string, chatId: string): Promise<void>
  moveForwardDraft(accountUid: string, from: string, to: string): Promise<import('./forward-draft').ForwardDraftView>
  forwardDraftTargets(accountUid: string, chatId: string): Promise<ForwardTarget[]>
  forwardDraftPreview(accountUid: string, chatId: string): Promise<ChatMessage[]>
  closeForwardDraftPreview(accountUid: string, chatId: string): Promise<void>
  sendForwardDraft(accountUid: string, chatId: string, operationId: string, targets?: string[], silent?: boolean, comment?: string): Promise<void>
  authentication: AuthenticationBridge
  appLock: import('./app-lock').AppLockBridge
  snapshot(): Promise<DesktopSnapshot>
  updatePreferences(patch: Partial<Preferences>): Promise<DesktopSnapshot>
  refreshProfile(accountUid: string): Promise<void>
  refreshContacts(accountUid: string): Promise<void>
  saveBio(accountUid: string, edit: BioEdit): Promise<BioSaveResult>
  saveProfileName(accountUid: string, edit: ProfileNameEdit): Promise<ProfileNameSaveResult>
  clearProfilePhoto(accountUid: string, edit: ProfilePhotoClear): Promise<ProfilePhotoClearResult>
  pickProfilePhoto(accountUid: string, version: string): Promise<{ id: string; bytes: Uint8Array } | null>
  queueProfilePhoto(accountUid: string, version: string, id: string, bytes: Uint8Array): Promise<void>
  // 'checking': sent, and no answer came; «profile-answered» says what became of it.
  profilePhotoUploadAction(accountUid: string, action: ProfilePhotoUploadAction): Promise<'done' | 'checking'>
  // #856: the old photos whose files are gone from the server leave the list.
  checkProfilePhotoHistory(accountUid: string): Promise<void>
  profilePhotoHistoryAction(accountUid: string, action: ProfilePhotoHistoryAction): Promise<void>
  pickContactPhoto(accountUid: string, binding: ContactPhotoBinding): Promise<{ id: string; bytes: Uint8Array } | null>
  saveContactPhoto(accountUid: string, edit: ContactPhotoEdit, bytes?: Uint8Array): Promise<void>
  contactPhotoStorage(accountUid: string): Promise<ContactPhotoStorage>
  removeStoredContactPhoto(accountUid: string, removal: ContactPhotoRemoval): Promise<void>
  copyProfileId(accountUid: string): Promise<void>
  // B266: anyone this account meets; hint is the name the opening screen shows, for when no public profile can be read.
  openContactProfile(accountUid: string, uid: string, requestId: string, hint?: string): Promise<void>
  addProfileContact(accountUid: string, requestId: string): Promise<import('./participants').ParticipantAddResult>
  closeContactProfile(accountUid: string, requestId: string): Promise<void>
  copyContactId(accountUid: string, requestId: string): Promise<void>
  saveContactDetails(accountUid: string, requestId: string, edit: ContactDetailsEdit): Promise<void>
  deleteContact(accountUid: string, requestId: string, operationId: string, version: string): Promise<void>
  undoContactDelete(accountUid: string, operationId: string): Promise<boolean>
  searchContact(accountUid: string, requestId: string, publicId: string): Promise<void>
  resolveProfileLink(accountUid: string, morseId: string): Promise<{ uid: string; displayName: string } | null>
  addContact(accountUid: string, requestId: string): Promise<void>
  closeContactSearch(accountUid: string, requestId: string): Promise<void>
  startContactChat(accountUid: string, requestId: string): Promise<string>
  openUnlistedDirect(accountUid: string, chatId: string): Promise<string>
  startMemberChat(accountUid: string, groupChatId: string, peerUid: string): Promise<string>
  discardDirectDraft(accountUid: string, chatId: string): Promise<void>
  leavePendingDirect(accountUid: string, chatId: string): Promise<boolean>
  thirdPartyNotices(): Promise<string>
  history(accountUid: string, chatId: string, before?: MessagePosition): Promise<HistorySnapshot>
  newerHistory(accountUid: string, chatId: string, after: MessagePosition): Promise<HistorySnapshot>
  latestHistory(accountUid: string, chatId: string): Promise<HistorySnapshot>
  closeHistory(accountUid: string, chatId: string, place?: LeftPlace | null): Promise<void>
  // B598 gap 2 (나-4): the person moved in the room; a notice's message waiting for the network is not gone to.
  dropEntryWait(accountUid: string, chatId: string): Promise<void>
  nearRoom(accountUid: string, chatId: string): Promise<void>
  leftPlace(accountUid: string, chatId: string): Promise<LeftPlace | null>
  searchMessages(accountUid: string, chatId: string, searchId: string, query: string): Promise<SearchSnapshot>
  moreSearch(accountUid: string, chatId: string, searchId: string): Promise<SearchSnapshot>
  sharedMedia(accountUid: string, chatId: string, searchId: string, filter: import('./search').SharedMediaFilter, query?: string): Promise<SearchSnapshot>
  closeSearch(accountUid: string, chatId: string, searchId: string): Promise<void>
  openRoomMedia(accountUid: string, chatId: string, id: string, ends: import('./media-strip').RoomMediaEnds): Promise<import('./media-strip').RoomMediaSnapshot>
  moreRoomMedia(accountUid: string, chatId: string, side: import('./media-strip').StripSide): Promise<import('./media-strip').RoomMediaSnapshot>
  holdRoomMedia(accountUid: string, chatId: string, messageId: string, version: string): Promise<void>
  closeRoomMedia(accountUid: string, chatId: string): Promise<void>
  jumpSearch(accountUid: string, chatId: string, searchId: string, messageId: string): Promise<HistorySnapshot>
  jumpReply(accountUid: string, chatId: string, messageId: string, version: string): Promise<HistorySnapshot>
  // An answer on screen whose quote was not asked for (ReplyPreview.unasked).
  replyShown(accountUid: string, chatId: string, messageId: string): Promise<void>
  jumpDate(accountUid: string, chatId: string, at: number): Promise<HistorySnapshot>
  jumpUnread(accountUid: string, chatId: string): Promise<HistorySnapshot | null | 'wait' | 'failed'>
  // Review 23:1x (contract R15): 'missing' — the server has no such message; the window says so and enters as it would
  // with none (an ordinary unread entry), or keeps its screen when the room was open already (B597).
  jumpMessage(accountUid: string, chatId: string, messageId: string): Promise<HistorySnapshot | 'missing' | 'failed'>
  // readAt (#87): when each read it (ms), null when not known; absent when times are not shown (hidden by this account).
  pollVoters(accountUid: string, chatId: string, messageId: string): Promise<PollVoters>
  messageReaders(accountUid: string, chatId: string, messageId: string): Promise<{ uid: string; name: string; readAt?: number | null }[]>
  refreshDialogs(accountUid: string): Promise<void>
  retryLinkNow(accountUid: string): Promise<void>
  markVisibleRead(accountUid: string, chatId: string, revision: number, messageId: string): Promise<boolean>
  markReactionVisible(accountUid: string, chatId: string, messageId: string): Promise<boolean>
  markBottomRead(accountUid: string, chatId: string, revision: number): Promise<boolean>
  openMedia(accountUid: string, chatId: string, request: MediaRequest): Promise<MediaReady>
  closeMedia(accountUid: string, requestId: string): Promise<void>
  // Telegram's automatic media download: the picture of one photo message, if it can be previewed.
  // B252: a sticker bubble's picture (every bubble of a room at once), and whether it plays as video.
  stickerPreview(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<{ url: string; video: boolean } | typeof import('./media').previewInterrupted | null>
  photoPreview(accountUid: string, chatId: string, request: import('./media').MediaRequest, asked: boolean): Promise<string | null>
  photoThumb(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<string | null>
  // #163: a video's place came on screen (true) or left it; main fetches it ahead under the person's limit.
  videoShown(accountUid: string, chatId: string, request: import('./media').MediaRequest, shown: boolean): Promise<void>
  channelVideoShown(accountUid: string, request: import('./channel-post-media').ChannelPostMediaRequest, shown: boolean): Promise<void>
  // #613: a video's first frame (base64 JPEG) kept on this device, else where the window can draw it from and how far in (a part of its length); `read` false asks only for a kept one.
  videoFrame(accountUid: string, chatId: string, request: import('./media').MediaRequest, read: boolean): Promise<{ frame: string } | { token: string; at: number } | null>
  cancelVideoFrame(accountUid: string, requestId: string): Promise<void>
  keepVideoFrame(accountUid: string, token: string, bytes: Uint8Array | null): Promise<string | null>
  // #631: a round video to play by itself, silent, where its bubble is on screen: the last part of its address, or null when this
  // one does not. `whole`: not before all of it is here (the window could not play it as it came).
  openRoundLoop(accountUid: string, chatId: string, request: import('./media').MediaRequest, whole: boolean): Promise<string | null>
  closeRoundLoop(accountUid: string, requestId: string): Promise<void>
  // #453: a channel post's film, played silent in its card: the address's last part, or null (it does not play by itself).
  openChannelFilm(accountUid: string, surface: 'home' | 'channel', request: import('./channel-post-media').ChannelPostMediaRequest): Promise<string | null>
  closeChannelFilm(accountUid: string, selectionId: string): Promise<void>
  // B558: stop a photo loading in its bubble.
  cancelPhotoPreview(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<void>
  // P2 gaps-21 ★13: a one-time token for the file saved (showSavedFile shows it in its folder), or false.
  saveMedia(accountUid: string, requestId: string): Promise<string | false>
  // #365: a profile photo as it stands on screen; answered as saveMedia is.
  savePicture(bytes: Uint8Array): Promise<string | false>
  showSavedFile(token: string): Promise<boolean>
  // B323-a·b: a picture or a video the window chose, held by main and shown from the address it answers.
  holdLocalPreview(bytes: Uint8Array): Promise<string>
  releaseLocalPreview(url: string): Promise<void>
  // F5: a press lost before it did anything, for this device's tap-check.log.
  recordLostTap(lost: { at: number; detail: string }): Promise<void>
  // #293: how one swipe ended, written to tap-check.log with the gesture inputs main was given around it.
  recordSwipe(swipe: SwipeReport): Promise<void>
  // F2: a file bubble's own fetching and opening (tdesktop Document _savel/_cancell/_openl).
  fileState(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<import('./media').FileState>
  fetchFile(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<void>
  cancelFile(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<void>
  openFile(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<'opened' | 'shown' | 'cancelled'>
  showFileInFolder(accountUid: string, chatId: string, request: import('./media').MediaRequest): Promise<void>
  pickAttachment(accountUid: string, chatId: string, mode: AttachmentPickMode): Promise<AttachmentDraft | null>
  dropAttachments(accountUid: string, chatId: string, files: File[], mode: AttachmentDropMode): Promise<AttachmentDraft | null>
  pasteAttachments(accountUid: string, chatId: string, files: File[]): Promise<AttachmentDraft>
  // P2 gaps-6 #5: a paste past one message as a «message.txt» selection (tdesktop sendTextAsFile).
  pasteTextFile(accountUid: string, chatId: string, text: string): Promise<AttachmentDraft>
  discardAttachment(accountUid: string, id: string): Promise<void>
  // B311: the next item of a picked selection that is sent one at a time, or null.
  // B280 ③: «보내기» was pressed: from here the selection is that send's, whichever chat is on screen.
  pressAttachment(accountUid: string, chatId: string, id: string): Promise<void>
  replaceAttachmentImage(accountUid: string, chatId: string, id: string, itemId: string, bytes: Uint8Array): Promise<AttachmentDraft>
  restoreAttachmentImage(accountUid: string, chatId: string, id: string, itemId: string): Promise<AttachmentDraft>
  editAttachmentVideo(accountUid: string, chatId: string, id: string, itemId: string, edit: { start: number; end: number; preset: import('./photo-quality').VideoSendPreset; overlay?: Uint8Array; crop?: import('./video-crop').VideoCrop }): Promise<AttachmentDraft>
  cacheUsage(): Promise<number>
  // How many opened files the person had changed: put in the downloads folder's «Morse» first (#587).
  clearCache(): Promise<number>
  // D16: the folder saves go to without asking (custom: chosen, else the Downloads folder).
  downloadFolder(): Promise<{ path: string; custom: boolean }>
  chooseDownloadFolder(): Promise<{ path: string; custom: boolean }>
  resetDownloadFolder(): Promise<{ path: string; custom: boolean }>
  // #161 stage 2: bytes kept of each type (and «profile», people's pictures); one type cleared alone.
  cacheUsageTypes(): Promise<Partial<Record<import('./cache-types').MediaCacheType | 'profile', number>>>
  clearCacheType(type: import('./cache-types').MediaCacheType | 'profile'): Promise<number>
  sendAttachment(accountUid: string, chatId: string, id: string, caption: string, itemIds: string[], reply?: ReplyBinding | null, video?: import('./uploads').VideoFacts | null, silent?: boolean, later?: import('./deferred-send').DeferredWhen, more?: boolean): Promise<void>
  messageActions(accountUid: string, chatId: string): Promise<MessageActionsSnapshot>
  mutateMessage(accountUid: string, chatId: string, request: MessageActionRequest): Promise<void>
  checkMessageAction(accountUid: string, chatId: string, operationId: string): Promise<void>
  dismissMessageAction(accountUid: string, chatId: string, operationId: string): Promise<void>
  draft(accountUid: string, chatId: string): Promise<string>
  saveFieldDraft(accountUid: string, field: import('./field-drafts').FieldDraftKind, room: string, draft: import('./field-drafts').FieldDraft | null): Promise<void>
  fieldDraft(accountUid: string, field: import('./field-drafts').FieldDraftKind, room: string): Promise<import('./field-drafts').FieldDraft | null>
  editDraft(accountUid: string, chatId: string): Promise<{ messageId: string; text: string; message: ChatMessage | null } | null>
  saveDraft(accountUid: string, chatId: string, text: string): Promise<void>
  // #166 G16: every draft of the account, here and on its other devices; left = those that go once connected.
  clearAllDrafts(accountUid: string): Promise<{ cleared: number; left: number }>
  wordTargets(accountUid: string): Promise<ForwardTarget[]>
  putWords(accountUid: string, chatId: string, text: string): Promise<void>
  giveBackComposerWords(accountUid: string, chatId: string, text: string): Promise<boolean>
  pushDraft(accountUid: string, chatId: string): Promise<void>
  takeCloudDraft(accountUid: string, chatId: string, text: string): Promise<boolean>
  replyDraft(accountUid: string, chatId: string): Promise<ReplyDraftSnapshot>
  selectReply(accountUid: string, chatId: string, messageId: string, version: string): Promise<void>
  cancelReply(accountUid: string, chatId: string, selectionId: string): Promise<void>
  // #119: `target` — the room's language (shared/translate-target.ts); none, the app's.
  translationGate(accountUid: string, chatId: string, messageId: string, target?: string): Promise<boolean>
  translateMessage(accountUid: string, chatId: string, messageId: string, target?: string): Promise<import('./translation').TranslationResult>
  // B343: «전체번역» on the server's route, the messages on screen together; empty on any other route.
  translateMessages(accountUid: string, chatId: string, messageIds: string[], target?: string): Promise<Record<string, import('./translation').TranslationResult>>
  // #119: the languages this route translates into (shared/translate-target.ts translateLanguages).
  translationLanguages(accountUid: string): Promise<import('./translate-target').TranslateLanguage[]>
  pinMessage(accountUid: string, request: import('./pinned-messages').PinMessageRequest): Promise<'done'>
  jumpPinned(accountUid: string, chatId: string, messageId: string): Promise<HistorySnapshot>
  openTranslationSettings(): Promise<void>
  // B487b: the system's page for a refused microphone or camera.
  openDeviceSettings(device: 'microphone' | 'camera'): Promise<void>
  peerBarHidden(accountUid: string, peerUid: string): Promise<boolean>
  hidePeerBar(accountUid: string, peerUid: string): Promise<void>
  operatorMail(accountUid: string, sanction: import('./sanctions').Sanction, until?: number | null): Promise<void>
  openMessageLink(url: string): Promise<void>
  openSupportChat(accountUid: string): Promise<string>
  openPostLikers(accountUid: string, request: import('./post-likers').PostLikersRequest): Promise<'done'>
  // #865: full — how many favourites are kept, where the oldest left for this one; null where none did. So with the three below.
  addSticker(accountUid: string, bytes: Uint8Array): Promise<{ id: string; full: number | null }>
  stickerCutout(accountUid: string, bytes: Uint8Array): Promise<Uint8Array>
  // The square of a GIF or MP4 sticker, cut by the Mac media helper; where there is none, as it was picked. It says no place (#622).
  stickerCropAnimated(accountUid: string, bytes: Uint8Array, kind: 'gif' | 'mp4', square: { x: number; y: number; size: number }, part?: { start: number; seconds: number }): Promise<Uint8Array>
  transcribeVoice(accountUid: string, bytes: Uint8Array, chatId: string, messageId: string, language?: string): Promise<import('./transcript').TranscriptResult>
  removeSticker(accountUid: string, id: string): Promise<'done'>
  // B210: a recent sticker out of the server's list (saveRecentSticker unsave), and a sticker message into the favourites.
  faveSticker(accountUid: string, id: string): Promise<number | null>
  removeRecentSticker(accountUid: string, id: string): Promise<'done'>
  faveStickerMessage(accountUid: string, chatId: string, messageId: string, version: string): Promise<number | null>
  sendSticker(accountUid: string, chatId: string, id: string, stickerId: string, reply: import('./reply-draft').ReplyBinding | null, silent?: boolean): Promise<void>
  // Telegram StickerPackScreen (iOS MorseStickerPackSheet): the set a tapped sticker belongs to, install/remove,
  // and sending one of its stickers into the chat the sheet was opened from.
  openStickerPack(accountUid: string, chatId: string, messageId: string, version: string): Promise<void>
  // B208: whether a sticker message is a favourite on this device, and its library id (its bytes' SHA-256).
  stickerMessageFavourite(accountUid: string, chatId: string, messageId: string, version: string): Promise<{ id: string; favourite: boolean }>
  closeStickerPack(accountUid: string): Promise<void>
  installStickerPack(accountUid: string, setId: string): Promise<void>
  uninstallStickerPack(accountUid: string, setId: string): Promise<void>
  openStickerPackById(accountUid: string, setId: string): Promise<void>
  copyStickerPackLink(accountUid: string, setId: string, kind: 'text' | 'link'): Promise<void>
  removeFromStickerPack(accountUid: string, setId: string, itemId: string): Promise<void>
  deleteStickerPack(accountUid: string, setId: string): Promise<void>
  savePackSticker(accountUid: string, setId: string, itemId: string): Promise<number | null>
  ownedStickerPacks(accountUid: string): Promise<import('./sticker-packs').StickerPack[]>
  createStickerPack(accountUid: string, title: string): Promise<import('./sticker-packs').StickerPack>
  addStickerToPack(accountUid: string, setId: string, bytes: Uint8Array, still?: Uint8Array): Promise<import('./sticker-packs').StickerPack>
  addStickerStill(accountUid: string, setId: string, itemId: string, still: Uint8Array): Promise<void>
  sendPackSticker(accountUid: string, chatId: string, id: string, setId: string, itemId: string, reply: import('./reply-draft').ReplyBinding | null, silent?: boolean): Promise<void>
  closePostLikers(accountUid: string, requestId: string): Promise<void>
  reportTyping(uid: string, chatId: string, typing: boolean): Promise<void>
  sendText(accountUid: string, chatId: string, text: string, operationId: string, reply?: ReplyBinding | null, silent?: boolean, event?: import('./event-date').EventFields, note?: { title: string; body: string }): Promise<void>
  sendDeferred(accountUid: string, request: import('./deferred-send').DeferredSendRequest): Promise<'done'>
  scheduleForwardDraft(accountUid: string, request: import('./deferred-send').ForwardScheduleRequest): Promise<import('./deferred-send').ForwardScheduleResult>
  forwardScheduleAvailable(accountUid: string): Promise<boolean>
  scheduleForwardSheet(accountUid: string, request: import('./forward-sheet').ForwardSheetScheduleRequest): Promise<import('./deferred-send').ForwardScheduleResult>
  sharePresencePeers(accountUid: string, chatIds: string[]): Promise<void>
  scheduleEventReminder(accountUid: string, request: import('./chat-event').EventReminderRequest): Promise<'done'>
  cancelDeferred(accountUid: string, chatId: string, kind: import('./deferred-send').DeferredKind, messageId: string): Promise<'done'>
  retryDeferred(accountUid: string, chatId: string, kind: import('./deferred-send').DeferredKind, messageId: string): Promise<'done'>
  retryMessage(accountUid: string, chatId: string, messageId: string): Promise<void>
  outgoing(accountUid: string, chatId: string): Promise<OutgoingSnapshot>
  discardOutgoing(accountUid: string, chatId: string, messageId: string): Promise<void>
  completeClose(requestId: string, success: boolean): Promise<void>
  appBadgeDrawn(key: string, dataURL: string): Promise<void>
  appBadgeFailed(key: string, name: string): Promise<void>
  onEvent(listener: (event: DesktopEvent) => void): () => void
}

export function comparePosition(a: MessagePosition, b: MessagePosition): number {
  return a.seconds - b.seconds || a.nanoseconds - b.nanoseconds || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}
// A room's newest line against one of its messages. `top` is the room's time (lastMessageAt) and carries the chat's id, which
// the list sorts its rows by; the message it is of is topMessageId (lastMessageId), not known for an old room document. The
// same message is the same whatever the times; otherwise the time decides, and the id only between two known messages of one
// instant. Below zero: the room's line is older, or there is none.
export function compareTop(room: Pick<DialogSummary, 'top' | 'topMessageId'>, message: MessagePosition): number {
  if (!room.top) return -1
  if (room.topMessageId === message.id) return 0
  return comparePosition({ ...room.top, id: room.topMessageId ?? message.id }, message)
}
// A history boundary (chats/{id}.historyRevokedAt, a «delete for me» moment, a subscription time) names no message:
// a message at or before its instant is gone, as the server deletes `createdAt <= boundary` (morse-message-identity.js
// isHistoryRevoked; A4 contract §3-3). Only the time is compared — by id, a message at exactly the boundary sorted
// after it and stayed on this device alone, and the A4 boundary is exactly the last message's own time.
export function withinCutoff(position: MessagePosition, cutoff: MessagePosition | null | undefined): boolean {
  if (!cutoff) return false
  return (position.seconds - cutoff.seconds || position.nanoseconds - cutoff.nanoseconds) <= 0
}
export function positionAt(milliseconds: number, id: string): MessagePosition {
  const seconds = Math.floor(milliseconds / 1000)
  return { seconds, nanoseconds: Math.round((milliseconds - seconds * 1000) * 1_000_000), id }
}
export function positionMilliseconds(position: MessagePosition): number {
  return position.seconds * 1000 + position.nanoseconds / 1_000_000
}
// Self-review 4 D2: the server's millisecond of a position — Timestamp.toMillis() floors the nanoseconds — taken from the
// parts (the fractional sum rounds 999.999999 ms up into the next millisecond). Read positions are compared in it.
export function wholeMilliseconds(position: MessagePosition): number {
  return position.seconds * 1000 + Math.floor(position.nanoseconds / 1_000_000)
}
// A document version is its update time, «seconds:nanoseconds» (firestore-values.ts documentVersion); '' is none.
export function versionNewer(a: string, b: string): boolean {
  const [aSeconds = 0, aNanos = 0] = a.split(':').map(Number), [bSeconds = 0, bNanos = 0] = b.split(':').map(Number)
  return aSeconds > bSeconds || (aSeconds === bSeconds && aNanos > bNanos)
}
// B263: where a forward's original is — a chat's message or an inquiry room's (channelInquiries/{roomId}/messages).
export interface ForwardWireSource { kind: 'chat' | 'inquiry' | 'channel'; roomId: string; messageId: string }
// B263 §2-2: who a forward came from, as the server wrote it (messageFwdHeader's from_id / from_name / channel_post / date).
// fromUid only when the original sender lets forwards link to them; hidden: their name only (or none — a deleted account).
export interface ForwardInfo { fromUid?: string; fromName: string; fromChannelId?: string; channelPostId?: string; date: number | null; hidden: boolean }

export interface ProblemReportPreview { token: string; name: string; text: string; count: number; leftOut: number; hasMorseId: boolean; sentToday: number; perDay: number }
