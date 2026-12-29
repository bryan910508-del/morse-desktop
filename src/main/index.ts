// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { autoDeleteMonthOptions, blockTarget, inviteToken, messagePrivacyChoices, privacyKey, privacyRule, sessionTtlDays, signInSessionId, type MessagePrivacy } from '../shared/account-tools'
import { groupInviteRequest, groupInviteToken } from '../shared/group-invite'
import { groupInviteSendRequest } from '../shared/group-add-privacy'
import { downloadAsk, uniqueDownloadName } from '../shared/download-path'
import { DownloadFolder } from './platform/download-folder'
import { quickReactionInput } from '../shared/reaction-settings'
import { isMediaCacheType } from '../shared/cache-types'
import { roundVideoFacts, roundVideoSendRequest, roundVideoSide } from '../shared/round-video'
import type { CaptureMedia } from './platform/voice-captures'
import { deviceAccess } from './platform/device-access'
import { fileWords, foreignError } from './platform/foreign-error'
import { GrantedReadFailure, MediaGone } from './network/granted-storage-read'
import { IdleWatch, markingAsRead, offlineIdleTimeout, systemIdle } from './platform/reading-idle'
import { deviceSettingsAddress } from '../shared/device-access'
import { channelFeedView } from '../shared/photo-sizes'
import { channelPostBlur } from './media/channel-post-blur'
import { recordRendererVoiceStep, recordVoiceStep, voiceErrorCode } from './platform/voice-diagnostics'
import { recordBadgeStep } from './platform/badge-diagnostics'
import { takeHeldLink } from './platform/scheme-link-hold'
import { chatFolderInput, chatFolderOrder, folderWithout } from '../shared/chat-folders'
import { autoDeleteSecondsValue, canChangeAutoDelete } from '../shared/chat-auto-delete'
import { recordContactStep } from './platform/contact-diagnostics'
import { inquiryAttachmentRequest, inquiryAutoDeleteRequest, inquiryContactRequest, inquiryForwardRequest, inquiryIdentifier, inquiryReplyTo, inquiryScheduleRequest, inquiryVoiceRequest, inquiryVoiceTarget, inquiryEditRequest, inquiryListRequest, inquiryPhotoRequest, inquiryPinRequest, inquiryReactionRequest, inquirySendRequest, inquiryStickerRequest, inquiryTargetRequest, inquiryThreadRequest, inquiryReadView, inquiryMuteIds, countedDialogs } from '../shared/channel-inquiries'
import { goneCheckLimit } from './accounts/inquiry-rows'
import { voiceDraftStorageNavigation, voiceDraftStorageRemoval } from '../shared/voice-draft-storage'
import { ownStoriesPageRequest } from '../shared/own-stories'
import { voiceDraftWrite, voiceDraftReference, type VoiceDraftRecord, type VoiceDraftSource } from '../shared/voice-draft'
import { voiceQueueOpen } from '../shared/voice-queue-preview'
import { VoiceQueuePreviews } from './platform/voice-queue-previews'
import { voiceSendRequest } from '../shared/voice-send'
import { speakerSample, transcribeWithCandidates, transcriptCandidates, transcriptLanguageNames, transcriptLocale } from '../shared/voice-transcript-locale'
import { VoiceCaptures } from './platform/voice-captures'
import { voiceCaptureTarget, voiceKeepRequest } from '../shared/voice-capture'
import { storyVideoSource, storyVideoPosterRequest } from '../shared/story-composer-video'
import { StoryVideoInputs } from './platform/story-video-inputs'
import { ChannelPostVideoInputs } from './platform/channel-post-video-inputs'
import { QuitPanel } from './platform/quit-panel'
import { storyReplySendRequest } from '../shared/story-reply-send'
import { storyReplyTextWrite } from '../shared/story-reply-text'
import { storyReplyDraftPrepare, storyReplyDraftAction } from '../shared/story-reply-draft'
import { storyPublicationPrepare, storyPublicationAction } from '../shared/story-publication'
import { storyVideoObservationRequest } from '../shared/story-video-observation'
import { storyVideoPublishRequest } from '../shared/story-video-publication-commit'
import { storyVideoUploadRequest, storyVideoPublicationPrepare } from '../shared/story-video-publication'
import { StorySavedAudio } from './platform/story-saved-audio'
import { storyComposerAudioWrite } from '../shared/story-composer-audio-storage'
import { storyAudioSource, storyAudioConfirm } from '../shared/story-composer-audio'
import { StoryAudioInputs } from './platform/story-audio-inputs'
import { StorySavedVideos } from './platform/story-saved-videos'
import { storyComposerVideoWrite } from '../shared/story-composer-video-storage'
import { storyComposerPhotoTarget, storyComposerPhotoWrite, storyComposerPhotoPair } from '../shared/story-composer-photo'
import { storyComposerDraftTarget, storyComposerDraftWrite } from '../shared/story-composer-drafts'
import { storyCaptionLinkRequest } from '../shared/story-caption-link'
import { storyViewRecordsRequest } from '../shared/story-view-records'
import { storyHiddenChangePrepare, storyHiddenChangeAction } from '../shared/story-hidden-change'
import { storyHiddenAudienceRequest } from '../shared/story-hidden-audience'
import { storyPrivacyMovePrepare, storyPrivacyMoveAction } from '../shared/story-privacy-move'
import { storyRemovalPrepare, storyRemovalAction } from '../shared/story-removal'
import { storyCaptionSavePrepare, storyCaptionSaveAction } from '../shared/story-caption-save'
import { storyCaptionDraftStart, storyCaptionDraftTarget, storyCaptionDraftWrite } from '../shared/story-caption-drafts'
import { ownStoryAudioRequest } from '../shared/own-story-audio'
import { ownStoryVideoRequest } from '../shared/own-story-video'
import { ownStoryPhotoRequest } from '../shared/own-story-photo'
import { ownStoriesRequest, ownStorySelection } from '../shared/own-stories'
import { notePageSearch } from '../shared/space-note-search'
import { noteChange } from '../shared/note-changes'
import { noteEditRebaseRequest } from '../shared/space-note-edit-rebase'
import { noteEditComparisonRequest } from '../shared/space-note-edit-comparison'
import { noteEditDraftCarry, noteEditDraftStart, noteEditDraftTarget, noteEditDraftWrite } from '../shared/space-note-edit-drafts'
import { notePinRequest } from '../shared/space-note-pin'
import { noteCreationPrepare, noteCreationAction } from '../shared/space-note-creation'
import { noteDraftTarget, noteDraftWrite } from '../shared/space-note-drafts'
import { spaceNoteSelection } from '../shared/space-notes'
import { publicChannelPhotosRequest, publicChannelPreviewRequest } from '../shared/channel-public-preview'
import { channelDiscoveryRequest } from '../shared/channel-discovery'
import { channelCreationPrepare, channelCreationAction } from '../shared/channel-creation'
import { channelPostPinResolution } from '../shared/channel-post-pin-resolution'
import { channelPostExtraPin } from '../shared/channel-post-extra-pin'
import { channelPostPinEdit } from '../shared/channel-post-pin-edit'
import { channelPostTextEdit } from '../shared/channel-post-text-edit'
import { postVisibilityRequest } from '../shared/channel-post-visibility'
import { postRemovalTarget } from '../shared/channel-post-removal'
import { postCreationPrepare, postCreationAction } from '../shared/channel-post-creation'
import { maxPostPhotos, postMediaPart } from '../shared/channel-post-photo'
import { backgroundImageInfo, maxBackgroundInputBytes } from '../shared/background-photo-bytes'
import { leaveOutVideoMetadata, recordedToSend, stickerToSend } from './media/capture-metadata'
import { channelInviteCode, channelPostForwardRequest, channelShareRequest, publicChannelLinkRequest } from '../shared/channel-share'
import { commentCreationPrepare, commentCreationAction } from '../shared/channel-comment-creation'
import { postDraftTarget, postDraftWrite } from '../shared/channel-post-drafts'
import { fieldDraft, fieldDraftKind } from '../shared/field-drafts'
import { commentDraftParent, commentDraftTarget, commentDraftWrite } from '../shared/channel-comment-drafts'
import { channelCommentRemoval } from '../shared/channel-comment-removal'
import { channelCommentsRequest } from '../shared/channel-comments'
import { channelPostLikeRequest } from '../shared/channel-post-like'
import { discussionJoinRequest, discussionJoinAction } from '../shared/channel-discussion-join'
import { channelDiscussionNavigation } from '../shared/channel-discussion-navigation'
import { channelAdminAppointment } from '../shared/channel-admin-appointment'
import { channelJoinDecisionRequest, channelJoinDecisionAction } from '../shared/channel-join-decisions'
import { channelAccessRequest, channelAccessAction } from '../shared/channel-access-edit'
import { channelTagsEdit } from '../shared/channel-tags'
import { channelPhotoBytes } from '../shared/channel-photo-bytes'
import { channelPhotoBinding, channelPhotoUploadRequest, channelPhotoUploadAction } from '../shared/channel-photo-upload'
import { channelAdminRemoval } from '../shared/channel-admin-removal'
import { channelAdminPermissionsEdit } from '../shared/channel-admin-permissions'
import { channelAdminsSelection } from '../shared/channel-admins'
import { channelSubscribersSelection } from '../shared/channel-subscribers'
import { channelJoinRequestsSelection } from '../shared/channel-join-requests'
import { channelMembershipRequest } from '../shared/channel-membership-info'
import { channelIntroductionEdit } from '../shared/channel-introduction'
import { channelNameEdit } from '../shared/channel-name'
import { channelPhotoClear } from '../shared/channel-photo-clear'
import { channelCoverRequest, visibleChannelPhotos } from '../shared/channels'
import { personalChannelCardRequest, personalChannelLink } from '../shared/personal-channel'
import { shownPostCards } from '../shared/post-card'
import { channelPostMediaRequest } from '../shared/channel-post-media'
import { backgroundPhotoId, backgroundPhotoScope, chatBackgroundEdit, type BackgroundPhotoScope } from '../shared/chat-background'
import { backgroundStorageRemoval } from '../shared/background-storage'
import { groupCreateRequest } from '../shared/group-create'
import { groupMembersRequest } from '../shared/group-members'
import { groupLeaveRequest } from '../shared/group-leave'
import { groupRemovalRequest } from '../shared/group-removal'
import { groupNameEdit } from '../shared/group-name'
import { groupPhotoBinding, groupPhotoUploadRequest, groupPhotoUploadAction } from '../shared/group-photo-upload'
import { groupPhotoRequest, groupPhotoClear } from '../shared/group-photo'
import { visibleDialogPhotos } from '../shared/dialog-avatars'
import { channelPostsRequest } from '../shared/channel-posts'
import { groupAnnouncementEdit } from '../shared/group-announcement'
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, Menu, nativeImage, nativeTheme, net, Notification, powerMonitor, protocol, screen, session, ShareMenu, shell, systemPreferences, utilityProcess } from 'electron'
import { memberRightsEdit } from '../shared/group-member-rights'
import { newMemberHistoryEdit } from '../shared/group-history'
import { discussionBansRequest, discussionRestore } from '../shared/discussion-bans'
import { inquiryBanEdit } from '../shared/inquiry-bans'
import { forgetChatsRequest } from '../shared/recently-deleted'
import { mkdir, readFile, rm, stat as fileStat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { release } from 'node:os'
import { execFile } from 'node:child_process'
import { onDeviceFeatures, translationRoute, translationTarget } from '../shared/translation'
import { normalizeTranslateTarget, translateLanguages, translateTargets } from '../shared/translate-target'
import { operatorMailURL } from '../shared/sanctions'
import { randomUUID } from 'node:crypto'
import type { IpcMainInvokeEvent, MenuItemConstructorOptions } from 'electron'
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path'
import { SettingsStore } from './platform/settings'
import { resetPatternDeviceBackground } from './platform/pattern-background'
import type { OpenedFileSystem } from './media/opened-files'
import { LocalPreviews, localPreviewRoute } from './platform/local-previews'
import { noteWindowInput, recordLostTap, recordTapStep } from './platform/tap-diagnostics'
import { noteGestureInput, noteScrollPhase, recordSwipe } from './platform/swipe-diagnostics'
import { scrollPhasesHeard, startScrollPhases } from './platform/scroll-phases'
import { TouchPrompt } from './platform/touch-prompt'
import { touchWindow } from './platform/touch-window'
import { AccountRegistry } from './accounts/registry'
import { ForgottenAccounts, fileStore } from './accounts/forgotten-accounts'
import { AuthenticationDomain } from './auth/domain'
import { CredentialVault } from './auth/credential-vault'
import { BackupCodeRotations, type ProviderKind, type ProviderProof } from './auth/backup-code-rotation'
import { authorizeWithApple } from './auth/apple-authorization'
import { authorizeWithGoogle } from './auth/google-authorization'
import { googleConfigured } from './auth/google-answer'
import { AuthenticationFailure } from './auth/contracts'
import { generateBackupCode } from './auth/backup-code'
import { productionAuthentication } from './auth/production'
import type { DialogSummary, DesktopEvent, DesktopSnapshot, Preferences, ShownBackupCode } from '../shared/model'
import { draftText, historyPosition, identifier, noWarningExtensionsMax, object, preferencePatch } from '../shared/validation'
import { launcherWouldWarn, rememberedKind } from './media/file-types'
import { actionRequest } from '../shared/message-actions'
import { forwardComment, forwardDrop, forwardRequest, forwardSource, maxForwardTargets } from '../shared/forward'
import { forwardBatchRequest } from '../shared/forward-batch'
import { participantAddRequest, chatContactRequest } from '../shared/participants'
import { dialogPinOrderRequest, dialogPinRequest } from '../shared/dialog-pins'
import { manualUnreadRequest } from '../shared/manual-unread'
import { maxVideoFrameBytes, mediaRequest } from '../shared/media'
import { maxAlbumPhotos, maxPhotoSelection, videoFacts } from '../shared/uploads'
import { NativeNotifications } from './platform/notifications'
import { searchQuery, sharedMediaFilter, sharedMediaQuery } from '../shared/search'
import { maxForumCategoryName } from '../shared/forum'
import { postLikersRequest } from '../shared/post-likers'
import { reportRequest } from '../shared/reports'
import { maxStickerBytes, stickerSidePx, stickerVideoPart } from '../shared/stickers'
import { bioEdit } from '../shared/profile'
import { profileNameEdit } from '../shared/profile-name'
import { renameProblem, signupNameMessage } from '../shared/signup-name'
import { withTargetAccount } from '../shared/notification-account'
import { profilePhotoClear } from '../shared/profile-photo-clear'
import { profilePhotoBytes, profilePhotoHistoryAction, profilePhotoUploadAction } from '../shared/profile-photo-upload'
import { publicMorseId } from '../shared/contacts'
import { peopleSurfaces, type PeopleSurface } from './accounts/contacts'
import { contactDetailsEdit } from '../shared/contact-details'
import { contactPhotoBinding, contactPhotoEdit, contactPhotoRemoval } from '../shared/contact-photo'
import { replyBinding } from '../shared/reply-draft'
import { fullscreenAllowed } from './platform/fullscreen-permission'
import { crashStepsWritten, markCleanExit, startCrashRecording, takeCrashNotice } from './platform/crash-diagnostics'
import { buildProblemReport, deviceModel, noteSent, readProblems, readSentTimes, recordProblem, reportsPerDay, sentToday, writeOutgoingReport, type BuiltReport } from './platform/problem-report'
import { applicationMenuShown, composingKey, ConfirmQuit, quitKey, quitPanelMs, shortcutAccelerator, shortcutFor, shortcuts, viewerZoomKey, windowShortcutFor, type QuitStep, type ShortcutCommand, type WindowCommand } from '../shared/shortcuts'
import { NativeContextMenus, type ContextMenuItem } from './platform/context-menus'
import { SavedFiles } from './media/saved-files'
import { savePicture } from './media/saved-picture'
import type { SaveTarget } from './media/media-session'
import { WindowState } from './platform/window-state'
import { activeForTrayClick, DesktopShell } from './platform/desktop-shell'
import { NotificationState } from './platform/notification-state'
import { autostartSkipped, launchedAtLogin, startHidden, toggleAutostart, type LaunchState } from './platform/autostart'
import { toggledNotifications, type NotificationsMenu } from '../shared/notification-alerts'
import { AppUpdates } from './platform/app-updates'
import { forgetInstallAsked, givesWayToInstall, helperAtWork, installAsked, installFailed, leaveReopener, noteInstallAsked } from './platform/install-hold'
import { AppVersionGate } from './platform/app-version-gate'
import { BackgroundPhotos, type BackgroundPhotoOwner } from './platform/background-photos'
import { DataPublisher } from './data/publisher'
import { AppLock, changeBoth, createBoth, unlockBoth } from './platform/app-lock'
import { LocalDataKey } from './platform/local-data-key'
import { setLocalDataKey } from './storage/delivery-client'
import { recordAvatarStep } from './platform/avatar-diagnostics'
import { watchForStalls } from './platform/heartbeat'
import { ChatTranslator } from './platform/translation'
import { MediaHelper } from './platform/media-helper'
import { ViewerSurface } from './platform/viewer-surface'
import { keepDrawing } from './platform/keep-drawing'
import { schemeLinkTarget } from '../shared/text-links'
import { localKeyUnreadableDetail } from '../shared/secure-store-hint'
import { setVideoCompressor } from './media/attachment-staging'
import { maxVideoSourceSeconds, videoSendPreset } from '../shared/photo-quality'
import { videoCrop } from '../shared/video-crop'
import { maxChannelStoryCaption } from '../shared/channel-stories'
import { clearProfilePhotoCache } from './accounts/profile-photo'
import { userpicRoute } from './accounts/userpic-cache'
import { SavedAccountPhotos } from './accounts/saved-account-photos'
import { pinMessageRequest } from '../shared/pinned-messages'
import { attachmentLater, deferredKind, deferredSendRequest, forwardScheduleRequest } from '../shared/deferred-send'
import { forwardSheetScheduleRequest } from '../shared/forward-sheet'
import { eventReminderRequest } from '../shared/chat-event'
import { sentEvent } from '../shared/event-date'
import { sentNote } from '../shared/note-message'
import { sentPoll } from '../shared/poll-draft'
import { normalizeBackupCode, type AccountAuthState } from '../shared/auth'
import { accountBadgeState } from '../shared/app-badge'
import { macWindowOptions, windowBackgroundColor, windowGlass } from './window-look'
import { autoLockValue, passcodeInput, type AppLockSnapshot } from '../shared/app-lock'
import { language, locale, tr } from '../shared/i18n'
import { validMuteFor } from '../shared/mute-for'
import { reachability, systemNetwork, watchSystemOnline } from './network/reachability'
import { systemProxy } from './network/system-proxy'
import { lineSoon } from './network/storage-line'
import { lineAhead } from './network/firestore-rpc'
import { recordConnectionStep, recordRefusal } from './platform/connection-diagnostics'
import { forWindow } from './platform/window-errors'
import { ownText } from '../shared/own-words'
import { answerAfterPublish, answerWhenListed } from './platform/chat-opening'
import { channelOperationId, channelOperationRequest } from '../shared/channel-operations'
import { serverClock } from './network/server-clock'
import { reactionSettingsPatch } from '../shared/reaction-settings'
import { accountMayRead } from '../shared/reaction-seen'
import { leftPlaceOf } from '../shared/left-place'
import { shownTheme } from '../shared/shown-theme'
import { notifyKind } from '../shared/notify-kinds'
// backlog #228 v3: the app's language root, the voice candidates' second.
const appLanguage = (): string => language()
// F-ST-004 B: the «문제 보고» files the box has shown, by token (problem-report-preview → send-problem-report).
const problemPreviews = new Map<string, { uid: string; report: BuiltReport; count: number }>()

protocol.registerSchemesAsPrivileged([{ scheme: 'morse', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true
} }])

// F2: tdesktop File::Launch and File::ShowInFolder, and its ConfirmDontWarnBox before a file it would warn about
// (data_document_resolver.cpp:78-150; lng_launch_exe_warning, lng_launch_svg_warning, lng_launch_other_warning).
const savedFiles = new SavedFiles()
const openedFileSystem: OpenedFileSystem = {
  keepIn: () => join(app.getPath('downloads'), 'Morse'),
  open: path => shell.openPath(path),
  show: path => shell.showItemInFolder(path),
  confirm: async (warning, extension) => {
    if (!mainWindow || mainWindow.isDestroyed() || screenLocked) return false
    // #174 D24: a trusted kind, or a file that may reveal the address with that warning off, opens without asking.
    if (!launcherWouldWarn(warning, extension, settings.preferences)) return true
    const message = warning === 'program' ? tr('이 파일의 확장자는 .{0} 입니다.\n컴퓨터에 해를 끼칠 수 있습니다.\n실행할까요?', [extension])
      : warning === 'address' ? tr('이 파일을 열면 파일을 만든 사람에게 내 IP 주소가 드러날 수 있습니다. 계속할까요?')
        : tr('이 파일의 확장자는 .{0} 입니다.\n열까요?', [extension])
    // Security pass 12-04 (SB-1): only the kind the box names is kept; a name whose extension is not one kind offers no box.
    const kind = rememberedKind(extension), remember = warning === 'address' || kind !== null
    const result = await dialog.showMessageBox(mainWindow, { type: 'warning', message, noLink: true, defaultId: 1, cancelId: 1,
      buttons: [warning === 'program' ? tr('실행') : tr('열기'), tr('취소')],
      // tdesktop ConfirmDontWarnBox (:108-143): «Don't ask me again» / «Remember for this file type», kept only when it opens.
      ...(remember ? { checkboxLabel: warning === 'address' ? tr('다시 묻지 않기') : tr('이 파일 종류는 다시 묻지 않기'), checkboxChecked: false } : {}) })
    if (result.response === 0 && result.checkboxChecked) void changePreferences(warning === 'address' ? { ipRevealWarning: false }
      : kind ? { noWarningExtensions: [...new Set([...(settings.preferences.noWarningExtensions ?? []), kind])].slice(0, noWarningExtensionsMax) } : {})
      .then(() => publish()).catch(() => {})
    return result.response === 0
  },
}

// Decide-73 Q7: the inquiry rows each signed-in account has muted in the window (kept on this device, inquiry-row-state.ts), as the window last told them:
// kept here by the account, so one that connects anew has them at once.
const mutedInquiryRows = new Map<string, ReadonlySet<string>>()
const putAwayInquiryRows = new Map<string, ReadonlySet<string>>()
const accounts = new AccountRegistry(uid => {
  // P2 gaps 3 #5: tdesktop notifications_manager.cpp:356-358 — with «모든 계정» off, an account not in use notifies nothing.
  const notifiesNow = (): boolean => settings.preferences.notifyAllAccounts || accounts.active?.profile.uid === uid
  return {
  storyStealth: () => settings.preferences.storyStealth,
  canRead: () => accountMayRead(canReadWindow(), accounts.active?.profile.uid, uid),
  inWindow: () => accounts.active?.profile.uid === uid,
  windowAway: () => !accountMayRead(windowInFront(), accounts.active?.profile.uid, uid),
  notifications: {
    preferences: () => settings.preferences,
    locked: () => screenLocked || shutdown !== 'running',
    // F-RT-004: a chat's notification is dropped only while the app closes or the computer sleeps, and shows without its
    // words while the app's own lock is on (notifications.ts NotificationHost); a locked screen or a person away from the
    // computer no longer loses it.
    dropped: () => shutdown !== 'running' || systemSuspended,
    hidden: () => Boolean(appLock?.locked),
    appActive: () => Boolean(viewerSurface?.focused || (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && mainWindow.isFocused())),
    // rh-3: why a shown notification was taken back, and whether the window was in use then (tap-check.log).
    withdrawn: reason => recordTapStep('notice-withdrawn', `${reason} focused=${mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused() ? 1 : 0}`),
    // backlog #65 (tdesktop addTargetAccountName): with another account signed in here, which account it came to.
    // P2 gaps 3 #5 (1723d39): off, only the account in use notifies (notifiesNow).
    show: (content, click, dismiss, actions) => notifiesNow() ? notifications.show(uid, { ...content, title: withTargetAccount(content.title, accounts.get(uid)?.account ?? null, accounts.all.some(session => session.profile.uid !== uid)) }, click, dismiss, actions) : null,
    alert: () => { if (notifiesNow()) desktopShell.alert() },
    open: (chatId, messageId) => openNotificationChat(uid, chatId, messageId),
    openInquiry: (channelId, inquiryId) => openNotificationInquiry(uid, channelId, inquiryId),
    openChannel: channelId => openNotificationChannel(uid, channelId),
    mutedInquiryRow: id => mutedInquiryRows.get(uid)?.has(id) ?? false,
    report: message => notifications.report(message)
  },
  mediaProgress: (requestId, loaded, total) => emit({ type: 'media-progress', accountUid: uid, requestId, loaded, total }),
  fileState: (chatId, messageId, index, state) => emit({ type: 'file-state', accountUid: uid, chatId, messageId, index, state }),
  files: openedFileSystem,
  forwardProgress: progress => emit({ type: 'forward-progress', accountUid: uid, progress }),
  forwardDraftChanged: chatId => emit({ type: 'forward-draft-changed', accountUid: uid, chatId }),
  queuedLate: chatId => emit({ type: 'queued-late', accountUid: uid, chatId }),
  widerBlockLimited: () => emit({ type: 'wider-block-limited', accountUid: uid }),
  folderChangeRefused: change => emit({ type: 'folder-change-refused', accountUid: uid, change }),
  noteChangeRefused: change => emit({ type: 'note-change-refused', accountUid: uid, change }),
  storyBar: result => { if (!screenLocked) emit({ type: 'story-bar-changed', accountUid: uid, result }) },
  storyViewRecords: result => { if (!screenLocked) emit({ type: 'story-view-records-changed', accountUid: uid, result }) },
  ownProfile: profile => authentication?.profileSeen(uid, profile),
  actions: (chatId, actions) => emit({ type: 'actions-changed', accountUid: uid, chatId, actions }),
  changed: () => { contextMenus.prune(); void publish() },
  storeStartedAnew: () => sayWhenShown(tr('이 기기의 계정 저장소가 망가져 새로 만들었어요. 서버에 있는 대화는 그대로예요. 보내지 못한 메시지와 초안은 남아 있지 않아요.')),
  // #841: a room this account was taken out of, or one deleted, with messages still waiting to go. Its name stays off the lock screen.
  droppedWithChat: (title, count) => sayWhenShown(title && !appLock?.locked ? tr('«{0}» 대화가 없어져, 보내지 못한 메시지 {1}개를 지웠어요.', [title, count])
    : tr('대화가 없어져, 보내지 못한 메시지 {0}개를 지웠어요.', [count])),
  profileAnswered: (saved, message) => emit({ type: 'profile-answered', accountUid: uid, saved, message }),
  history: (chatId, history) => { contextMenus.prune(); emit({ type: 'history-changed', accountUid: uid, chatId, history }) },
  search: (chatId, search) => emit({ type: 'search-changed', accountUid: uid, chatId, search }),
  roomMedia: (chatId, media) => emit({ type: 'room-media-changed', accountUid: uid, chatId, media }),
  outgoing: (chatId, outgoing) => {voiceQueuePreviews.observe(uid,chatId,outgoing);emit({ type: 'outgoing-changed', accountUid: uid, chatId, outgoing })},
  reply: (chatId, reply) => emit({ type: 'reply-draft-changed', accountUid: uid, chatId, reply }),
  cloudDraft: (chatId, text, previous, offer) => emit({ type: 'cloud-draft-changed', accountUid: uid, chatId, text, previous, ...(offer ? { offer } : {}) })
  }
})
let settings: SettingsStore
// D16: the folder saves go to without asking (main's own small file — platform/download-folder.ts), made on first use.
let downloadFolderStore: DownloadFolder | null = null
const downloadFolder = { get: () => downloadFolderOf().get(), set: (path: string) => downloadFolderOf().set(path), reset: () => downloadFolderOf().reset() }
function downloadFolderOf(): DownloadFolder { return downloadFolderStore ??= new DownloadFolder(join(app.getPath('userData'), 'download-folder.json'), () => app.getPath('downloads')) }
let authentication: AuthenticationDomain
let credentialVault: CredentialVault
let backupRotations: BackupCodeRotations | null = null
// The Apple/Google window asked for a recovery code (A3 §9): one at a time.
let identityProofOperation: AbortController | null = null
let mainWindow: BrowserWindow | null = null
let snapshotRevision = 0
let shutdown: 'running' | 'closing' | 'done' = 'running'
let windowState: WindowState
// Set once the start-up sequence has everything a window needs; see showWindow.
let windowsReady = false
let pendingClose: { id: string; finish(success: boolean): void } | null = null
let screenLocked = false
let screenIsLocked = false
let systemSuspended = false
let userInactive = false
let appLock: AppLock | null = null
let localKey: LocalDataKey | null = null
let accountsStarted = false
// Storage::Domain::start: accounts open their local data only once the local key can be read — at once when it is in
// the keychain, after the passcode when a local passcode wraps it.
function startAccounts(): void {
  if (accountsStarted || !localKey?.ready || shutdown !== 'running') return
  accountsStarted = true
  void authentication.start()
}
// Data sealed by a key that cannot be opened any more (a forgotten passcode, an unreadable key record) is moved to the
// Trash, not read, and a new key starts an empty local store.
async function replaceLocalData(): Promise<void> {
  const directory = join(app.getPath('userData'), 'accounts')
  if (existsSync(directory)) await shell.trashItem(directory)
  await localKey!.reset()
}
let touchIdAvailable = false
const touchPrompt = new TouchPrompt(touchWindow, reason => systemPreferences.promptTouchID(reason))
let autoLockTimer: ReturnType<typeof setTimeout> | null = null
let shouldLockAt = 0
// B348: the Windows taskbar overlay goes on the main window; the window draws its picture (draw-app-badge → app-badge-drawn).
// The Windows taskbar button and toasts belong to this id (app.setAppUserModelId), and Focus Assist's allowed list names it.
const windowsAppUserModelId = 'com.morse.messenger.desktop'
// B513: Windows' presentation, full-screen and Focus Assist state for the taskbar flash, read in a utility process that
// starts once the app is ready (prepare below).
const notificationState = process.platform === 'win32'
  ? new NotificationState(() => utilityProcess.fork(join(__dirname, 'notification-state-worker.cjs'), [], { serviceName: 'Morse notification state' }), windowsAppUserModelId, recordBadgeStep)
  : null
const desktopShell = new DesktopShell(showWindow, () => app.quit(), () => {
  const window = mainWindow
  if (!window || window.isDestroyed()) return null
  return { setOverlayIcon: (overlay, description) => window.setOverlayIcon(overlay, description), scaleFactor: () => screen.getDisplayMatching(window.getBounds()).scaleFactor,
    setTitle: title => window.setTitle(title), focused: () => window.isVisible() && !window.isMinimized() && window.isFocused(), flash: on => window.flashFrame(on) }
}, request => emit({ type: 'draw-app-badge', ...request }), process.platform, Date.now, undefined, {
  // B374: a tray click hides a window that is shown and active and shows any other (activeForTrayClick).
  active: () => Boolean(mainWindow && !mainWindow.isDestroyed() && activeForTrayClick(mainWindow.isVisible() && !mainWindow.isMinimized(), mainWindow.isFocused(), windowBlurredAt, Date.now())),
  hide: () => { if (mainWindow && !mainWindow.isDestroyed()) hideToTray(mainWindow) }
}, recordBadgeStep, from => toggleNotificationsFromMenu(from), notificationState)
// When the window last lost the focus: clicking the tray takes it just before the click arrives.
let windowBlurredAt = 0
// B378 ③: this run was started by Windows with «start minimized», so the window waits in the tray (startHidden).
let startedHidden = false
const appUpdates = new AppUpdates(() => { void publish() })
let updateNotInstalled = false
// app_config/desktop: below its minimum this version may not run (platform/app-version-gate.ts); a newer current version
// only has the updater check now.
const versionGate = new AppVersionGate(app.getVersion(), () => { void publish() }, () => appUpdates.check())
function readVersionGate(force: boolean): void {
  void versionGate.refresh(async () => {
    const signal = AbortSignal.timeout(30000)
    // B522: with no account saved here, before any sign-in with the app's own proof — the check page. Once an account is
    // saved, only as an account: at start this runs before the saved accounts have their sessions (startAccounts comes
    // after it), so the app's proof would open the check page — a window in view when it is refused — for a computer
    // whose accounts need none, and their restores would wait on it. tdesktop reads its app config through the account
    // (Main::AppConfig, main/main_app_config.cpp:342); an account that connects reads it again (activated).
    const saved = (await credentialVault?.list().catch(() => [] as string[]) ?? []).length > 0
    if (!saved) return await authentication?.publicConfig('desktop', signal).catch(() => null) ?? null
    return await accounts.active?.appConfig('desktop').catch(() => null) ?? null
  }, force)
}
const notifications = new NativeNotifications(() => { void publish() })
const translator = new ChatTranslator()
// B343: a development run (or the Phase1 test app) may pin the translation route to try the server's on a Mac that
// translates itself; a release ignores it.
const forcedTranslationRoute = !app.isPackaged || app.getName() === 'morse-messenger-desktop-phase1' ? process.env.MORSE_TRANSLATION_ROUTE : undefined
const translationRouteOf = (session: { serverTranslationOn(): boolean } | null | undefined) =>
  translationRoute(onDeviceFeatures(process.platform, release(), { translate: translator.usable, media: false }).translation, session?.serverTranslationOn() ?? false, forcedTranslationRoute)
const mediaHelper = new MediaHelper()
// #466: where the clipboard is at, without reading it — the pasteboard's own count on a Mac; elsewhere (or with no helper)
// how many times a window of this app lost the keyboard, without which nothing is copied in another app.
let windowsLeft = 0
app.on('browser-window-blur', () => { windowsLeft++ })
async function clipboardMark(): Promise<string> {
  const count = await mediaHelper.clipboardCount()
  return count === null ? `left ${windowsLeft}` : `count ${count}`
}
// A link in Morse's own schemes waits here until the window takes it (at start the window may not be listening yet).
let pendingSchemeLink: string | null = null
function receiveSchemeLink(raw: string): void {
  const url = schemeLinkTarget(raw)
  if (!url) return
  pendingSchemeLink = url
  if (app.isReady() && settings) { showForTarget(); emit({ type: 'open-link' }) }
}
// B594 덧: an account that leaves this Desktop for good — signed out, deleted, or its sign-in revoked by the server, the
// closes that purge its stores (auth/controller.ts detach → AccountRegistry.close(uid, true)) — waits here until the
// window takes it and forgets what it kept for it on this device, as tdesktop's Main::SessionSettings go with the session.
// Self-review #6: the list is kept in a file until taken (an app that ended first lost it), and leaves it on a new sign-in.
let forgottenAccounts: ForgottenAccounts | null = null
function forgetAccountWindowValues(uid: string): void {
  forgottenAccounts?.add(uid)
  mutedInquiryRows.delete(uid); putAwayInquiryRows.delete(uid)
  emit({ type: 'accounts-forgotten' })
}
// A picked video is compressed before it is staged, as iOS does before sending. The window reports whether power
// saving's «업로드 자동 압축» applies, because only it sees the battery.
let compressUploads = false
// The renderer reports it again after a reload; a new window starts from the last report.
let contentProtected = false
if (process.platform === 'darwin') setVideoCompressor(async (path, edit) => {
  const preferences = settings.preferences
  const directory = join(app.getPath('userData'), 'video-prepare'), output = join(directory, `${randomUUID()}.mp4`), drawing = join(directory, `${randomUUID()}.png`)
  emit({ type: 'attachment-preparing', active: true })
  try {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const preset = edit?.preset ?? videoSendPreset(preferences.videoSendQuality, compressUploads || preferences.compressMediaUploads)
    if (edit?.overlay) await writeFile(drawing, edit.overlay, { mode: 0o600 })
    const result = await mediaHelper.compressVideo(path, output, preset, maxVideoSourceSeconds, edit ? { start: edit.start, end: edit.end } : undefined, edit?.overlay ? drawing : undefined, edit?.crop)
    return result.status === 'ok' ? { status: 'ok', bytes: await readFile(output) } : { status: result.status }
  } catch { return { status: 'failed' } }
  finally {
    emit({ type: 'attachment-preparing', active: false })
    await rm(output, { force: true }).catch(() => {})
    await rm(drawing, { force: true }).catch(() => {})
  }
})
const storyVideoInputs = new StoryVideoInputs()
// #545 S2: videos picked for a channel post, each the account's that picked it.
const channelPostVideoInputs = new ChannelPostVideoInputs()
function channelPostVideoOwner(account: { profile: { uid: string } }): import('./platform/channel-post-video-inputs').PostVideoOwner {
  return { key: account.profile.uid, validate: () => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')) } }
}
const storySavedVideos = new StorySavedVideos()
const storyAudioInputs = new StoryAudioInputs()
const storySavedAudio = new StorySavedAudio()
const voiceQueuePreviews=new VoiceQueuePreviews(requestId=>emit({type:'queued-voice-revoked',requestId}))
const voiceCaptures=new VoiceCaptures(id=>emit({type:'voice-capture-revoked',id}),error=>recordVoiceStep('grant-ended',error instanceof Error && error.message==='expired'?'expired':voiceErrorCode(error)),
  // #754: a hidden page is not drawn, and a video message is recorded from what is drawn.
  on=>{if(mainWindow)keepDrawing(mainWindow,'record',on)},
  id=>emit({type:'voice-capture-locked',id}))
// #854: said once the screen is back, not to an empty chair.
let voiceKeptUnsaid=false
// Whether the app's own passcode was on at any time in the last lock: then it is that lock which is named, also when the computer's came with it.
let appWasLocked=false
const sayVoiceKept=():void=>{if(screenLocked){voiceKeptUnsaid=true;return}voiceKeptUnsaid=false;sayWhenShown(appWasLocked?tr('앱이 잠겨 녹음을 멈췄어요. 녹음한 음성은 이 대화에 보관했어요.'):tr('컴퓨터가 잠겨 녹음을 멈췄어요. 녹음한 음성은 이 대화에 보관했어요.'))}
const backgroundPhotos = new BackgroundPhotos()
const localPreviews = new LocalPreviews()
const publisher = new DataPublisher()
// Self-review 6 F6 (review 17:4x ④): a menu closing lets the window read again — it is told, as coming back from away is,
// so a read refused under the menu (the chat's bottom read, a channel post) is asked once more (tdesktop: the window active
// again → checkActivation, window_controller.cpp:189-194).
const contextMenus = new NativeContextMenus(() => { accounts.active?.readingActivityChanged(); if (!contextMenus.open) emit({ type: 'reading-resumed' }) })
const developmentURL = !app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined
const entryURL = developmentURL || 'morse://app/index.html'

function trustedURL(value: string): boolean {
  try {
    const url = new URL(value)
    if (developmentURL) return url.origin === new URL(developmentURL).origin
    return url.protocol === 'morse:' && url.hostname === 'app' && url.pathname === '/index.html'
  } catch { return false }
}
function glassNow(): boolean { return windowGlass() }
function windowBackground(): string {
  // P2 gaps-45 T1: following the system, the window's colour is the night theme last chosen («블랙» black).
  return windowBackgroundColor({ glass: glassNow(), theme: shownTheme(settings.preferences.theme, settings.preferences.nightTheme, nativeTheme.shouldUseDarkColors), dark: nativeTheme.shouldUseDarkColors })
}
// The window's colour follows the theme as it changes; no material behind it (#1292).
function applyWindowLook(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (process.platform === 'darwin') mainWindow.setVibrancy(glassNow() ? 'sidebar' : null)
  mainWindow.setBackgroundColor(windowBackground())
}
function applyTheme(): void {
  const theme = settings.preferences.theme
  nativeTheme.themeSource = theme === 'black' ? 'dark' : theme
  applyWindowLook()
}
function guard(event: IpcMainInvokeEvent, duringClose = false): void {
  if (!mainWindow || event.sender !== mainWindow.webContents ||
      event.senderFrame !== mainWindow.webContents.mainFrame || !trustedURL(event.senderFrame.url) ||
      (shutdown !== 'running' && !(duringClose && shutdown === 'closing'))) {
    throw new Error(tr('허용되지 않은 요청입니다.'))
  }
}
// The window in front and shown — what reading needs besides no menu over it. Self-review 4 S3 (Phase1 17:09:48): a native
// popup menu does not blur the window on macOS, so a menu is told apart from the window really being left.
function windowInFront(): boolean {
  return shutdown === 'running' && !screenLocked && Boolean(mainWindow && !mainWindow.isDestroyed() &&
    mainWindow.isVisible() && mainWindow.isFocused() && !mainWindow.isMinimized() && !mainWindow.webContents.isCrashed())
}
// Review 11:1x ①: the person away from the computer (no input for the presence's idle limit) closes it as a menu does —
// tdesktop's markingAsRead needs !isIdle (mainwindow.cpp:605-606; src/main/platform/reading-idle.ts).
function canReadWindow(): boolean {
  return markingAsRead({ inFront: windowInFront(), menuOpen: contextMenus.open, idleMs: powerMonitor.getSystemIdleTime() * 1000 })
}
// B58 (Telegram base_haptic_mac.mm:23-31 IsSwipeBackEnabled): «Swipe between pages» in the Mac's trackpad settings, read
// once; no value means on. Read as a string so a missing value ('') is told apart from off ('0').
let swipeBackSetting: boolean | null = null
function swipeBackEnabled(): boolean {
  if (swipeBackSetting === null) {
    const value = process.platform === 'darwin' ? systemPreferences.getUserDefault('AppleEnableSwipeNavigateWithScrolls', 'string') : ''
    swipeBackSetting = value !== '0' && value !== 'false'
  }
  return swipeBackSetting
}
function emit(event: DesktopEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('morse:event', event)
}
// Something the person has to hear although the window may still be loading (an account opens as the app starts).
function sayWhenShown(message: string): void {
  const say = (): void => emit({ type: 'error', message })
  if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', say)
  else say()
}
async function snapshot(): Promise<DesktopSnapshot> {
  updateDesktopShell()
  const active = accounts.active
  // #811: a list whose inquiry rows are a moment behind is still being read, as far as the window knows.
  const held = active?.firstListHeld ?? false
  const dialogs = held ? [] : active?.dialogs() ?? []
  const selfProfile = active?.selfProfile.snapshot ?? null
  // While the passcode lock is shown the renderer receives no chats, contacts or profile.
  const appLocked = Boolean(appLock?.locked)
  return {
    revision: ++snapshotRevision, appVersion: app.getVersion(),
    platform: process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : 'unsupported',
    preferences: settings.preferences, systemDark: nativeTheme.shouldUseDarkColors, windowGlass: glassNow(), notifications: notifications.status(),
    platformIntegration: desktopShell.status(),
    onDevice: onDeviceFeatures(process.platform, release(), { translate: translator.usable, media: mediaHelper.usable }),
    translationRoute: appLocked ? 'none' : translationRouteOf(active),
    serverClockOffset: serverClock.offset(),
    swipeBack: swipeBackEnabled(),
    accounts: accounts.profiles, activeAccountUid: active?.profile.uid ?? null, selfProfile: appLocked ? null : selfProfile, contacts: appLocked ? null : active?.contactsSnapshot() ?? null,
    channels: screenLocked ? null : active?.channels.snapshot ?? null,
    personalChannels: screenLocked ? null : active?.personalChannels.snapshot ?? null,
    postCards: screenLocked ? null : active?.postCards.snapshot ?? null,
    contactSearch: appLocked ? null : active?.contactDiscovery.snapshot ?? null, pendingDirects: appLocked || !active ? [] : active.pendingDirects().map(item => ({ ...item, displayName: active.dialogAvatars.peerName(item.chatId) || item.displayName, avatar: active.dialogAvatars.snapshot(item.chatId), official: active.dialogAvatars.peerOfficial(item.chatId) ?? undefined })), participants: appLocked ? null : active?.participants ?? null,
    unlistedDirects: appLocked || !active ? [] : active.unlistedDirects(),
    recentlyDeleted: appLocked || !active ? [] : active.recentlyDeleted(),
    channelJoinDecisions: screenLocked ? null : active?.channelJoinDecisions.snapshot ?? null,
    channelAccess: screenLocked ? null : active?.channelAccess.snapshot ?? null,
    channelPhotoUpload: screenLocked ? null : active?.channelPhotoUpload.snapshot ?? null,
    groupPhotoUpload: screenLocked ? null : active?.groupPhotoUpload.snapshot ?? null,
    channelPublicPreview: screenLocked ? null : active?.channelPublicPreview.snapshot ?? null,
    ownStories: screenLocked ? null : active?.ownStories.snapshot ?? null,
    spaceNotes: screenLocked ? null : active?.spaceNotes.snapshot ?? null,
    channelDiscovery: screenLocked ? null : active?.channelDiscovery.snapshot ?? null,
    channelHome: screenLocked ? null : active?.channelHome.snapshot ?? null,
    channelHomeMedia: screenLocked ? null : active?.channelHome.viewer ?? null,
    channelStories: screenLocked ? null : active?.channelStories.snapshot() ?? null,
    appUpdate: appUpdates.snapshot,
    versionGate: versionGate.snapshot(language()),
    peerStoryPhoto: screenLocked ? null : active?.peerStoryPhoto.snapshot ?? null,
    peerStoryVideo: screenLocked ? null : active?.peerStoryVideo.snapshot ?? null,
    peerStoryPhotoAudio: screenLocked ? null : active?.peerStoryPhotoAudio.snapshot ?? null,
    peerStoriesDeleted: screenLocked ? null : active?.peerStories.deleted ?? null,
    storyPublication: screenLocked ? null : active?.storyPublication.snapshot ?? null,
    storyReplyDraft: screenLocked ? null : active?.storyReplyDraft.snapshot ?? null,
    storyHiddenChange: screenLocked ? null : active?.storyHiddenChange.snapshot ?? null,
    storyPrivacyMove: screenLocked ? null : active?.storyPrivacyMove.snapshot ?? null,
    storyRemoval: screenLocked ? null : active?.storyRemoval.snapshot ?? null,
    storyCaptionSave: screenLocked ? null : active?.storyCaptionSave.snapshot ?? null,
    noteCreation: screenLocked ? null : active?.noteCreation.snapshot ?? null,
    channelCreation: screenLocked ? null : active?.channelCreation.snapshot ?? null,
    postCreation: screenLocked ? null : active?.postCreation.snapshot ?? null,
    commentCreation: screenLocked ? null : active?.commentCreation.snapshot ?? null,
    canReadCommentDrafts: !screenLocked && Boolean(active),
    discussionJoin: screenLocked ? null : active?.discussionJoin.snapshot ?? null,
    channelInquiries: screenLocked ? null : active?.channelInquiries.snapshot ?? null,
    inquiryRows: appLocked || held || !active ? [] : active.inquiryRowList(),
    inquirySends: appLocked || !active ? [] : active.inquirySendItems(),
    channelOperations: appLocked || !active ? [] : active.channelOperations.items(),
    chatFolders: appLocked || !active ? null : active.chatFolderList(),
    connection: active?.state ?? 'offline', link: active?.link ?? 'ready', linkRetryAt: appLocked || !active ? null : active.linkRetryAt, dialogs: appLocked ? [] : dialogs, openDialogs: appLocked || !active ? [] : active.openDialogs(),
    dialogStatus: held ? 'loading' : active?.readStatus ?? 'ready', dialogMessage: active?.readMessage ?? '',
    dialogPin: screenLocked ? null : active?.dialogPins.snapshot ?? null,
    manualUnread: screenLocked ? null : active?.manualUnread.snapshot ?? null,
    dialogActionsAvailable: !screenLocked && active?.state === 'ready' && active.readStatus === 'ready' && !held,
    signInAvailable: authentication.available, authentication: authentication.entrySnapshot, appLock: appLockSnapshot(),
    presence: appLocked || !active ? {} : active.presence.snapshot(), groupOnlineCounted: appLocked || !active ? false : active.presence.groupOnlineCounted(), groupServerOnline: appLocked || !active ? null : active.presence.groupServerOnline(), voiceListened: appLocked || !active ? null : active.voiceListenedSnapshot(), pinnedMessages: appLocked || !active ? null : active.pinnedMessages(), deferredMessages: appLocked || !active ? null : active.deferredMessages(), typing: appLocked || !active ? null : active.typingState(), listTyping: appLocked || !active ? {} : active.listTypingState(), postLikers: appLocked || !active ? null : active.postLikers(), stickers: appLocked || !active ? null : active.stickers(), recentStickers: appLocked || !active ? null : active.recentStickers(), stickerPack: appLocked || !active ? null : active.stickerPackSnapshot(), stickerPacks: appLocked || !active ? null : active.installedStickerPacks(), accountStates: appLocked ? [] : accountStates(), addingAccount: authentication.addingRequested, maxAccounts: maxAccounts()
  }
}
// The renderer's full read establishes the baseline for later change batches.
async function rendererSnapshot(): Promise<DesktopSnapshot> {
  const next = await snapshot()
  publisher.reset(next)
  return next
}
// #505: set as the accounts begin to close for good. Their sessions go one by one, and a window told of it would draw the start
// screen — saved accounts with letters for photos and buttons that answer nothing — until the app is gone.
let accountsClosing = false
async function publish(): Promise<void> {
  if (accountsClosing) return
  voiceQueuePreviews.prune();voiceCaptures.prune()
  storySavedAudio.prune()
  storyAudioInputs.prune()
  storySavedVideos.prune()
  storyVideoInputs.prune()
  backgroundPhotos.prune()
  contextMenus.prune()
  try { const batch = publisher.diff(await snapshot()); if (batch) emit({ type: 'data', batch }) }
  catch { emit({ type: 'error', message: tr('대화 목록을 읽지 못했습니다.') }) }
}
// B109 (chat-opening.ts): what opens a chat answers after the batch that carries it.
const opened = answerAfterPublish(publish), created = answerWhenListed(publish)
function backgroundPhotoOwner(scope: BackgroundPhotoScope): BackgroundPhotoOwner {
  const available = (): void => { if (screenLocked || shutdown !== 'running') throw new Error(tr('화면 잠금을 해제한 뒤 사진을 선택해 주세요.')) }
  available()
  if (scope.kind === 'device') return { key: 'device', validate: available, load: async id => settings.photo(id) }
  const account = accounts.requireActive(scope.accountUid), lifetime = account.backgroundPhotoLifetime(scope.chatId)
  return {
    key: JSON.stringify([scope.accountUid, scope.chatId]),
    validate: () => { available(); if (accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')); lifetime() },
    load: id => account.backgroundPhoto(scope.chatId, id)
  }
}
function registerIPC(): void {
  // Review 11-21 22:2x P2: a link the system will not open says so in words, not the system's English.
  const openLink = (url: string): Promise<void> => shell.openExternal(url).catch(() => { throw new Error(tr('링크를 열지 못했습니다.')) })
  const handle = (channel: string, action: (...args: unknown[]) => unknown, duringClose = false): void => {
    // #476: an error leaves by one door, where only this app's own words go on to the window (platform/window-errors.ts).
    ipcMain.handle(`morse:${channel}`, async (event, ...args: unknown[]) => {
      try { guard(event, duringClose); return await action(...args) } catch (error) { throw forWindow(channel, error, recordRefusal) }
    })
  }
  // A note's last words come from its editor as it closes, which may be after another account was chosen (#360).
  const noteAccount = (uid: unknown) => { const account = accounts.get(identifier(uid)); if (!account) throw new Error(tr('계정이 변경되었습니다.')); return account }
  handle('snapshot', rendererSnapshot)
  // Review 11:4x: not while the local passcode lock is up — the link stays held until the window takes it unlocked.
  handle('take-open-link', () => { const next = takeHeldLink(pendingSchemeLink, Boolean(appLock?.locked)); pendingSchemeLink = next.held; return next.taken })
  handle('take-forgotten-accounts', () => forgottenAccounts?.take() ?? [])
  handle('take-crash-notice', () => takeCrashNotice())
  // #865: said once, of the start this window belongs to.
  handle('take-update-not-installed', () => { const value = updateNotInstalled; updateNotInstalled = false; return value })
  // F-ST-004 B (contract §7): the «문제 보고» box. The preview builds the file once and keeps it under a token; the send
  // takes only that token, so the bytes sent are the bytes shown. Three a day, counted on this device.
  handle('problem-report-preview', async (uid, includeAccount) => {
    // Release security pass 12-01 P3: nothing of the report while the app is locked, as its send (below).
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 다시 시도해 주세요.'))
    const session = accounts.requireActive(identifier(uid))
    const morseId = session.morseId()
    const entries = await readProblems()
    const device = await deviceModel((command, args) => new Promise((resolve, reject) => {
      execFile(command, args, { timeout: 2000, windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(String(stdout)))
    }))
    const os = process.platform === 'darwin' ? `macOS ${process.getSystemVersion()} (${process.arch})` : process.platform === 'win32' ? `Windows ${release()} (${process.arch})` : `${process.platform} ${release()} (${process.arch})`
    const report = buildProblemReport({ app: 'desktop', version: app.getVersion(), device, os, created: new Date(), account: includeAccount === true && morseId ? morseId : null }, entries)
    const token = randomUUID()
    problemPreviews.set(token, { uid: session.profile.uid, report, count: entries.length })
    while (problemPreviews.size > 4) problemPreviews.delete(problemPreviews.keys().next().value!)
    return { token, name: report.name, text: report.text, count: entries.length, leftOut: report.leftOut, hasMorseId: Boolean(morseId), sentToday: sentToday(await readSentTimes()), perDay: reportsPerDay }
  })
  handle('send-problem-report', async (uid, chatId, token) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 다시 시도해 주세요.'))
    const session = accounts.requireActive(identifier(uid))
    const preview = typeof token === 'string' ? problemPreviews.get(token) : undefined
    if (!preview || preview.uid !== session.profile.uid || !preview.count) throw new Error(tr('보낼 오류 기록이 없어요'))
    if (sentToday(await readSentTimes()) >= reportsPerDay) throw new Error(tr('오늘은 더 보낼 수 없어요. 내일 다시 시도해 주세요.'))
    // F-ST-004 §2-3: only into this account's 1:1 with support — main checks it, whatever chat the window names.
    const target = identifier(chatId)
    const kind = await session.supportChatCheck(target)
    if (kind === 'unavailable') throw new Error(tr('지금은 채팅 문의를 쓸 수 없어요.'))
    if (kind !== 'support') throw new Error(tr('대화를 다시 선택해 주세요.'))
    // The window has just opened the support chat; its history becomes the open one a moment later.
    // A first conversation with support is a new 1:1 not made yet (B548): the file goes in as its first message.
    for (let i = 0; i < 25 && !session.canAttachTo(target); i++) await new Promise(resolve => setTimeout(resolve, 200))
    if (!session.canAttachTo(target)) throw new Error(tr('대화를 다시 선택해 주세요.'))
    const path = await writeOutgoingReport(preview.report)
    await session.sendFileToOpenChat(target, path)
    problemPreviews.delete(token as string)
    // #476: it has gone; a time that could not be written down (a full disk) is not a report that did not go, and a second press
    // would send it twice. Only the day's count misses it.
    await noteSent().catch(() => {})
    return true
  })
  // F-ST-004 A: a script error in the window — only its class and stack frames are kept, masked (problem-report.ts).
  handle('record-renderer-problem', (name, stack) => {
    recordProblem('renderer-error', { name: typeof name === 'string' ? name.slice(0, 80) : undefined, stack: typeof stack === 'string' ? stack.slice(0, 16 * 1024) : undefined },
      { uids: accounts.all.map(session => session.profile.uid) })
  })
  handle('open-logs-folder', () => shell.openPath(app.getPath('logs')).then(() => {}))
  handle('power-saving-state', value => { if (typeof value === 'boolean') compressUploads = value })
  // tdesktop Core::ScreenshotProtection → Platform::SetWindowScreenshotProtection (NSWindowSharingNone,
  // WDA_EXCLUDEFROMCAPTURE): while protected content is shown the window stays out of captures.
  handle('content-protection', value => {
    if (typeof value !== 'boolean') return
    contentProtected = value
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setContentProtection(value)
    viewerSurface?.protect(value)
  })
  // The window's words and main's labels were read at start, so a new language takes a relaunch.
  handle('relaunch-app', () => { app.relaunch(); app.quit() })
  handle('check-app-update', () => appUpdates.check())
  handle('install-app-update', () => { if (appUpdates.request()) app.quit() })
  // The page the version gate names (its storeUrl, an https address, or the release page) — never one the window sends.
  handle('open-update-page', () => openLink(versionGate.snapshot(language()).storeUrl))
  handle('quit-app', () => { app.quit() })
  handle('viewer-window', viewerStep)
  // «업데이트» where the server turned this version away — tdesktop Core::UpdateApplication: a downloaded update restarts
  // into the new version; otherwise the updater checks now and Settings shows its progress; with no updater, the page.
  handle('update-application', () => {
    const update = appUpdates.snapshot
    if (update.status === 'ready') { if (appUpdates.request()) app.quit(); return }
    if (update.available) { appUpdates.check(); return }
    return openLink(versionGate.snapshot(language()).storeUrl)
  })
  handle('create-group', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), request = groupCreateRequest(raw)
    // Review 11-30 19:3x ③: and who the server left out.
    return session.groups.create(request).then(async outcome => ({ result: await created(Promise.resolve(outcome.result), () => session.whenListed(request.chatId)), missing: outcome.missing, privacy: outcome.privacy }))
  })
  handle('add-group-members', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).groups.addMembers(groupMembersRequest(raw))
  })
  handle('leave-group', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).groups.leave(groupLeaveRequest(raw))
  })
  handle('remove-group-member', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).groups.removeMember(groupRemovalRequest(raw))
  })
  handle('close-friend-list', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).closeFriendsApi.list()
  })
  handle('set-close-friend', (uid, peerUid, add) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof add !== 'boolean') throw new Error(tr('친한 친구 변경을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).closeFriendsApi.set(identifier(peerUid), add)
  })
  // B581: app_config/limits for the group boxes' cap (a read that fails gives the last value read, or the defaults).
  handle('member-limits', uid => accounts.requireActive(identifier(uid)).memberLimits())
  handle('join-channel', (uid, channelId, invite) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), channel = identifier(channelId), code = channelInviteCode(invite)
    // #993: a shared post's card says so before the listen brings it.
    return session.channelMembershipApi.join(channel, code, code === undefined ? null : session.channelPublicPreview.invitationAsks(channel, code)).then(result => { if (result !== 'unconfirmed') session.postCards.answered(channel, result === 'pending' ? 'requested' : 'subscriber'); return result })
  })
  handle('channel-invite-asks', async (uid, channelId, invite) => {
    const code = channelInviteCode(invite), channel = identifier(channelId)
    if (screenLocked || code === undefined) return false
    const session = accounts.requireActive(identifier(uid))
    return session.channelMembershipApi.asksApproval(channel, code, session.channelPublicPreview.invitationAsks(channel, code))
  })
  // #1214: a private channel's invitation, for its owner. The channel is looked at as it is here, not as the window says.
  handle('channel-invite-approval', uid => screenLocked ? false : accounts.requireActive(identifier(uid)).channelMembershipApi.offersApproval())
  handle('make-channel-invite', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const request = object(raw), channelId = identifier(request.channelId)
    if (typeof request.asksOwner !== 'boolean') throw new Error(tr('초대 링크를 만들지 못했습니다.'))
    const session = accounts.requireActive(identifier(uid))
    if (!session.channels.invitable(channelId)) throw new Error(tr('초대 링크를 만들지 못했습니다.'))
    return session.channelMembershipApi.makeInvite(channelId, request.asksOwner)
  })
  handle('wrote-channel-post', (uid, raw) => {
    const request = object(raw)
    return accounts.requireActive(identifier(uid)).wroteChannelPost(identifier(request.channelId), identifier(request.postId))
  })
  handle('leave-channel', (uid, channelId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), channel = identifier(channelId)
    return session.channelMembershipApi.leave(channel).then(result => { if (result !== 'unconfirmed') session.forgetChannelDrafts(channel); return result })
  })
  handle('channel-standing', async (uid, channelId) => screenLocked ? null : accounts.requireActive(identifier(uid)).channelMembershipApi.standing(identifier(channelId)))
  // B105: tdesktop's «Delete channel» in the owner's edit box (channel-deletion.ts).
  handle('delete-channel', (uid, channelId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), channel = identifier(channelId)
    return session.channelDeletionApi.delete(channel).then(result => { if (result === 'done') session.forgetChannelDrafts(channel); return result })
  })
  handle('story-bar', (uid, peers, force) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyBarApi.list(peers, force === true)
  })
  // B482: «스토리 숨기기» / «숨김 풀기» from the row's menu.
  handle('story-peer-hidden', (uid, peerUid, hidden) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof hidden !== 'boolean') throw new Error(tr('스토리를 숨길 사람을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyBarApi.setHidden(peerUid, hidden)
  })
  handle('peer-story-entry', (uid, peerUid) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyBarApi.peerEntry(peerUid)
  })
  // Telegram's row menu: "Delete chat" apart from "Clear history". For me only hides the room on
  // this device; for everyone revokes a private history and removes the room document.
  handle('delete-chat', (uid, chatId, forEveryone) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof forEveryone !== 'boolean') throw new Error(tr('삭제 범위를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).deleteChat(identifier(chatId), forEveryone)
  })
  handle('set-contact-flags', (uid, peer, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const patch = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    if (!Object.keys(patch).length || Object.entries(patch).some(([key, value]) => (key !== 'favorite' && key !== 'archived') || typeof value !== 'boolean')) throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).setContactFlags(identifier(peer), patch as { favorite?: boolean; archived?: boolean })
  })
  // #1192 11: who chose what in a poll that shows it (session.pollVoters).
  handle('poll-voters', (uid, chatId, messageId) => accounts.requireActive(identifier(uid)).pollVoters(identifier(chatId), identifier(messageId)))
  // gaps-4 #14: who has read one's own group message (session.messageReaders — the room already followed).
  handle('message-readers', (uid, chatId, messageId) => accounts.requireActive(identifier(uid)).messageReaders(identifier(chatId), identifier(messageId)))
  handle('set-chat-flags', (uid, chatId, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const patch = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    if (!Object.keys(patch).length || Object.entries(patch).some(([key, value]) => key === 'category' ? value !== null && (typeof value !== 'string' || !value)
      : key === 'muteFor' ? false : (key !== 'muted' && key !== 'archived' && key !== 'silent') || typeof value !== 'boolean')) throw new Error(tr('설정을 다시 선택해 주세요.'))
    // gaps-3 #10: a period goes only with a mute, one of the menu's (shared/mute-for.ts).
    if (patch.muteFor !== undefined && (patch.muted !== true || !validMuteFor(patch.muteFor))) throw new Error(tr('설정을 다시 선택해 주세요.'))
    if (typeof patch.category === 'string') identifier(patch.category)
    return accounts.requireActive(identifier(uid)).setChatFlags(identifier(chatId), patch as { muted?: boolean; archived?: boolean; category?: string | null; muteFor?: number; silent?: boolean })
  })
  handle('set-group-forum', (uid, chatId, enabled) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof enabled !== 'boolean') throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).setGroupForum(identifier(chatId), enabled)
  })
  handle('add-forum-category', (uid, chatId, name) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof name !== 'string' || !name.trim() || name.trim().length > maxForumCategoryName) throw new Error(tr('카테고리 이름은 1~{0}자로 입력해 주세요.', [maxForumCategoryName]))
    return accounts.requireActive(identifier(uid)).addForumCategory(identifier(chatId), name.trim())
  })
  handle('rename-forum-category', (uid, chatId, categoryId, name) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof name !== 'string' || !name.trim() || name.trim().length > maxForumCategoryName) throw new Error(tr('카테고리 이름은 1~{0}자로 입력해 주세요.', [maxForumCategoryName]))
    return accounts.requireActive(identifier(uid)).renameForumCategory(identifier(chatId), identifier(categoryId), name.trim())
  })
  handle('delete-forum-category', (uid, chatId, categoryId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).deleteForumCategory(identifier(chatId), identifier(categoryId))
  })
  handle('hide-messages', (uid, chatId, messageIds) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!Array.isArray(messageIds) || !messageIds.length || messageIds.length > 100) throw new Error(tr('삭제할 메시지를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).hideMessages(identifier(chatId), [...new Set(messageIds.map(identifier))])
  })
  handle('restore-chat', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).restoreChat(identifier(chatId))
  })
  handle('clear-chat-history', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).clearChatHistory(identifier(chatId))
  })
  handle('clear-chat-history-for-me', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).clearChatHistoryForMe(identifier(chatId))
  })
  handle('prepare-memo-chat', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.prepareMemoChat()
  })
  handle('blocked-users', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.blockedUsers()
  })
  handle('set-blocked-user', (uid, raw, blocked, wider) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).setBlockedUser(blockTarget(raw), blocked === true, wider === true)
  })
  // backlog #192: the chat list's row menu blocks or unblocks the person of a 1:1.
  handle('block-chat-peer', (uid, chatId, blocked, wider) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).blockChatPeer(identifier(chatId), blocked === true, wider === true)
  })
  // B178: people shown on rows of their own, read for their official mark while shown.
  handle('show-people', (uid, surface, uids) => {
    if (!peopleSurfaces.includes(surface as PeopleSurface) || !Array.isArray(uids) || uids.length > 200) throw new Error(tr('잘못된 요청입니다.'))
    const id = identifier(uid), list = uids.map(identifier)
    // #74 ①: the members' watch is let go whatever the state, as the share box's is (an account switched away).
    if (surface === 'members' && !list.length) accounts.all.find(session => session.profile.uid === id)?.presence.setPeers('members', [])
    const session = accounts.requireActive(id)
    session.contacts.showPeople(surface as PeopleSurface, list)
    // #74 ①: the member rows on screen also get their last seen (tdesktop peer_list_box.cpp:717-737).
    if (surface === 'members') session.presence.setPeers('members', list)
  })
  handle('sign-in-sessions', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.signInSessions()
  })
  handle('revoke-sign-in-sessions', (uid, sessionId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.revokeSessions(signInSessionId(sessionId))
  })
  handle('set-session-ttl', (uid, days) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setSessionTtl(sessionTtlDays(days))
  })
  // No current code: the one kept on this device for an Apple sign-up (iOS updateBackupCode with SavedAccount.backupCode).
  // A3: the change is kept on this device with both codes until the server answers, and goes again by itself
  // (auth/backup-code-rotation.ts). Unconfirmed, the screen shows the new code with the old one to keep (BackupCodeBox).
  handle('change-backup-code', async (uid, code) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = identifier(uid)
    accounts.requireActive(account)
    const stored = code === null ? await backupRotations?.stored(account).catch(() => null) : null
    if (code === null ? stored !== 'ready' : typeof code !== 'string' || !code.trim() || code.length > 256) throw new Error(tr('현재 복구 코드를 입력해 주세요.'))
    if (!backupRotations) throw new Error(tr('복구 코드를 바꾸지 못했습니다. 다시 시도해 주세요.'))
    return backupRotations.change(account, code === null ? null : normalizeBackupCode(String(code)))
  })
  // A13-2 ③: the two-step password's settings. The words typed go only into the SRP proof (api/two-step-settings).
  handle('two-step-settings', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).twoStep.state()
  })
  handle('update-two-step', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const twoStep = accounts.requireActive(identifier(uid)).twoStep
    return twoStep.update(raw)
  })
  // #579: the codes shown and not yet said to be written down, each as its box says it now: a lock, another account or a quit took
  // the box, and it opens again (boxes/shown-codes.tsx). The button drops it.
  handle('shown-backup-codes', async (): Promise<ShownBackupCode[]> => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    // An account that is not on this device keeps only the code it was made with.
    const states = authentication.states(), making = authentication.signingUp()
    const codes = (await credentialVault.shownCodes()).filter(entry => entry.code !== making && (entry.userId !== undefined || states.some(item => item.uid === entry.uid)))
    return Promise.all(codes.map(async entry => {
      const state = states.find(item => item.uid === entry.uid), waiting = await credentialVault.pendingRotation(entry.uid).catch(() => null)
      const unconfirmed = entry.expired !== true && waiting?.next === entry.code
      return { backupCode: entry.code, userId: entry.userId ?? state?.userId ?? '', confirmed: !unconfirmed && !entry.expired, connected: state !== undefined,
        ...(entry.unsure ? { unsure: true } : {}), ...(entry.expired ? { expired: true } : {}), ...(entry.previous ? { previous: entry.previous } : {}),
        ...(unconfirmed && await backupRotations?.needsProof(entry.uid) ? { needsProof: true } : {}) }
    }))
  })
  handle('confirm-backup-code', async raw => {
    if (typeof raw !== 'string' || raw.length > 64) return
    await credentialVault.dropShown(entry => entry.code === raw)
  })
  // One the server refused within the day is not used: the person is asked for the code (contract 697 §7).
  handle('has-stored-backup-code', async uid => await backupRotations?.stored(identifier(uid)).catch(() => null) === 'ready')
  // A3 §9: the account's linked Apple/Google identities that can make a code here (Google once this build has its client),
  // and whether a change made that way waits for the person to confirm again (iOS identityKinds, pendingNeedsProof).
  handle('backup-code-identities', async uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = identifier(uid), session = accounts.requireActive(account)
    const kinds = await session.accountTools.linkedIdentities().catch((): ProviderKind[] => [])
    return { kinds: kinds.filter(kind => kind === 'apple' || googleConfigured()), needsProof: await backupRotations?.needsProof(account) ?? false,
      refused: await backupRotations?.stored(account).catch(() => null) === 'refused' }
  })
  // «Apple/Google로 확인하고 새 코드 만들기»: the provider's window gives an identity token only — no Firebase sign-in, which
  // would start a new generation and end this session (A3 §9) — and the token stays here in main. Cancelled → null.
  handle('change-backup-code-by-provider', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = identifier(uid)
    accounts.requireActive(account)
    const kind = raw === 'apple' || raw === 'google' ? raw : null
    if (!kind || !backupRotations) throw new Error(tr('복구 코드를 바꾸지 못했습니다. 다시 시도해 주세요.'))
    identityProofOperation?.abort()
    const controller = new AbortController()
    identityProofOperation = controller
    let proof: ProviderProof
    try {
      if (kind === 'apple') { const identity = await authorizeWithApple(controller.signal); proof = { kind, idToken: identity.idToken, nonce: identity.rawNonce, obtainedAt: Date.now() } }
      else proof = { kind, idToken: (await authorizeWithGoogle(controller.signal)).idToken, obtainedAt: Date.now() }
    } catch (error) {
      if (error instanceof AuthenticationFailure && error.code === 'cancelled') return null
      throw error
    } finally { if (identityProofOperation === controller) identityProofOperation = null }
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return backupRotations.changeByProvider(account, proof)
  })
  handle('privacy-rule', (uid, key) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.privacyRule(privacyKey(key))
  })
  handle('set-privacy-rule', (uid, key, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setPrivacyRule(privacyKey(key), privacyRule(raw))
  })
  handle('peer-bar-hidden', (uid, peerUid) => accounts.requireActive(identifier(uid)).accountTools.peerBarHidden(identifier(peerUid)))
  handle('hide-peer-bar', (uid, peerUid) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.hidePeerBar(identifier(peerUid))
  })
  handle('report', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.report(reportRequest(raw))
  })
  handle('account-privacy', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.accountPrivacy()
  })
  handle('set-private-mode', (uid, value) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof value !== 'boolean') throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setPrivateMode(value)
  })
  handle('set-invite-add-back', (uid, value) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof value !== 'boolean') throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setInviteAddBack(value)
  })
  // #172: new chats from strangers archived and muted (contracts/archive-unknown.md).
  handle('set-archive-unknown', (uid, value) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof value !== 'boolean') throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setArchiveUnknown(value)
  })
  // #170 B: the server's switch for the picture row (the rule itself is the «photo» privacy key, privacy-rule above).
  handle('profile-photo-privacy-on', uid => accounts.requireActive(identifier(uid)).profilePhotoPrivacyOn())
  // #173: my messages rule (users privacy.messages, through syncPrivacySettings) and the server's switch for its row.
  handle('message-privacy', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.messagePrivacy()
  })
  // D12: the account's quick reaction (chatSettings.quickReaction).
  handle('quick-reaction', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.quickReaction()
  })
  handle('set-quick-reaction', (uid, emoji) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setQuickReaction(quickReactionInput(emoji))
  })
  handle('set-message-privacy', (uid, value) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!messagePrivacyChoices.includes(value as MessagePrivacy)) throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setMessagePrivacy(value as MessagePrivacy)
  })
  handle('message-privacy-on', uid => accounts.requireActive(identifier(uid)).messagePrivacyOn())
  handle('wider-block-on', uid => accounts.requireActive(identifier(uid)).widerBlockOn())
  // #173 preview lock: may this account start the 1:1 not made yet in this room (open · refused · unknown).
  // Rehearsal -5 security pass P3: nothing is asked of the server while the screen is locked.
  // #179: a received voice or round video message played in the open chat — nothing while the screen is locked.
  handle('mark-content-read', (uid, chatId, messageId) => screenLocked ? false
    : accounts.requireActive(identifier(uid)).markContentRead(identifier(chatId), identifier(messageId)))
  handle('direct-start', (uid, chatId) => screenLocked ? 'unknown' : accounts.requireActive(identifier(uid)).directStart(identifier(chatId)))
  handle('set-hide-read-time', (uid, value) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof value !== 'boolean') throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setHideReadTime(value)
  })
  handle('set-auto-delete-months', (uid, months) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!autoDeleteMonthOptions.some(value => value === months)) throw new Error(tr('기간을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setAutoDeleteMonths(months as number)
  })
  handle('request-data-export', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.requestDataExport()
  })
  // The export's signed address opens in the browser, which downloads the JSON file.
  handle('open-data-export', raw => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    let url: URL
    try { url = new URL(String(raw)) } catch { throw new Error(tr('내려받기 주소를 확인하지 못했습니다.')) }
    if (url.protocol !== 'https:' || (url.hostname !== 'storage.googleapis.com' && url.hostname !== 'firebasestorage.googleapis.com')) throw new Error(tr('내려받기 주소를 확인하지 못했습니다.'))
    return openLink(url.href)
  })
  handle('delete-account', async (uid, rawPassword) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid))
    // B525: the two-step password the screen checked, proved here and dropped; it is never kept or written down.
    const password = typeof rawPassword === 'string' && rawPassword && rawPassword.length <= 1024 ? rawPassword : null
    const outcome = await session.accountTools.deleteAccount(password, answer => session.twoStep.deletionAnswer(answer))
    if (outcome.ok) await authentication.forgetDeleted(identifier(uid))
    return outcome
  })
  handle('set-chat-auto-delete', (uid, chatId, seconds) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), id = identifier(chatId)
    if (typeof seconds !== 'number' || autoDeleteSecondsValue(seconds) !== seconds) throw new Error(tr('자동 삭제 시간을 다시 선택해 주세요.'))
    const dialog = session.dialogs().find(item => item.id === id)
    if (!dialog || !canChangeAutoDelete(dialog, session.profile.uid)) throw new Error(tr('이 대화의 자동 삭제 설정을 바꿀 수 없습니다.'))
    // An unchanged period writes nothing, as Telegram sends nothing when the picked value equals the current one
    // (PeerAutoremoveSetupScreen.swift:206-233), so no room is told a policy changed that did not.
    if ((dialog.autoDeleteSeconds ?? 0) === seconds) return 'done'
    return session.accountTools.setChatAutoDelete(id, seconds)
  })
  // The account's default for new chats, kept in users/{uid}/private/chatSettings so every device of that
  // account sees the same value — iOS MorseAccountAutoDeleteDefault, Telegram messages.get/setDefaultHistoryTTL.
  handle('account-auto-delete-default', (uid) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).autoDeleteDefault()
  })
  handle('set-account-auto-delete-default', (uid, seconds) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof seconds !== 'number' || autoDeleteSecondsValue(seconds) !== seconds) throw new Error(tr('자동 삭제 시간을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).setAutoDeleteDefault(seconds)
  })
  const inquiries = (uid: unknown) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelInquiries
  }
  const openInquiries = (uid: unknown) => accounts.active?.profile.uid === identifier(uid) ? accounts.active.channelInquiries : null
  handle('open-subscriber-inquiry', (uid, channelId) => inquiries(uid).openSubscriber(identifier(channelId)))
  handle('open-inquiry-list', (uid, raw) => inquiries(uid).openList(inquiryListRequest(raw)))
  handle('close-inquiry-list', (uid, requestId) => { openInquiries(uid)?.closeList(identifier(requestId)) })
  handle('open-inquiry-thread', (uid, raw) => inquiries(uid).openThread(inquiryThreadRequest(raw)))
  handle('close-inquiry-thread', (uid, requestId) => { openInquiries(uid)?.closeThread(identifier(requestId)) })
  handle('inquiry-read-view', (uid, raw, view) => { openInquiries(uid)?.readView(inquiryThreadRequest(raw), inquiryReadView(view)) })
  handle('inquiry-older', (uid, raw) => inquiries(uid).older(inquiryThreadRequest(raw)))
  handle('inquiry-latest', (uid, raw) => { inquiries(uid).latest(inquiryThreadRequest(raw)) })
  handle('inquiry-newer', (uid, raw) => inquiries(uid).newer(inquiryThreadRequest(raw)))
  // Review 14:4x: the open room's own search, as a chat's (search-messages · more-search · jump-search · close-search).
  handle('search-inquiry', (uid, raw, id, query) => inquiries(uid).searchMessages(inquiryThreadRequest(raw), identifier(id), searchQuery(query)))
  handle('more-inquiry-search', (uid, raw, id) => inquiries(uid).moreSearch(inquiryThreadRequest(raw), identifier(id)))
  handle('jump-inquiry-search', (uid, raw, id, messageId) => inquiries(uid).jumpSearch(inquiryThreadRequest(raw), identifier(id), identifier(messageId)))
  handle('close-inquiry-search', (uid, raw, id) => { openInquiries(uid)?.closeSearch(inquiryThreadRequest(raw), identifier(id)) })
  handle('send-inquiry-message', (uid, raw) => inquiries(uid).send(inquirySendRequest(raw)))
  handle('edit-inquiry-message', (uid, raw) => inquiries(uid).edit(inquiryEditRequest(raw)))
  handle('delete-inquiry-message', (uid, raw) => inquiries(uid).remove(inquiryTargetRequest(raw)))
  handle('channel-posts-seen', (uid, channelId, ids) => {
    // B60: as a chat's read, only while the window can be read (visible, focused, no native menu open).
    if (screenLocked || !canReadWindow() || !Array.isArray(ids) || !ids.length || ids.length > 50) return
    accounts.active?.profile.uid === identifier(uid) && accounts.active.channelPostsSeen(identifier(channelId), [...new Set(ids.map(identifier))])
  })
  handle('react-inquiry-message', (uid, raw) => inquiries(uid).react(inquiryReactionRequest(raw)))
  handle('pin-inquiry-message', (uid, raw) => inquiries(uid).setPinned(inquiryPinRequest(raw)))
  handle('set-inquiry-auto-delete', (uid, raw) => inquiries(uid).setAutoDelete(inquiryAutoDeleteRequest(raw)))
  handle('schedule-inquiry-message', (uid, raw) => inquiries(uid).schedule(inquiryScheduleRequest(raw)))
  handle('cancel-inquiry-scheduled', (uid, raw) => inquiries(uid).cancelScheduled(inquiryTargetRequest(raw)))
  handle('clear-inquiry-history', (uid, raw) => inquiries(uid).clear(inquiryThreadRequest(raw)))
  // ChannelInquiryChatView photo send: one picked file, re-encoded in the renderer before it is sent.
  handle('pick-inquiry-photo', async uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid))
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
    const result = await dialog.showOpenDialog(mainWindow, { title: tr('사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
    const path = result.canceled ? '' : result.filePaths[0] ?? ''
    if (!path) return null
    // Review 11-21 21:4x #9: a file that cannot be read (EPERM …) says the send's words, not the file system's.
    let bytes: Uint8Array
    try {
      const info = await fileStat(path)
      if (!info.isFile() || info.size > maxBackgroundInputBytes) throw new Error(tr('원본 20 MB 이하의 JPEG 또는 PNG 사진을 선택해 주세요.'))
      bytes = new Uint8Array(await readFile(path))
    } catch (error) { if (foreignError(error)) throw new Error(fileWords(error) ?? tr('사진을 보내지 못했습니다.')); throw error }
    backgroundImageInfo(bytes)
    if (screenLocked || accounts.active !== account) { bytes.fill(0); throw new Error(tr('계정이 변경되었습니다.')) }
    return bytes
  })
  // ChannelInquiryChatView video and file sends: picked into the room's staging, sent from there.
  handle('pick-inquiry-attachment', (uid, raw, mode) => {
    if (mode !== 'video' && mode !== 'file') throw new Error(tr('첨부 종류를 확인해 주세요.'))
    return inquiries(uid).pickAttachment(inquiryThreadRequest(raw), mode, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) return null
      const result = await dialog.showOpenDialog(mainWindow, { title: mode === 'video' ? tr('동영상 선택') : tr('파일 선택'), properties: ['openFile'],
        ...(mode === 'video' ? { filters: [{ name: tr('동영상'), extensions: ['mp4', 'm4v', 'mov'] }] } : {}) })
      return result.canceled ? null : result.filePaths
    })
  })
  handle('send-inquiry-attachment', (uid, raw, video) => inquiries(uid).sendAttachment(inquiryAttachmentRequest(raw), videoFacts(video)))
  handle('discard-inquiry-attachment', (uid, id) => { openInquiries(uid)?.discardAttachment(identifier(id)) })
  // A message of the device's inquiry queue the server refused: sent again under its id, or taken away.
  handle('retry-inquiry-send', (uid, id) => { inquiries(uid); return accounts.requireActive(identifier(uid)).inquirySends.retry(identifier(id)) })
  handle('discard-inquiry-send', (uid, id) => { inquiries(uid); return accounts.requireActive(identifier(uid)).inquirySends.discard(identifier(id)) })
  // A like, new words or a delete of a channel post or comment: handed to the device queue, which sends it until the
  // server shows it (accounts/channel-operations.ts).
  handle('enqueue-channel-operation', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelOperations.enqueue(channelOperationRequest(raw))
  })
  handle('retry-channel-operation', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelOperations.retry(channelOperationId(id))
  })
  handle('discard-channel-operation', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelOperations.discard(channelOperationId(id))
  })
  // An inquiry recording holds the same microphone grant a chat recording does (VoiceCaptures): reserved for
  // the open room with the window focused, active while recording, and ended when it is sent or put down.
  handle('begin-inquiry-voice', async (uid, raw) => {
    try { const grant = await beginInquiryVoice(uid, raw, 'audio'); recordVoiceStep('inquiry-begin', 'ok'); return grant }
    catch (error) { recordVoiceStep('inquiry-begin', voiceErrorCode(error)); throw error }
  })
  handle('begin-inquiry-round-video', async (uid, raw) => {
    try { const grant = await beginInquiryVoice(uid, raw, 'video'); recordVoiceStep('inquiry-video-begin', 'ok'); return grant }
    catch (error) { recordVoiceStep('inquiry-video-begin', voiceErrorCode(error)); throw error }
  })
  const beginInquiryVoice = async (uid: unknown, raw: unknown, media: CaptureMedia) => {
    if (!mainWindow?.isFocused() || screenLocked) throw new Error(tr('현재 문의 창에서 녹음을 시작해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), target = inquiryVoiceTarget(raw)
    const capture = { id: target.captureId, chatId: target.inquiryId }
    const validate = (): void => {
      if (screenLocked || shutdown !== 'running' || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.'))
      // #869: the room, not this showing of it: the app's lock ends one, and the recording goes on in the next.
      account.channelInquiries.requireOpenRoom(target.inquiryId)
    }
    const same = (): void => { if (shutdown !== 'running' || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')) }
    const grant = voiceCaptures.reserve({ validate, same, stays: true }, capture, voiceCaptures.generationToken(), media)
    try {
      await askForRecording(media)
      validate(); voiceCaptures.permissionReady(capture); return grant
    } catch (error) { voiceCaptures.clear(capture.id); throw error }
  }
  // B487b: the system's answer for the devices a recording needs (platform/device-access.ts); a video message needs the
  // camera as well as the microphone.
  const askForRecording = (media: CaptureMedia): Promise<void> => deviceAccess(media, {
    platform: process.platform,
    status: device => systemPreferences.getMediaAccessStatus(device),
    ask: device => systemPreferences.askForMediaAccess(device)
  })
  handle('activate-inquiry-voice', (uid, raw) => {
    try {
      const account = accounts.requireActive(identifier(uid)), target = inquiryVoiceTarget(raw)
      account.channelInquiries.requireOpenThread(target)
      const grant = voiceCaptures.activate({ id: target.captureId, chatId: target.inquiryId })
      recordVoiceStep('inquiry-activate', 'ok'); return grant
    } catch (error) { recordVoiceStep('inquiry-activate', voiceErrorCode(error)); throw error }
  })
  // As a chat recording: finished into a preview served on __voice-capture, then sent from that preview, so a
  // listen before sending and a retry after a failure both use the same recording.
  handle('finish-inquiry-voice', (uid, raw, bytes) => {
    try {
      const account = accounts.requireActive(identifier(uid)), target = inquiryVoiceTarget(raw)
      // #854: one a lock came upon is handed over while its room is closed.
      if (!voiceCaptures.isHeld({ id: target.captureId, chatId: target.inquiryId })) account.channelInquiries.requireOpenThread(target)
      const preview = voiceCaptures.finish({ id: target.captureId, chatId: target.inquiryId }, bytes)
      recordVoiceStep('inquiry-finish', 'ok'); return preview
    } catch (error) { recordVoiceStep('inquiry-finish', voiceErrorCode(error)); throw error }
    finally { if (bytes instanceof Uint8Array) bytes.fill(0) }
  })
  handle('send-inquiry-voice', async (uid, raw) => {
    let stage = 'request'
    try {
      const request = inquiryVoiceRequest(raw), capture = { id: request.captureId, chatId: request.inquiryId }
      stage = 'preview'
      const bytes = voiceCaptures.forSend(capture, request.sha256)
      stage = 'send'
      const result = await inquiries(uid).sendVoice(request, bytes)
      voiceCaptures.clear(request.captureId)
      recordVoiceStep('inquiry-send', result); return result
    } catch (error) { recordVoiceStep('inquiry-send', `${stage} ${voiceErrorCode(error)}`); throw error }
  })
  // A video message in an inquiry: the grant must be one reserved for the camera, then it is sent as a round video.
  handle('send-inquiry-round-video', async (uid, raw, bytes) => {
    let stage = 'request'
    try {
      if (!(bytes instanceof Uint8Array)) throw new Error(tr('다시 녹화해 주세요.'))
      const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
      const target = inquiryVoiceTarget({ requestId: value.requestId, inquiryId: value.inquiryId, captureId: value.captureId })
      const message = { ...inquiryTargetRequest({ requestId: value.requestId, inquiryId: value.inquiryId, messageId: value.messageId }), ...inquiryReplyTo(value.replyToId) }
      if (!/^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/.test(message.messageId)) throw new Error(tr('영상 메시지를 다시 보내 주세요.'))
      const facts = roundVideoFacts({ duration: value.duration, thumb: value.thumb })
      if (Object.keys(value).some(key => !['requestId', 'inquiryId', 'captureId', 'messageId', 'duration', 'thumb', 'replyToId'].includes(key))) throw new Error(tr('영상 메시지 전송 요청을 확인해 주세요.'))
      stage = 'complete'
      const capture = { id: target.captureId, chatId: target.inquiryId }
      // #587: a video message the room refused is sent again from the recorder; its recording has already ended.
      if (!voiceCaptures.completed(capture)) {
        if (voiceCaptures.mediaOf(capture) !== 'video') throw new Error(tr('녹음 상태를 다시 확인해 주세요.'))
        voiceCaptures.complete(capture)
      }
      stage = 'send'
      const result = await inquiries(uid).sendRoundVideo(message, recordedToSend(bytes), facts, roundVideoSide)
      recordVoiceStep('inquiry-video-send', result); return result
    } catch (error) { recordVoiceStep('inquiry-video-send', `${stage} ${voiceErrorCode(error)}`); throw error }
    finally { if (bytes instanceof Uint8Array) bytes.fill(0) }
  })
  handle('record-voice-step', raw => { recordRendererVoiceStep(raw) }, true)
  handle('send-inquiry-photo', (uid, raw, bytes) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!(bytes instanceof Uint8Array)) throw new Error(tr('사진을 다시 선택해 주세요.'))
    return inquiries(uid).sendPhoto(inquiryPhotoRequest(raw), bytes)
  })
  handle('chat-folders', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readChatFolders()
  })
  handle('save-chat-folder', (uid, raw, create) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof create !== 'boolean') throw new Error(tr('잘못된 요청입니다.'))
    // backlog #255: a secret chat stays out of the account's server folders, whatever the window sends.
    const session = accounts.requireActive(identifier(uid))
    return session.changeFolders({ kind: 'save', folder: folderWithout(chatFolderInput(raw), id => session.secretChat(id)), create })
  })
  handle('delete-chat-folder', (uid, folderId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).changeFolders({ kind: 'delete', folderId: identifier(folderId) })
  })
  handle('reorder-chat-folders', (uid, folderIds) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).changeFolders({ kind: 'order', folderIds: chatFolderOrder(folderIds) })
  })
  handle('create-invite-link', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.createInviteLink()
  })
  handle('check-invite-link', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.checkInviteLink(inviteToken(raw))
  })
  // Review 11-30 15:3x ③: the link is used only to add its maker, so it is used and the contact written in one request.
  handle('add-invite-contact', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).addInviteContact(inviteToken(raw))
  })
  // #118: a group's invite links (account-tools groupInvite*). The chat id and the token are checked here.
  handle('create-group-invite', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.createGroupInvite(groupInviteRequest(raw))
  })
  // #171: those a create or an add left out by their own rule, sent the group's link one by one (the owner only).
  handle('send-group-invite-links', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).sendGroupInviteLinks(groupInviteSendRequest(raw))
  })
  handle('group-add-privacy-on', uid => accounts.requireActive(identifier(uid)).groupAddPrivacyOn())
  handle('group-invite-links-on', uid => accounts.requireActive(identifier(uid)).groupInviteLinksOn())
  // #477: what a group shows its new members of the past — its owner's to choose, judged by the server.
  handle('new-member-history-on', uid => accounts.requireActive(identifier(uid)).newMemberHistoryOn())
  handle('set-new-member-history', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.setNewMemberHistory(newMemberHistoryEdit(raw))
  })
  // #761: the people taken out of a channel's discussion room, and letting one of them back — judged by the server.
  handle('discussion-bans', (uid, channelId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.discussionBans(discussionBansRequest(channelId))
  })
  // #626: a channel's owner blocks a person from the channel alone; who is blocked, and letting one write again.
  // #1166: whether deleted 1:1s are kept to be had back, and those kept, for good now.
  handle('share-words', words => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const text = draftText(words)
    if (process.platform === 'darwin' && text.trim() && mainWindow && !mainWindow.isDestroyed()) new ShareMenu({ texts: [text] }).popup({ window: mainWindow })
  })
  handle('note-checklists-on', uid => accounts.requireActive(identifier(uid)).noteChecklistsOn())
  handle('discussion-size-on', uid => accounts.requireActive(identifier(uid)).discussionSizeOn())
  handle('poll-making-on', uid => accounts.requireActive(identifier(uid)).pollMakingOn())
  handle('recently-deleted-on', uid => accounts.requireActive(identifier(uid)).recentlyDeletedOn())
  handle('recently-deleted-both-on', uid => accounts.requireActive(identifier(uid)).recentlyDeletedBothOn())
  handle('forget-deleted-chats', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).forgetDeletedChats(forgetChatsRequest(raw))
  })
  handle('inquiry-block-on', uid => accounts.requireActive(identifier(uid)).inquiryBlockOn())
  handle('inquiry-bans', (uid, channelId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.inquiryBans(identifier(channelId))
  })
  handle('set-inquiry-ban', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).setInquiryBan(inquiryBanEdit(raw))
  })
  handle('take-out-of-discussion', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.takeOutOfDiscussion(discussionRestore(raw))
  })
  handle('restore-discussion-member', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.restoreDiscussionMember(discussionRestore(raw))
  })
  handle('list-group-invites', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.listGroupInvites(identifier(chatId))
  })
  handle('revoke-group-invite', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.revokeGroupInvite(groupInviteToken(String(raw)))
  })
  handle('check-group-invite', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).accountTools.checkGroupInvite(groupInviteToken(String(raw)))
  })
  handle('join-group-invite', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).joinGroupInvite(groupInviteToken(String(raw)))
  })
  handle('resolve-voice-draft-navigation',async(uid,raw)=>{
    if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),request=voiceDraftStorageNavigation(raw),result=await account.resolveVoiceDraftNavigation(request)
    if(screenLocked || shutdown!=='running' || accounts.active!==account)throw new Error(tr('현재 계정을 확인해 주세요.'));return result
  })
  handle('voice-draft-storage',async uid=>{
    if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),value=await account.voiceDraftStorage.list()
    if(screenLocked || accounts.active!==account)throw new Error(tr('현재 계정을 확인해 주세요.'));return value
  })
  handle('remove-stored-voice-draft',async(uid,raw)=>{
    if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),removal=voiceDraftStorageRemoval(raw)
    voiceCaptures.clear(removal.id)
    try{await account.voiceDraftStorage.remove(removal);if(screenLocked || accounts.active!==account)throw new Error(tr('현재 계정을 확인해 주세요.'))}
    finally{voiceCaptures.clear(removal.id)}
  })
  handle('read-voice-draft',async(uid,rawChatId)=>{
    const account=accounts.requireActive(identifier(uid)),chatId=identifier(rawChatId)
    const record=await account.voiceDraftState<VoiceDraftRecord>({kind:'voice-draft-read',chatId})
    if(screenLocked || accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'));return record
  })
  handle('write-voice-draft',async(uid,raw)=>{
    const account=accounts.requireActive(identifier(uid)),request=voiceDraftWrite(raw)
    const validate=():void=>{if(screenLocked || shutdown!=='running' || accounts.active!==account)throw new Error(tr('현재 계정을 확인해 주세요.'));account.voiceQueueAccess(request.chatId)}
    validate()
    const known=await account.voiceDraftState<VoiceDraftRecord|null>({kind:'voice-draft-known',request});validate();if(known)return known
    const bytes=request.voice?voiceCaptures.forSend({id:request.voice.id,chatId:request.chatId},request.voice.sha256):undefined
    try{const record=await account.voiceDraftState<VoiceDraftRecord>({kind:'voice-draft-write',request,...(bytes?{bytes}:{})});validate();return record}finally{bytes?.fill(0)}
  })
  handle('restore-voice-draft',async(uid,raw)=>{
    const account=accounts.requireActive(identifier(uid)),reference=voiceDraftReference(raw)
    const validate=():void=>{if(screenLocked || shutdown!=='running' || accounts.active!==account)throw new Error(tr('현재 계정을 확인해 주세요.'));account.voiceCaptureAccess(reference.chatId)}
    validate();const generation=voiceCaptures.generationToken(),source=await account.voiceDraftState<VoiceDraftSource>({kind:'voice-draft-source',reference})
    try{
      validate();if(source.record.revision!==reference.revision || source.record.voice?.id!==reference.id)throw new Error(tr('음성 초안이 변경되었습니다.'))
      const preview=voiceCaptures.restore({validate},{id:reference.id,chatId:reference.chatId},source.bytes,generation)
      if(preview.sha256!==source.record.voice.sha256 || preview.bytes!==source.record.voice.bytes){voiceCaptures.clear(reference.id);throw new Error(tr('녹음을 보내지 못했어요. 다시 녹음해 주세요.'))}
      return{record:source.record,preview}
    }finally{source.bytes.fill(0)}
  })
  handle('open-queued-voice',async(uid,raw)=>{
    const account=accounts.requireActive(identifier(uid)),request=voiceQueueOpen(raw)
    const validate=():void=>{if(screenLocked || shutdown!=='running' || accounts.active!==account)throw new Error(tr('현재 계정을 확인해 주세요.'));account.voiceQueueAccess(request.chatId)}
    return voiceQueuePreviews.open(account.profile.uid,request,{validate,load:()=>account.voiceQueueSource({id:request.id,chatId:request.chatId,sha256:request.sha256,bytes:request.bytes,duration:request.duration})})
  })
  handle('release-queued-voice',requestId=>voiceQueuePreviews.clear(backgroundPhotoId(requestId)),true)
  handle('begin-voice-capture',async(uid,raw)=>{try{const grant=await beginChatVoice(uid,raw,'audio');recordVoiceStep('chat-begin','ok');return grant}catch(error){recordVoiceStep('chat-begin',voiceErrorCode(error));throw error}})
  handle('begin-round-video',async(uid,raw)=>{try{const grant=await beginChatVoice(uid,raw,'video');recordVoiceStep('chat-video-begin','ok');return grant}catch(error){recordVoiceStep('chat-video-begin',voiceErrorCode(error));throw error}})
  // #754: the recording ended at its longest length. Its grant ends here, and it may be sent as one refused once is.
  handle('rest-round-video',(uid,raw)=>{
    try{accounts.requireActive(identifier(uid));const target=voiceCaptureTarget(raw);if(voiceCaptures.mediaOf(target)!=='video')throw new Error(tr('녹음 상태를 다시 확인해 주세요.'));voiceCaptures.complete(target);recordVoiceStep('video-rest','ok')}
    catch(error){recordVoiceStep('video-rest',voiceErrorCode(error));throw error}
  })
  handle('send-round-video',async(uid,raw,bytes)=>{
    let stage='request'
    try{
      if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
      if(!(bytes instanceof Uint8Array))throw new Error(tr('다시 녹화해 주세요.'))
      const account=accounts.requireActive(identifier(uid)),request=roundVideoSendRequest(raw),capture={id:request.id,chatId:request.chatId}
      stage='complete'
      account.voiceCaptureAccess(request.chatId)
      if(!voiceCaptures.completed(capture)){if(voiceCaptures.mediaOf(capture)!=='video')throw new Error(tr('녹음 상태를 다시 확인해 주세요.'));voiceCaptures.complete(capture)}
      stage='send'
      await account.sendRoundVideo(request,recordedToSend(bytes));recordVoiceStep('chat-video-send','sent')
    }catch(error){recordVoiceStep('chat-video-send',`${stage} ${voiceErrorCode(error)}`);throw error}
    finally{if(bytes instanceof Uint8Array)bytes.fill(0)}
  })
  const beginChatVoice=async(uid:unknown,raw:unknown,media:CaptureMedia)=>{
    if(!mainWindow?.isFocused() || screenLocked)throw new Error(tr('현재 대화 창에서 녹음을 시작해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),target=voiceCaptureTarget(raw)
    const validate=():void=>{if(screenLocked || shutdown!=='running' || accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'));account.voiceCaptureAccess(target.chatId)}
    const same=():void=>{if(shutdown!=='running' || accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'))}
    const generation=voiceCaptures.generationToken(),saved=await account.voiceDraftState<VoiceDraftRecord>({kind:'voice-draft-read',chatId:target.chatId});validate()
    if(saved.voice && media==='audio')throw new Error(tr('보관한 음성을 다시 열거나 정리한 뒤 새로 녹음해 주세요.'))
    const grant=voiceCaptures.reserve({validate,same,drafts:media==='audio'},target,generation,media)
    try{await askForRecording(media);validate();voiceCaptures.permissionReady(target);return grant}catch(error){voiceCaptures.clear(target.id);throw error}
  }
  handle('activate-voice-capture',(uid,raw)=>{const account=accounts.requireActive(identifier(uid)),target=voiceCaptureTarget(raw);account.voiceCaptureAccess(target.chatId);return voiceCaptures.activate(target)})
  handle('finish-voice-capture',(uid,raw,bytes)=>{try{const account=accounts.requireActive(identifier(uid)),target=voiceCaptureTarget(raw);account.voiceCaptureAccess(target.chatId);const preview=voiceCaptures.finish(target,bytes);recordVoiceStep('chat-finish','ok');return preview}catch(error){recordVoiceStep('chat-finish',voiceErrorCode(error));throw error}finally{if(bytes instanceof Uint8Array)bytes.fill(0)}})
  handle('trim-voice-capture',(uid,raw,sha256,from,to)=>{const account=accounts.requireActive(identifier(uid)),target=voiceCaptureTarget(raw);account.voiceCaptureAccess(target.chatId);if(typeof sha256!=='string')throw new Error(tr('지금은 할 수 없어요. 다시 시도해 주세요.'));try{const result=voiceCaptures.trim(target,sha256,Number(from),Number(to));recordVoiceStep('chat-trim','ok');return result}catch(error){recordVoiceStep('chat-trim',voiceErrorCode(error));throw error}})
  handle('send-voice-capture',async(uid,raw,rawLater)=>{
    if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),request=voiceSendRequest(raw),later=attachmentLater(rawLater)
    const source=():Uint8Array=>{if(screenLocked || accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'));return voiceCaptures.forSend(request,request.sha256)}
    let answer:'queued'|'already'
    try{answer=await account.sendVoice(request,source,later);recordVoiceStep('chat-send',answer)}catch(error){recordVoiceStep('chat-send',voiceErrorCode(error));throw error}
    voiceCaptures.clear(request.id)
    // #854: a lock since then changes nothing of what is queued.
    if(accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'))
    return answer
  })
  handle('keep-voice-capture',async(uid,raw,rawRequest,bytes)=>{
    try{
      const account=accounts.requireActive(identifier(uid)),target=voiceCaptureTarget(raw)
      const record=await account.keepVoice(target.chatId,{id:target.id,...voiceCaptures.keep(target,bytes instanceof Uint8Array?bytes:null,voiceKeepRequest(rawRequest))})
      recordVoiceStep('chat-keep','ok');voiceCaptures.clear(target.id);sayVoiceKept();return record
    }catch(error){recordVoiceStep('chat-keep',voiceErrorCode(error));throw error}finally{if(bytes instanceof Uint8Array)bytes.fill(0)}
  })
  handle('release-voice-capture',id=>voiceCaptures.clear(backgroundPhotoId(id)),true)
  handle('refresh-discussion-join', uid => {
    if (screenLocked) throw new Error(tr('잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).discussionJoin.refresh()
  })
  handle('prepare-discussion-join', (uid, raw) => {
    if (screenLocked) throw new Error(tr('잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).discussionJoin.prepare(discussionJoinRequest(raw))
  })
  handle('discussion-join-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).discussionJoin.action(discussionJoinAction(raw))
  })
  handle('pick-background-photo', async scope => {
    const owner = backgroundPhotoOwner(backgroundPhotoScope(scope))
    return backgroundPhotos.pick(owner, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
      const result = await dialog.showOpenDialog(mainWindow, { title: tr('대화 배경 사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
  })
  handle('prepare-background-photo', (id, bytes) => backgroundPhotos.prepare(backgroundPhotoId(id), bytes))
  handle('release-background-photo', id => backgroundPhotos.release(backgroundPhotoId(id)), true)
  // B323-a·b: a picture or a video the window chose itself, shown from here instead of a blob: copy.
  handle('hold-local-preview', bytes => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return localPreviews.hold(bytes)
  })
  handle('release-local-preview', url => { localPreviews.release(url) }, true)
  // F5: a press the window saw lost (tap-recorder.ts), written with what main saw of it.
  handle('record-lost-tap', lost => { recordLostTap(lost) }, true)
  // #293: one swipe's end, as the window saw it (swipe-diagnostics.ts).
  handle('record-swipe', swipe => { recordSwipe(swipe) }, true)
  handle('background-photo-url', (scope, id) => backgroundPhotos.url(backgroundPhotoOwner(backgroundPhotoScope(scope)), backgroundPhotoId(id)))
  handle('release-background-photo-url', token => backgroundPhotos.revoke(backgroundPhotoId(token)), true)
  handle('chat-background', (uid, chatId) => accounts.requireActive(identifier(uid)).chatBackground(identifier(chatId)))
  handle('background-storage', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).backgroundStorage.list()
  })
  handle('remove-stored-background', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const accountUid = identifier(uid), removal = backgroundStorageRemoval(raw), account = accounts.requireActive(accountUid)
    try {
      const background = await account.backgroundStorage.remove(removal)
      if (accounts.active === account && !screenLocked) emit({ type: 'chat-background-changed', accountUid, chatId: removal.chatId, background })
    } finally { backgroundPhotos.revokeOwner(JSON.stringify([accountUid, removal.chatId])) }
  })
  handle('save-chat-background', async (uid, chatId, edit) => {
    const accountUid = identifier(uid), id = identifier(chatId)
    const account = accounts.requireActive(accountUid)
    const update = chatBackgroundEdit(edit)
    const photo = update.value?.preset === 'photo' ? backgroundPhotos.forSave(backgroundPhotoOwner({ kind: 'chat', accountUid, chatId: id }), update.value.photoId) : undefined
    try {
      const background = await account.chatBackground(id, update, photo)
      if (accounts.active === account && !screenLocked) emit({ type: 'chat-background-changed', accountUid, chatId: id, background })
      return background
    } finally { photo?.fill(0) }
  })
  // 1-07 release review ③: the box of an account no longer active (another account chosen, a notification of another one
  // pressed) still cancels that account's forward.
  handle('cancel-channel-forward', (uid, id) => accounts.get(identifier(uid))?.cancelChannelForward(identifier(id)) ?? false)
  handle('channel-forward-targets', (uid, raw) => accounts.requireActive(identifier(uid)).channelForwardTargets(channelShareRequest(raw)))
  handle('channel-post-share-on', uid => accounts.requireActive(identifier(uid)).channelPostShareOn())
  handle('show-post-cards', (uid, raw) => { const cards = shownPostCards(raw); if (accounts.active?.profile.uid === identifier(uid)) accounts.active.postCards.show(cards) })
  handle('channel-forward-media-on', uid => accounts.requireActive(identifier(uid)).channelForwardMediaOn())
  handle('forward-channel-post-link', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardChannelPostLink(channelPostForwardRequest(raw))
  })
  handle('forward-targets', (uid, source) => accounts.requireActive(identifier(uid)).forwardTargets(forwardSource(source)))
  handle('forward-text', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardText(forwardRequest(request))
  })
  handle('forward-media', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardMedia(forwardRequest(request))
  })
  handle('forward-batch', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardBatch(forwardBatchRequest(request))
  })
  // F-forward: the forward waiting in a chat's field (session.ts setForwardDraft · sendForwardDraft).
  handle('set-forward-draft', (uid, chatId, sources) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).setForwardDraft(identifier(chatId), sources)
  })
  handle('forward-draft', (uid, chatId) => accounts.requireActive(identifier(uid)).forwardDraft(identifier(chatId)))
  // Self-review ≈12-31 F4: a box left over the lock screen changes nothing until the unlock, as set · move · send.
  handle('set-forward-draft-drop', (uid, chatId, drop) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).setForwardDraftDrop(identifier(chatId), forwardDrop(drop))
  })
  handle('clear-forward-draft', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).clearForwardDraft(identifier(chatId))
  })
  handle('move-forward-draft', (uid, from, to) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).moveForwardDraft(identifier(from), identifier(to))
  })
  handle('forward-draft-targets', (uid, chatId) => accounts.requireActive(identifier(uid)).forwardDraftTargets(identifier(chatId)))
  // F-forward «검토 정함 4»: the options box's preview and its picture key, let go when the box closes.
  handle('forward-draft-preview', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardDraftPreview(identifier(chatId))
  })
  handle('close-forward-draft-preview', (uid, chatId) => accounts.requireActive(identifier(uid)).closeForwardDraftPreview(identifier(chatId)))
  handle('send-forward-draft', (uid, chatId, operationId, targets, silent, comment) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    if (targets !== undefined && (!Array.isArray(targets) || !targets.length || targets.length > maxForwardTargets)) throw new Error(tr('전달할 대화를 {0}개 이내로 선택해 주세요.', [maxForwardTargets]))
    const chosen = targets === undefined ? undefined : [...new Set((targets as unknown[]).map(identifier))]
    return accounts.requireActive(identifier(uid)).sendForwardDraft(identifier(chatId), identifier(operationId), chosen, silent === true, forwardComment(comment).comment)
  })
  // A message of an open inquiry room, forwarded into chats: the same queue, with the room as the source.
  handle('inquiry-forward-targets', (uid, source) => accounts.requireActive(identifier(uid)).inquiryForwardTargets(forwardSource(source)))
  handle('forward-inquiry-text', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardInquiryText(forwardRequest(request))
  })
  handle('forward-inquiry-media', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardInquiryMedia(forwardRequest(request))
  })
  // The rooms a forward may go into, and the send itself: a room receives messages, it does not queue them.
  handle('send-inquiry-sticker', (uid, raw, stickerId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).sendInquirySticker(inquiryStickerRequest(raw), identifier(stickerId))
  })
  handle('send-inquiry-pack-sticker', (uid, raw, setId, itemId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).sendInquiryPackSticker(inquiryStickerRequest(raw), identifier(setId), identifier(itemId))
  })
  handle('hide-inquiry-messages', (uid, inquiryId, messageIds) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!Array.isArray(messageIds)) throw new Error(tr('삭제할 메시지를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).hideInquiryMessages(inquiryIdentifier(inquiryId), [...new Set(messageIds.map(identifier))])
  })
  handle('inquiry-forward-rooms', (uid, source) => accounts.requireActive(identifier(uid)).inquiryForwardRooms(forwardSource(source)))
  handle('forward-to-inquiries', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardToInquiries(inquiryForwardRequest(request))
  })
  handle('forward-inquiry-batch', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    return accounts.requireActive(identifier(uid)).forwardInquiryBatch(forwardBatchRequest(request))
  })
  handle('cancel-forward', (uid, id) => accounts.requireActive(identifier(uid)).cancelForward(identifier(id)))
  handle('set-dialog-pin', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 고정을 변경해 주세요.'))
    const pins = accounts.requireActive(identifier(uid)).dialogPins, asked = dialogPinRequest(request)
    return pins.set(asked).then(() => pins.outcome(asked))
  })
  handle('set-dialog-pin-order', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 고정을 변경해 주세요.'))
    return accounts.requireActive(identifier(uid)).dialogPins.reorder(dialogPinOrderRequest(request))
  })
  handle('check-dialog-pin', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 고정 상태를 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).dialogPins.check(identifier(chatId))
  })
  handle('set-manual-unread', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 읽음 표시를 변경해 주세요.'))
    const marks = accounts.requireActive(identifier(uid)).manualUnread, asked = manualUnreadRequest(request)
    return marks.set(asked).then(() => marks.outcome(asked))
  })
  handle('check-manual-unread', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 읽음 상태를 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).manualUnread.check(identifier(chatId))
  })
  handle('auth-sign-in', code => authentication.signIn(code))
  handle('auth-sign-in-apple', displayName => authentication.signInWithApple(displayName))
  handle('auth-sign-in-google', displayName => authentication.signInWithGoogle(displayName))
  handle('auth-qr-start', () => authentication.signInWithQr())
  handle('auth-qr-stop', () => authentication.stopQr())
  handle('auth-cancel', () => authentication.cancel())
  handle('auth-password', password => authentication.submitPassword(password))
  handle('auth-password-reset', () => authentication.requestPasswordReset())
  handle('auth-retry-proof', () => authentication.retrySecurityCheck())
  handle('auth-restore', uid => authentication.restore(identifier(uid)))
  // Review 12-22 23:5x ⑦: the videos an account picked for a post go with it.
  handle('auth-sign-out', uid => { const id = uid === undefined ? accounts.active?.profile.uid ?? '' : identifier(uid); channelPostVideoInputs.releaseAll(id); return authentication.signOut(id) })
  handle('auth-add-account', () => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    authentication.beginAdd()
  })
  handle('auth-cancel-add', () => authentication.cancelAdd())
  handle('switch-account', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    windowToAccount(identifier(uid))
    // SR14 #3: the account that came looks at once whether the window reads (updatePresence asks only when idle changes).
    for (const session of accounts.all) session.readingActivityChanged()
  })
  handle('app-lock-unlock', async raw => {
    const lock = requireAppLock(), passcode = passcodeInput(raw)
    if (!lock.locked) return 'correct'
    const key = requireLocalKey(), result = await unlockBoth(lock, key, passcode)
    if (result === 'sealed') {
      updateScreenProtection()
      throw new Error(tr('이 암호로는 로컬 데이터가 열리지 않아요. 암호를 바꾼 적이 있으면 바꾸기 전 암호를 넣어 보세요. 그래도 안 되면 로그아웃한 뒤 다시 로그인해 주세요.'))
    }
    if (result === 'correct') {
      touchPrompt.cancel()
      // A passcode set before the data was encrypted wraps the key the first time it is entered (Domain::setPasscode).
      if (!key.protectedByPasscode) await key.protect(passcode).catch(() => {})
      // B193: the accounts start before the unlocked screen is drawn, so its first frame already says «connecting».
      startAccounts(); updateScreenProtection(); checkAutoLock()
    }
    return result
  })
  handle('app-lock-system-unlock', async () => {
    const lock = requireAppLock()
    if (!lock.locked || !touchIdAvailable || !lock.systemUnlockAllowed) return 'no'
    const result = await touchPrompt.ask(tr('잠금 해제'))
    if (result === 'yes' && lock.locked) { lock.unlockBySystem(); updateScreenProtection(); checkAutoLock() }
    return result
  })
  // #1166: asked again by a screen while the app is open; nothing of the lock changes.
  handle('app-lock-system-check', async () => {
    const lock = requireAppLock()
    if (lock.locked || !lock.enabled || !touchIdAvailable || !lock.systemUnlockAllowed) return false
    return await touchPrompt.ask(tr('잠금 해제')) === 'yes' && !lock.locked
  })
  // The lock screen's own window is not that screen's to take.
  handle('app-lock-system-check-end', () => { if (!requireAppLock().locked) touchPrompt.cancel() })
  handle('app-lock-lock', () => { lockApp() })
  handle('app-lock-check', raw => {
    const lock = requireAppLock()
    if (lock.locked || !lock.enabled) throw new Error(tr('앱 잠금 상태를 다시 확인해 주세요.'))
    return lock.check(passcodeInput(raw))
  })
  handle('app-lock-wait', () => requireAppLock().waitLeft)
  handle('app-lock-create', async raw => {
    const lock = requireAppLock(), passcode = passcodeInput(raw)
    if (lock.locked || !passcode) throw new Error(tr('암호를 입력해 주세요.'))
    await createBoth(lock, requireLocalKey(), passcode, touchIdAvailable)
    void publish(); checkAutoLock()
  })
  handle('app-lock-change', async raw => {
    const lock = requireAppLock(), passcode = passcodeInput(raw)
    if (lock.locked || !lock.enabled || !passcode) throw new Error(tr('암호를 입력해 주세요.'))
    const result = await changeBoth(lock, requireLocalKey(), passcode)
    void publish()
    return result
  })
  handle('app-lock-remove', async () => {
    const lock = requireAppLock()
    if (lock.locked) throw new Error(tr('잠금을 먼저 해제해 주세요.'))
    await requireLocalKey().protect(null)
    await lock.remove(); cancelAutoLock(); void publish()
  })
  handle('app-lock-auto', async seconds => {
    const lock = requireAppLock()
    if (lock.locked || !lock.enabled) throw new Error(tr('앱 잠금 상태를 다시 확인해 주세요.'))
    await lock.setAutoLock(autoLockValue(seconds)); cancelAutoLock(); checkAutoLock(); void publish()
  })
  handle('app-lock-system', async enabled => {
    const lock = requireAppLock()
    if (typeof enabled !== 'boolean' || lock.locked || !lock.enabled) throw new Error(tr('앱 잠금 상태를 다시 확인해 주세요.'))
    await lock.setSystemUnlock(enabled); void publish()
  })
  // PasscodeLockWidget log out: a forgotten passcode is replaced by signing in again.
  handle('app-lock-sign-out', async () => {
    const lock = requireAppLock()
    if (!lock.enabled) throw new Error(tr('앱 잠금이 꺼져 있습니다.'))
    touchPrompt.cancel()
    await authentication.signOutAll()
    // #579: no code is left to be shown to whoever signed out here without the passcode.
    await credentialVault.dropShown(() => true).catch(() => {})
    const key = requireLocalKey()
    if (key.ready) await key.protect(null)
    else { await accounts.flush().catch(() => {}); await replaceLocalData() }
    await lock.remove(); cancelAutoLock(); startAccounts(); updateScreenProtection()
  })
  handle('auth-create-account', (userId, displayName) => authentication.createAccount(userId, displayName))
  handle('refresh-profile', uid => accounts.requireActive(identifier(uid)).selfProfile.refresh())
  handle('refresh-contacts', uid => accounts.requireActive(identifier(uid)).contacts.refresh())
  handle('send-story-reply', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyReplyDraft.send(storyReplySendRequest(raw))
  })
  handle('save-story-reply-text', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyReplyDraft.saveText(storyReplyTextWrite(raw))
  })
  handle('refresh-story-reply-draft', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyReplyDraft.refresh()
  })
  handle('prepare-story-reply-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyReplyDraft.prepare(storyReplyDraftPrepare(raw))
  })
  handle('story-reply-draft-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyReplyDraft.action(storyReplyDraftAction(raw))
  })
  handle('refresh-story-hidden-change', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyHiddenChange.refresh()
  })
  handle('prepare-story-hidden-change', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyHiddenChange.prepare(storyHiddenChangePrepare(raw))
  })
  handle('story-hidden-change-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyHiddenChange.action(storyHiddenChangeAction(raw))
  })
  handle('refresh-story-privacy-move', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyPrivacyMove.refresh()
  })
  handle('prepare-story-privacy-move', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyPrivacyMove.prepare(storyPrivacyMovePrepare(raw))
  })
  handle('story-privacy-move-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyPrivacyMove.action(storyPrivacyMoveAction(raw))
  })
  handle('refresh-story-removal', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyRemoval.refresh()
  })
  handle('prepare-story-removal', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyRemoval.prepare(storyRemovalPrepare(raw))
  })
  handle('story-removal-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyRemoval.action(storyRemovalAction(raw))
  })
  handle('change-notes', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).changeNotes(noteChange(raw))
  })
  handle('show-note-trash', (uid, requestId, open) => { if (!screenLocked) accounts.requireActive(identifier(uid)).spaceNotes.showTrash(identifier(requestId), open === true) })
  handle('read-note-text', (uid, noteId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).spaceNotes.noteText(identifier(noteId))
  })
  handle('refresh-story-caption-save', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyCaptionSave.refresh()
  })
  handle('prepare-story-caption-save', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyCaptionSave.prepare(storyCaptionSavePrepare(raw))
  })
  handle('story-caption-save-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyCaptionSave.action(storyCaptionSaveAction(raw))
  })
  // #360: also under the lock, while the window is closing, and for the account just left (its editor closes after the switch).
  handle('save-space-note-text', (uid, noteId) => noteAccount(uid).noteTextSaves.save(identifier(noteId)), true)
  handle('stop-space-note-text', (uid, noteId) => noteAccount(uid).noteTextSaves.stop(identifier(noteId)))
  handle('refresh-note-creation', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).noteCreation.refresh()
  })
  handle('prepare-note-creation', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).noteCreation.prepare(noteCreationPrepare(raw))
  })
  handle('note-creation-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).noteCreation.action(noteCreationAction(raw))
  })
  handle('refresh-story-publication', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyPublication.refresh()
  })
  handle('prepare-story-publication', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyPublication.prepare(storyPublicationPrepare(raw))
  })
  handle('story-publication-action', async(uid,raw)=>{
    if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),action=storyPublicationAction(raw)
    storySavedAudio.clear()
    try{return await account.storyPublication.action(action)}finally{storySavedAudio.clear()}
  })
  handle('read-story-composer-audio',async(uid,raw)=>{
    if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),value=await account.readStoryComposerAudio(storyComposerDraftTarget(raw))
    if(screenLocked || accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'));return value
  })
  handle('save-story-composer-audio',async(uid,raw)=>{
    if(screenLocked)throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const request=storyComposerAudioWrite(raw),account=accounts.requireActive(identifier(uid)),base=await account.storyComposerPhotoPreparation({id:request.id,draftRevision:request.draftRevision})
    const owner={...base,key:`audio:${base.key}`,validate:()=>{if(screenLocked || accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'));base.validate()}}
    storySavedAudio.clear();owner.validate();const bytes=request.sourceId?storyAudioInputs.forSave(owner,request.sourceId):undefined
    try{owner.validate();const value=await account.saveStoryComposerAudio(request,bytes);owner.validate();if(request.sourceId)storyAudioInputs.release(request.sourceId);return value}finally{storySavedAudio.clear();bytes?.fill(0)}
  })
  handle('pick-story-composer-audio', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), target = storyComposerPhotoTarget(raw)
    const base = await account.storyComposerPhotoPreparation(target)
    const owner = { ...base,key:`audio:${base.key}`,validate:() => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.'));base.validate() } }
    let selected: import('../shared/story-composer-audio').StoryAudioCandidate | null = null
    try {
      selected = await storyAudioInputs.pick(owner,async () => {
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
        const result = await dialog.showOpenDialog(mainWindow,{ title:tr('스토리 오디오 입력 검토'),properties:['openFile'],filters:[{ name:tr('기본 PCM WAV'),extensions:['wav'] }] })
        return result.canceled ? null : result.filePaths[0] ?? null
      })
      if (selected) { await account.storyComposerPhotoPreparation(target);owner.validate() }
      return selected
    } catch (error) { if (selected) storyAudioInputs.release(selected.id);throw error }
  })
  handle('preview-story-composer-audio', async (uid,raw) => {
    if(screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),source=storyAudioSource(raw),base=await account.storyComposerPhotoPreparation({id:source.id,draftRevision:source.draftRevision})
    const owner={...base,key:`audio:${base.key}`,validate:()=>{if(screenLocked || accounts.active!==account) throw new Error(tr('계정이 변경되었습니다.'));base.validate()}}
    return storyAudioInputs.preview(owner,source.sourceId)
  })
  handle('confirm-story-composer-audio', async (uid,raw) => {
    if(screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),request=storyAudioConfirm(raw),base=await account.storyComposerPhotoPreparation({id:request.id,draftRevision:request.draftRevision})
    const owner={...base,key:`audio:${base.key}`,validate:()=>{if(screenLocked || accounts.active!==account) throw new Error(tr('계정이 변경되었습니다.'));base.validate()}}
    return storyAudioInputs.confirm(owner,request)
  })
  handle('release-story-composer-audio', id => storyAudioInputs.release(backgroundPhotoId(id)),true)
  handle('pick-story-composer-video', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), target = storyComposerPhotoTarget(raw)
    const base = await account.storyComposerPhotoPreparation(target)
    const owner = { ...base, key: `video:${base.key}`, validate: () => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')); base.validate() } }
    let selected: import('../shared/story-composer-video').StoryVideoCandidate | null = null
    try {
      selected = await storyVideoInputs.pick(owner, async () => {
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
        const result = await dialog.showOpenDialog(mainWindow, { title: tr('스토리 영상 입력 검토'), properties: ['openFile'], filters: [{ name: tr('기본 MP4'), extensions: ['mp4', 'm4v'] }] })
        return result.canceled ? null : result.filePaths[0] ?? null
      })
      if (selected) { await account.storyComposerPhotoPreparation(target); owner.validate() }
      return selected
    } catch (error) { if (selected) storyVideoInputs.release(selected.id); throw error }
  })
  handle('preview-story-composer-video', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), source = storyVideoSource(raw)
    const base = await account.storyComposerPhotoPreparation({ id: source.id, draftRevision: source.draftRevision })
    const owner = { ...base, key: `video:${base.key}`, validate: () => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')); base.validate() } }
    return storyVideoInputs.preview(owner, source.sourceId)
  })
  handle('prepare-story-video-poster', async (uid, raw, bytes) => {
    try {
      if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
      const account = accounts.requireActive(identifier(uid)), request = storyVideoPosterRequest(raw)
      const base = await account.storyComposerPhotoPreparation({ id: request.id, draftRevision: request.draftRevision })
      const owner = { ...base, key: `video:${base.key}`, validate: () => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')); base.validate() } }
      return storyVideoInputs.preparePoster(owner, request, bytes)
    } finally { if (bytes instanceof Uint8Array) bytes.fill(0) }
  })
  handle('release-story-composer-video', id => storyVideoInputs.release(backgroundPhotoId(id)), true)
  handle('check-story-video-publication', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), request = storyVideoObservationRequest(raw)
    const active = (): void => { if (screenLocked || shutdown !== 'running' || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')) }
    const value = await account.storyVideoUpload.check(request,active); active(); return value
  })
  handle('publish-story-video-publication', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), request = storyVideoPublishRequest(raw)
    const active = (): void => { if (screenLocked || shutdown !== 'running' || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')) }
    storySavedAudio.clear();storySavedVideos.clear()
    try { const value = await account.storyVideoUpload.commit(request,active); active(); return value }
    finally { storySavedAudio.clear();storySavedVideos.clear() }
  })
  handle('upload-story-video-publication', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), request = storyVideoUploadRequest(raw)
    const active = (): void => { if (screenLocked || shutdown !== 'running' || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')) }
    storySavedAudio.clear()
    try{const value = await account.storyVideoUpload.upload(request,active); active(); return value}finally{storySavedAudio.clear()}
  })
  handle('pause-story-video-upload', uid => accounts.requireActive(identifier(uid)).storyVideoUpload.pause(), true)
  handle('read-story-video-publication', async uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), value = await account.storyVideoPublicationState({ kind: 'story-video-publication-read' })
    if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.'))
    return value
  })
  handle('prepare-story-video-publication', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), request = storyVideoPublicationPrepare(raw)
    const value = await account.storyVideoPublicationState({ kind: 'story-video-publication-prepare', request })
    if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.'))
    return value
  })
  handle('dismiss-story-video-publication', async (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account=accounts.requireActive(identifier(uid)),key=backgroundPhotoId(id)
    storySavedAudio.clear()
    try{const value=await account.storyVideoPublicationState({kind:'story-video-publication-dismiss',id:key});if(screenLocked || accounts.active!==account)throw new Error(tr('계정이 변경되었습니다.'));return value}finally{storySavedAudio.clear()}
  })
  handle('read-story-composer-video', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), value = await account.readStoryComposerVideo(storyComposerDraftTarget(raw))
    if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.'))
    return value
  })
  handle('save-story-composer-video', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const request = storyComposerVideoWrite(raw), account = accounts.requireActive(identifier(uid))
    storySavedVideos.clear()
    const base = await account.storyComposerPhotoPreparation({ id: request.id, draftRevision: request.draftRevision })
    const owner = { ...base, key: `video:${base.key}`, validate: () => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')); base.validate() } }
    owner.validate()
    const pair = request.media ? storyVideoInputs.forSave(owner, request.media.sourceId, request.media.posterId) : undefined
    try {
      owner.validate(); const value = await account.saveStoryComposerVideo(request, pair); owner.validate()
      if (request.media) storyVideoInputs.release(request.media.sourceId)
      return value
    } finally { storySavedVideos.clear(); pair?.video.fill(0); pair?.poster.fill(0) }
  })
  handle('read-story-composer-photo', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readStoryComposerPhoto(storyComposerDraftTarget(raw))
  })
  handle('pick-story-composer-photo', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const accountUid = identifier(uid), target = storyComposerPhotoTarget(raw), account = accounts.requireActive(accountUid)
    const base = await account.storyComposerPhotoPreparation(target)
    const owner = { ...base, validate: () => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')); base.validate() } }
    let selected: { id: string; bytes: Uint8Array } | null = null
    try {
      selected = await backgroundPhotos.pick(owner, async () => {
        if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
        const result = await dialog.showOpenDialog(mainWindow, { title: tr('새 스토리 사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
        return result.canceled ? null : result.filePaths[0] ?? null
      })
      if (selected) { await account.storyComposerPhotoPreparation(target); owner.validate() }
      return selected
    } catch (error) { if (selected) { selected.bytes.fill(0); backgroundPhotos.release(selected.id) } throw error }
  })
  handle('save-story-composer-photo', async (uid, raw, input, thumbnail) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const request = storyComposerPhotoWrite(raw), account = accounts.requireActive(identifier(uid))
    const base = await account.storyComposerPhotoPreparation({ id: request.id, draftRevision: request.draftRevision })
    const owner = { ...base, validate: () => { if (screenLocked || accounts.active !== account) throw new Error(tr('계정이 변경되었습니다.')); base.validate() } }
    owner.validate()
    if (request.sourceId === null) {
      if (input !== undefined || thumbnail !== undefined) throw new Error(tr('사진 비우기 요청을 확인해 주세요.'))
      return account.saveStoryComposerPhoto(request)
    }
    let bytes: Uint8Array | undefined
    try {
      const pair = storyComposerPhotoPair(input, thumbnail)
      backgroundPhotos.prepare(request.sourceId, pair.full)
      bytes = backgroundPhotos.forSave(owner, request.sourceId)
      if (!bytes) throw new Error(tr('사진을 다시 선택해 주세요.'))
      return await account.saveStoryComposerPhoto(request, bytes, pair.thumbnail)
    } finally { bytes?.fill(0); if (input instanceof Uint8Array) input.fill(0); if (thumbnail instanceof Uint8Array) thumbnail.fill(0); backgroundPhotos.release(request.sourceId) }
  })
  // A draft is opened before it is written, the way the post, comment and edit drafts are.
  handle('read-story-composer-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readStoryComposerDraft(storyComposerDraftTarget(raw))
  })
  handle('save-story-composer-draft', (uid, raw) => {
    const account = accounts.requireActive(identifier(uid)), request = storyComposerDraftWrite(raw)
    if (request.draft === null) { storySavedAudio.clear();storySavedVideos.clear() }
    const result = account.saveStoryComposerDraft(request)
    return request.draft === null ? result.finally(() => { storySavedAudio.clear();storySavedVideos.clear() }) : result
  }, true)
  handle('read-note-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readNoteDraft(noteDraftTarget(raw))
  })
  handle('open-note-draft', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).openNoteDraft()
  })
  handle('save-note-draft', (uid, raw) => accounts.requireActive(identifier(uid)).saveNoteDraft(noteDraftWrite(raw)), true)
  handle('search-note-page', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).spaceNotes.search(notePageSearch(raw))
  })
  handle('open-own-story-audio', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).ownStories.loadAudio(ownStoryAudioRequest(raw))
  })
  handle('close-own-story-audio', (uid, id) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.ownStories.audio.dismiss(identifier(id))
  })
  handle('open-own-story-video', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).ownStories.loadVideo(ownStoryVideoRequest(raw))
  })
  handle('close-own-story-video', (uid, id) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.ownStories.video.dismiss(identifier(id))
  })
  handle('open-own-story-photo', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).ownStories.loadPhoto(ownStoryPhotoRequest(raw))
  })
  handle('close-own-story-photo', (uid, id) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.ownStories.photo.dismiss(identifier(id))
  })
  // B408 S2: anyone's stories this account may see — its feed first, else getMorsePeerStories (peer-stories.ts).
  handle('open-peer-stories', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).peerStories.open(raw)
  })
  handle('close-peer-stories', (uid, id) => accounts.requireActive(identifier(uid)).peerStories.close(identifier(id)), true)
  handle('peer-story-seen', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).peerStories.seen(raw)
  })
  handle('read-peer-story-reaction', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).peerStories.reaction(raw)
  })
  handle('set-peer-story-reaction', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).peerStories.react(raw)
  })
  handle('open-peer-story-link', (uid, raw) => {
    if (screenLocked || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || !mainWindow.isFocused()) throw new Error(tr('현재 스토리 창에서 전체 웹 주소를 확인해 주세요.'))
    return openLink(accounts.requireActive(identifier(uid)).peerStories.link(raw))
  })
  // One story's media at a time: opening one lets go of the others.
  handle('open-peer-story-photo', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const active = accounts.requireActive(identifier(uid))
    active.peerStoryVideo.pause(); active.peerStoryPhotoAudio.pause()
    return active.peerStoryPhoto.open(raw)
  })
  handle('close-peer-story-photo', (uid, id) => accounts.requireActive(identifier(uid)).peerStoryPhoto.dismiss(identifier(id)), true)
  handle('open-peer-story-video', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const active = accounts.requireActive(identifier(uid))
    active.peerStoryPhoto.pause(); active.peerStoryPhotoAudio.pause()
    return active.peerStoryVideo.open(raw)
  })
  handle('close-peer-story-video', (uid, id) => accounts.requireActive(identifier(uid)).peerStoryVideo.dismiss(identifier(id)), true)
  handle('open-peer-story-photo-audio', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const active = accounts.requireActive(identifier(uid))
    active.peerStoryPhoto.pause(); active.peerStoryVideo.pause()
    return active.peerStoryPhotoAudio.open(raw)
  })
  handle('close-peer-story-photo-audio', (uid, id) => accounts.requireActive(identifier(uid)).peerStoryPhotoAudio.dismiss(identifier(id)), true)
  // Media::Stories::Controller::preloadNext reads the stories around the one on screen before they are
  // opened. These do that fetch: nothing on screen is replaced, and what is read waits in the account's
  // cache for the moment the viewer moves on.
  handle('preload-peer-story-photo', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).peerStoryPhoto.preload(raw)
  })
  handle('preload-peer-story-video', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).peerStoryVideo.preload(raw)
  })
  handle('open-own-stories', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).ownStories.open(ownStoriesRequest(raw))
  })
  handle('page-own-stories', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).ownStories.page(ownStoriesPageRequest(raw))
  })
  handle('close-own-stories', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.ownStories.dismiss(identifier(requestId))
  })
  handle('open-story-caption-link', (uid, raw) => {
    if (screenLocked || !mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible() || !mainWindow.isFocused()) throw new Error(tr('현재 스토리 창에서 웹 링크를 선택해 주세요.'))
    const request = storyCaptionLinkRequest(raw), active = accounts.requireActive(identifier(uid))
    const url = active.ownStories.captionLinkSource(request)
    return openLink(url)
  })
  handle('select-own-story', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).ownStories.select(ownStorySelection(raw))
  })
  handle('open-space-notes', (uid, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).spaceNotes.open(identifier(requestId))
  })
  handle('space-notes-preview', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).spaceNotes.listPreview()
  })
  handle('close-space-notes', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.spaceNotes.dismiss(identifier(requestId))
  })
  handle('rebase-note-edit-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).noteEditComparison.rebase(noteEditRebaseRequest(raw))
  })
  handle('compare-note-edit-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).noteEditComparison.compare(noteEditComparisonRequest(raw))
  })
  handle('close-note-edit-comparison', (uid, id) => accounts.requireActive(identifier(uid)).noteEditComparison.dismiss(identifier(id)), true)
  handle('read-story-view-records', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyViewRecords.read(storyViewRecordsRequest(raw))
  })
  handle('close-story-view-records', (uid, id) => accounts.requireActive(identifier(uid)).storyViewRecords.dismiss(identifier(id)), true)
  handle('story-viewers', (uid, id, open) => accounts.requireActive(identifier(uid)).storyViewRecords.viewers(identifier(id), open === true), true)
  handle('read-story-hidden-audience', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).storyHiddenAudience.read(storyHiddenAudienceRequest(raw))
  })
  handle('close-story-hidden-audience', (uid, id) => accounts.requireActive(identifier(uid)).storyHiddenAudience.dismiss(identifier(id)), true)
  handle('start-story-caption-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).startStoryCaptionDraft(storyCaptionDraftStart(raw))
  })
  handle('read-story-caption-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readStoryCaptionDraft(storyCaptionDraftTarget(raw))
  })
  handle('save-story-caption-draft', (uid, raw) => accounts.requireActive(identifier(uid)).saveStoryCaptionDraft(storyCaptionDraftWrite(raw)), true)
  handle('start-note-edit-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).startNoteEditDraft(noteEditDraftStart(raw))
  }, true)
  handle('read-note-edit-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readNoteEditDraft(noteEditDraftTarget(raw))
  })
  handle('carry-new-note', (uid, raw) => noteAccount(uid).carryNewNote(noteEditDraftCarry(raw)), true)
  handle('save-note-edit-draft', (uid, raw) => noteAccount(uid).saveNoteEditDraft(noteEditDraftWrite(raw)), true)
  handle('set-space-note-pin', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).spaceNotes.pin.save(notePinRequest(raw))
  })
  handle('select-space-note', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).spaceNotes.select(spaceNoteSelection(raw))
  })
  // A window shown while the screen still counts as locked (waking from sleep, unlocking the Mac) is taken as asked:
  // ChannelsSession reads nothing while locked and starts once unlocked. Refusing it left the open channel loading.
  handle('channels-visible', (uid, visible, resting) => {
    if (typeof visible !== 'boolean' || typeof resting !== 'boolean' || (visible && resting)) throw new Error(tr('채널 화면과 잠금 상태를 확인해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.setVisible(visible, resting)
  })
  handle('open-channel-photo-clear', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.openPhotoClear(channelPhotoClear(raw))
  })
  handle('clear-channel-photo', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.photoClear.save(channelPhotoClear(raw))
  })
  handle('close-channel-photo-clear', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.closePhotoClear(identifier(requestId))
  })
  handle('open-channel-name', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.openName(channelNameEdit(raw))
  })
  handle('save-channel-name', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.nameEditor.save(channelNameEdit(raw))
  })
  handle('close-channel-name', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.closeName(identifier(requestId))
  })
  handle('open-channel-tags', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const channels = accounts.requireActive(identifier(uid)).channels, request = channelTagsEdit(raw)
    channels.openTags(request)
  })
  handle('save-channel-tags', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.tagsEditor.save(channelTagsEdit(raw))
  })
  handle('close-channel-tags', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.closeTags(identifier(requestId))
  })
  handle('open-channel-introduction', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const channels = accounts.requireActive(identifier(uid)).channels, request = channelIntroductionEdit(raw)
    channels.openIntroduction(request)
  })
  handle('save-channel-introduction', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.introduction.save(channelIntroductionEdit(raw))
  })
  handle('close-channel-introduction', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.closeIntroduction(identifier(requestId))
  })
  handle('discussion-leave-work', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).discussionLeaveWork(channelDiscussionNavigation(raw))
  })
  // A discussion room deleted from the chat list is left, the way iOS deletes one for me.
  handle('discussion-row-departure', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).discussionRowDeparture(identifier(chatId))
  })
  handle('resolve-discussion-departure', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).resolveDiscussionDeparture(channelDiscussionNavigation(raw))
  })
  handle('resolve-channel-discussion', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).resolveChannelDiscussion(channelDiscussionNavigation(raw))
  })
  handle('open-channel-admin-appointment', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.openAdminAppointment(channelAdminAppointment(raw))
  })
  handle('appoint-channel-admin', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.adminAppointment.save(channelAdminAppointment(raw))
  })
  handle('close-channel-admin-appointment', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.closeAdminAppointment(identifier(requestId))
  })
  handle('open-channel-admin-removal', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.openAdminRemoval(channelAdminRemoval(raw))
  })
  handle('remove-channel-admin', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.adminRemoval.save(channelAdminRemoval(raw))
  })
  handle('close-channel-admin-removal', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.closeAdminRemoval(identifier(requestId))
  })
  handle('open-channel-admin-permissions', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.openAdminPermissions(channelAdminPermissionsEdit(raw))
  })
  handle('save-channel-admin-permissions', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.adminPermissions.save(channelAdminPermissionsEdit(raw))
  })
  handle('close-channel-admin-permissions', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.closeAdminPermissions(identifier(requestId))
  })
  handle('open-channel-admins', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.admins.open(channelAdminsSelection(raw))
  })
  handle('close-channel-admins', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.admins.dismiss(identifier(requestId))
  })
  handle('inquiry-mutes', (uid, ids) => { mutedInquiryRows.set(identifier(uid), new Set(inquiryMuteIds(ids))) })
  handle('inquiry-archive-state', (uid, ids) => { putAwayInquiryRows.set(identifier(uid), new Set(inquiryMuteIds(ids))); void publish() })
  handle('open-channel-subscribers', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.subscribers.open(channelSubscribersSelection(raw))
  })
  // Decide-73 A1: the next page of an owner's subscribers.
  handle('more-channel-subscribers', (uid, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.subscribers.more(identifier(requestId))
  })
  handle('close-channel-subscribers', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.subscribers.dismiss(identifier(requestId))
  })
  handle('open-channel-join-requests', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.joinRequests.open(channelJoinRequestsSelection(raw))
  })
  handle('close-channel-join-requests', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.joinRequests.dismiss(identifier(requestId))
  })
  handle('open-public-preview-photos', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelPublicPreview.openPhotos(publicChannelPhotosRequest(raw))
  })
  handle('close-public-preview-photos', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channelPublicPreview.dismissPhotos(identifier(requestId))
  })
  // Telegram's «Copy Image» / «Copy» (PhotoMedia::setToClipboard): the picture the window shows, as a PNG it drew,
  // goes on the system clipboard as an image.
  handle('clipboard-mark', () => clipboardMark())
  handle('copy-image', async (png, since) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!(png instanceof Uint8Array) || !png.byteLength || png.byteLength > 64 * 1024 * 1024) throw new Error(tr('이미지를 복사하지 못했습니다.'))
    // Only a picture that decodes goes on the clipboard.
    if (nativeImage.createFromBuffer(Buffer.from(png.buffer, png.byteOffset, png.byteLength)).isEmpty()) throw new Error(tr('이미지를 복사하지 못했습니다.'))
    if (since !== undefined && since !== await clipboardMark()) return false
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })])
    return true
  })
  handle('copy-listed-channel-share-text', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const text = accounts.requireActive(identifier(uid)).channels.shareText(channelShareRequest(raw))
    clipboard.writeText(text)
  })
  handle('copy-listed-channel-link', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const url = accounts.requireActive(identifier(uid)).channels.shareLink(channelShareRequest(raw))
    clipboard.writeText(url)
  })
  handle('copy-public-channel-share-text', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const text = accounts.requireActive(identifier(uid)).channelPublicPreview.shareText(channelShareRequest(raw))
    clipboard.writeText(text)
  })
  handle('copy-public-channel-link', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const url = accounts.requireActive(identifier(uid)).channelPublicPreview.shareLink(channelShareRequest(raw))
    clipboard.writeText(url)
  })
  handle('open-public-preview-membership', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelPublicPreview.membership.open(channelMembershipRequest(raw))
  })
  handle('close-public-preview-membership', (uid, requestId) => {
    accounts.requireActive(identifier(uid)).channelPublicPreview.membership.dismiss(identifier(requestId))
  })
  handle('show-channel-cover', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.showCover(channelCoverRequest(raw))
  })
  handle('hide-channel-cover', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.hideCover(identifier(requestId))
  })
  handle('visible-channel-photos', (uid, raw) => {
    const ids = visibleChannelPhotos(raw)
    if (screenLocked && ids.length) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid))
    session.channels.avatars.setVisible(ids)
    // Channels outside the account's list (the channel tab's discover rail) have their own photos.
    session.channelHome.avatars.setVisible(ids)
    // So do the channels linked to the profiles on screen and the chooser's rows.
    session.personalChannels.avatars.setVisible(ids)
  })
  // A profile's linked channel is read while the profile is on screen; a locked screen keeps the handle and reads it
  // when it opens (PersonalChannels.setLocked).
  handle('open-personal-channel', (uid, raw) => { accounts.requireActive(identifier(uid)).personalChannels.openCard(personalChannelCardRequest(raw)) })
  handle('close-personal-channel', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.personalChannels.closeCard(identifier(requestId))
  })
  handle('open-owned-channels', (uid, requestId) => { accounts.requireActive(identifier(uid)).personalChannels.openOwned(identifier(requestId)) })
  handle('close-owned-channels', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.personalChannels.closeOwned(identifier(requestId))
  })
  handle('save-personal-channel', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).personalChannels.save(personalChannelLink(raw))
  })
  handle('refresh-channels', uid => accounts.requireActive(identifier(uid)).channels.refresh())
  handle('story-row-shown', (uid, shown) => {
    if (screenLocked) return
    accounts.requireActive(identifier(uid)).setStoryRowShown(shown === true)
  }, true)
  handle('visible-channel-stories', (uid, raw) => {
    const ids = visibleChannelPhotos(raw)
    if (screenLocked && ids.length) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelStories.setVisible(ids)
  })
  // B408 S2: the channel a channel screen shows, so its stories are read even when this account does not follow it.
  handle('channel-story-screen', (uid, raw) => {
    const channelId = raw === null ? null : identifier(raw)
    if (screenLocked && channelId) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelStories.setScreen(channelId)
  })
  handle('channel-story-media', (uid, channelId, storyId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    // Review 11-21 22:2x S4: the account answers MediaGone (B423: the ring goes); the window gets the story's words for it, and
    // for a refusal or a dropped line, not the reader's English.
    return accounts.requireActive(identifier(uid)).channelStories.media(identifier(channelId), identifier(storyId)).catch(error => {
      throw error instanceof MediaGone ? new Error(tr('스토리가 만료되었거나 삭제되었습니다.')) : foreignError(error) || error instanceof GrantedReadFailure ? new Error(tr('스토리를 불러오지 못했습니다.')) : error
    })
  })
  handle('mark-channel-story-viewed', (uid, channelId, storyId) => {
    if (screenLocked) return
    return accounts.requireActive(identifier(uid)).channelStories.markViewed(identifier(channelId), identifier(storyId))
  })
  handle('react-channel-story', (uid, channelId, storyId, emoji) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof emoji !== 'string') throw new Error(tr('반응을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelStories.react(identifier(channelId), identifier(storyId), emoji)
  })
  handle('publish-channel-story', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const { caption, kind, media, thumbnail, durationSeconds } = value
    // storage.rules: a picture under 10 MB, a video under 50 MB.
    if (typeof caption !== 'string' || caption.length > maxChannelStoryCaption || (kind !== 'image' && kind !== 'video')
      || !(media instanceof Uint8Array) || !media.byteLength || media.byteLength >= (kind === 'video' ? 50 : 10) * 1024 * 1024
      || !(thumbnail instanceof Uint8Array) || !thumbnail.byteLength || thumbnail.byteLength >= 2 * 1024 * 1024
      || (durationSeconds !== null && (typeof durationSeconds !== 'number' || !Number.isFinite(durationSeconds) || durationSeconds <= 0 || durationSeconds > 3600))) throw new Error(tr('채널 스토리 내용을 확인해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), channelId = identifier(value.channelId)
    if (kind === 'video') leaveOutVideoMetadata(Buffer.from(media.buffer, media.byteOffset, media.byteLength)) // #563
    return session.channelStories.publish({ channelId, caption, kind, media, thumbnail, durationSeconds: kind === 'video' ? durationSeconds as number | null : null }, () => session.ownsChannel(channelId))
  })
  handle('remove-channel-story', (uid, channelId, storyId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), id = identifier(channelId)
    return session.channelStories.remove(id, identifier(storyId), () => session.ownsChannel(id))
  })
  handle('open-channel-home', (uid, view) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelHome.open(channelFeedView(view))
  })
  handle('show-channel-home-page', (uid, channelId, postId, page) => {
    if (screenLocked || accounts.active?.profile.uid !== identifier(uid)) return
    if (typeof page !== 'number' || !Number.isInteger(page) || page < 0 || page > 19) throw new Error(tr('잘못된 요청입니다.'))
    accounts.active.channelHome.showPage(identifier(channelId), identifier(postId), page)
  })
  handle('close-channel-home', uid => { if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channelHome.close() })
  // #451: for the account the press was made in, also when another is on screen by the time «되돌리기» is pressed.
  handle('set-channel-post-hidden', (uid, channelId, postId, hidden) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.get(identifier(uid))
    if (!session || typeof hidden !== 'boolean') throw new Error(tr('처리하지 못했습니다. 다시 시도해 주세요.'))
    return session.hiddenPosts.set(identifier(channelId), identifier(postId), hidden).catch(() => { throw new Error(tr('처리하지 못했습니다. 다시 시도해 주세요.')) })
  })
  handle('refresh-channel-home', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelHome.refresh()
  })
  handle('more-channel-home', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelHome.more()
  })
  handle('opened-channel-home-post', (uid, channelId, postId) => {
    if (!screenLocked && accounts.active?.profile.uid === identifier(uid)) accounts.active.channelHome.refreshPost(identifier(channelId), identifier(postId))
  })
  handle('open-channel-category', (uid, category) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelHome.openCategory(category)
  })
  handle('close-channel-category', uid => { if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channelHome.closeCategory() })
  handle('resolve-channel-post-pin', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.posts.pinResolutionEditor.save(channelPostPinResolution(raw))
  })
  handle('clear-channel-post-extra-pin', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.posts.extraPinEditor.save(channelPostExtraPin(raw))
  })
  handle('save-channel-post-pin', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.posts.pinEditor.save(channelPostPinEdit(raw))
  })
  // MorseStickerEditor «배경 제거».
  handle('sticker-cutout', async (uid, bytes) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid))
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > 20 * 1024 * 1024) throw new Error(tr('사진을 확인해 주세요.'))
    const result = await mediaHelper.cutout(bytes)
    if (result.status === 'ok') return result.png
    throw new Error(result.status === 'no-subject' ? tr('분리할 피사체를 찾지 못했습니다.') : result.status === 'unavailable' ? tr('이 Mac에서는 배경 제거를 사용할 수 없어요.') : tr('처리하지 못했습니다. 다시 시도해 주세요.'))
  })
  // «스티커 만들기» for a GIF or MP4: the chosen square, every frame kept, at the sticker size.
  handle('sticker-crop-animated', async (uid, bytes, kind, square, part) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid))
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > maxStickerBytes || (kind !== 'gif' && kind !== 'mp4')) throw new Error(tr('스티커 파일을 확인해 주세요.'))
    const value = square as Record<string, unknown> | null
    const numbers = value && typeof value === 'object' ? [value.x, value.y, value.size] : []
    if (numbers.length !== 3 || numbers.some(number => typeof number !== 'number' || !Number.isFinite(number) || number < 0 || number > 16384) || (value!.size as number) < 1) throw new Error(tr('스티커 파일을 확인해 주세요.'))
    // B458: an MP4 keeps only its part, at most five seconds.
    const range = kind === 'mp4' ? stickerVideoPart(part) : null
    if (kind === 'mp4' && !range) throw new Error(tr('스티커 파일을 확인해 주세요.'))
    const cropped = await mediaHelper.cropAnimated(bytes, kind, { x: value!.x as number, y: value!.y as number, size: value!.size as number }, stickerSidePx, range)
    if (!cropped && process.platform === 'darwin') throw new Error(tr('처리하지 못했습니다. 다시 시도해 주세요.'))
    return stickerToSend(cropped ?? bytes) // #622
  })
  // MorseVoiceTranscriptService: the voice message's audio, recognized in the app's language (Japanese too — macOS speech
  // recognition takes ja-JP; #105 glossary 덧 22:4x). backlog #228 (the three apps' rule): in the language its sender writes in
  // this chat, read by translation's recognizer, when this Mac recognizes it — else the app's.
  // backlog #228 v3 (review 12-07 09:48 ②): the candidates in turn, the first over 0.5 or the most confident; `chosen`, a language
  // the person picked from the transcript's menu, is written out alone.
  handle('transcribe-voice', async (uid, bytes, chatId, messageId, chosen) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid))
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > 20 * 1024 * 1024) throw new Error(tr('음성 메시지를 확인해 주세요.'))
    if (chosen !== undefined && (typeof chosen !== 'string' || !(chosen in transcriptLanguageNames))) throw new Error(tr('잘못된 요청입니다.'))
    // The rule (three apps alike): the sender's texts' language, else the other side's, else the app's.
    const texts = session.voiceSpeakerTexts(identifier(chatId), identifier(messageId))
    const [sender = null, others = null] = await Promise.all([texts.sender, texts.others].map(sample => translator.language(speakerSample(sample)).catch(() => null)))
    const spoken = sender ?? others
    const speech = await mediaHelper.speechLocales().catch(() => ({ locales: [] as string[], region: null }))
    const candidates = typeof chosen === 'string' && chosen in transcriptLanguageNames ? [transcriptLocale(chosen, speech.locales, speech.region, locale())]
      : transcriptCandidates(spoken, sender, others, appLanguage(), speech.locales, speech.region)
    if (!candidates.length) candidates.push(transcriptLocale(spoken, speech.locales, speech.region, locale()))
    return transcribeWithCandidates(candidates, candidate => mediaHelper.transcribe(bytes, candidate))
  })
  handle('add-sticker', (uid, bytes) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > maxStickerBytes) throw new Error(tr('스티커 파일을 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).addSticker(bytes)
  })
  handle('remove-sticker', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).removeSticker(id)
  })
  handle('send-sticker', (uid, chatId, id, stickerId, reply, silent) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof stickerId !== 'string' || !/^[a-f0-9]{64}$/.test(stickerId)) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).sendSticker(identifier(chatId), identifier(id), stickerId, replyBinding(reply), silent === true)
  })
  // Telegram StickerPackScreen: the set of a tapped sticker, its install state, and sending one of its stickers.
  handle('open-sticker-pack', (uid, chatId, messageId, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof version !== 'string' || version.length > 64) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).openStickerPack(identifier(chatId), identifier(messageId), version)
  })
  handle('fave-sticker', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).faveSticker(id)
  })
  handle('remove-recent-sticker', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof id !== 'string' || !/^[a-f0-9]{64}$/.test(id)) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).removeRecentSticker(id)
  })
  handle('fave-sticker-message', (uid, chatId, messageId, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof version !== 'string' || version.length > 64) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).faveStickerMessage(identifier(chatId), identifier(messageId), version)
  })
  handle('sticker-message-favourite', (uid, chatId, messageId, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof version !== 'string' || version.length > 64) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).stickerMessageFavourite(identifier(chatId), identifier(messageId), version)
  })
  handle('close-sticker-pack', uid => { accounts.requireActive(identifier(uid)).closeStickerPack() })
  handle('install-sticker-pack', (uid, setId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).installStickerPack(identifier(setId))
  })
  handle('owned-sticker-packs', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).ownedStickerPacks()
  })
  handle('create-sticker-pack', (uid, title) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof title !== 'string' || !title.trim() || title.length > 200) throw new Error(tr('스티커팩 이름을 입력해 주세요.'))
    return accounts.requireActive(identifier(uid)).createStickerPack(title)
  })
  handle('add-sticker-to-pack', (uid, setId, bytes, still) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).addStickerToPack(identifier(setId), bytes, still instanceof Uint8Array ? still : undefined)
  })
  // #369 §6-2 2: the first frame of an older mp4 sticker of this account's own pack.
  handle('add-sticker-still', (uid, setId, itemId, still) => {
    if (screenLocked || typeof itemId !== 'string' || !/^[a-f0-9]{64}$/.test(itemId) || !(still instanceof Uint8Array)) return
    return accounts.requireActive(identifier(uid)).addStickerStill(identifier(setId), itemId, still)
  })
  handle('open-sticker-pack-by-id', (uid, setId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).openStickerPackById(identifier(setId))
  })
  // Review 11-23 11:24: the shown pack's link (stickerPackLinkURL) or share words (stickerPackShareText), as a listed
  // channel's (copy-listed-channel-link).
  handle('copy-sticker-pack-link', (uid, setId, kind) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    clipboard.writeText(accounts.requireActive(identifier(uid)).stickerPackLink(identifier(setId), kind === 'link' ? 'link' : 'text'))
  })
  handle('remove-from-sticker-pack', (uid, setId, itemId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof itemId !== 'string' || !/^[a-f0-9]{64}$/.test(itemId)) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).removeFromStickerPack(identifier(setId), itemId)
  })
  handle('delete-sticker-pack', (uid, setId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).deleteStickerPack(identifier(setId))
  })
  handle('save-pack-sticker', (uid, setId, itemId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof itemId !== 'string' || !/^[a-f0-9]{64}$/.test(itemId)) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).savePackSticker(identifier(setId), itemId)
  })
  handle('uninstall-sticker-pack', (uid, setId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).uninstallStickerPack(identifier(setId))
  })
  handle('send-pack-sticker', (uid, chatId, id, setId, itemId, reply, silent) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof itemId !== 'string' || !/^[a-f0-9]{64}$/.test(itemId)) throw new Error(tr('스티커를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).sendPackSticker(identifier(chatId), identifier(id), identifier(setId), itemId, replyBinding(reply), silent === true)
  })
  handle('open-post-likers', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).openPostLikers(postLikersRequest(raw))
  })
  handle('close-post-likers', (uid, requestId) => { if (accounts.active?.profile.uid === identifier(uid)) accounts.active.closePostLikers(identifier(requestId)) })
  handle('set-post-visibility', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.posts.visibilityEditor.save(postVisibilityRequest(raw))
  })
  handle('open-public-preview-comments', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelPublicPreview.comments.open(channelCommentsRequest(raw))
  })
  // Decide-76 C5: the next page of a post's comments.
  handle('more-public-preview-comments', (uid, selectionId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelPublicPreview.comments.more(identifier(selectionId))
  })
  handle('close-public-preview-comments', (uid, selectionId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channelPublicPreview.comments.dismiss(identifier(selectionId))
  })
  handle('open-public-preview-media', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelPublicPreview.media.load(channelPostMediaRequest(raw))
  })
  // Review 11-30 21:0x F2 (#140): the viewer's next video, its first part kept ahead (ChannelPostMediaSession.prefetch).
  handle('prefetch-public-preview-media', (uid, raw) => {
    if (screenLocked) return
    accounts.requireActive(identifier(uid)).channelPublicPreview.media.prefetch(channelPostMediaRequest(raw))
  })
  handle('close-public-preview-media', (uid, selectionId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channelPublicPreview.media.dismiss(identifier(selectionId))
  })
  handle('open-public-channel-link', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const active = accounts.requireActive(identifier(uid))
    await active.channelPublicPreview.openLink(publicChannelLinkRequest(raw))
    active.channels.posts.media.clear(); void publish()
  })
  handle('open-public-channel-preview', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const active = accounts.requireActive(identifier(uid))
    active.channelPublicPreview.open(publicChannelPreviewRequest(raw))
    active.channels.posts.media.clear()
    void publish()
  })
  handle('open-public-preview-channel-feed', (uid, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelPublicPreview.openChannelFeed(identifier(requestId))
  })
  handle('load-public-preview-posts', (uid, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channelPublicPreview.loadPosts(identifier(requestId))
  })
  handle('close-public-channel-preview', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channelPublicPreview.dismiss(identifier(requestId))
  })
  handle('search-public-channels', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelDiscovery.search(channelDiscoveryRequest(raw))
  })
  handle('close-channel-discovery', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channelDiscovery.dismiss(identifier(requestId))
  })
  handle('refresh-channel-creation', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelCreation.refresh()
  })
  handle('make-channel', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelCreation.make(channelCreationPrepare(raw))
  })
  handle('prepare-channel-creation', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelCreation.prepare(channelCreationPrepare(raw))
  })
  handle('channel-creation-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelCreation.action(channelCreationAction(raw))
  })
  handle('refresh-post-creation', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).postCreation.refresh()
  })
  handle('prepare-post-creation', (uid, raw, photos) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (photos !== undefined && (!Array.isArray(photos) || photos.length > maxPostPhotos)) throw new Error(tr('사진은 최대 10장까지 게시할 수 있습니다.'))
    // #545: an entry is a photo or a video (its MP4 and its picture, whose blur stands for it).
    const list = Array.isArray(photos) ? photos.map(postMediaPart) : []
    return accounts.requireActive(identifier(uid)).postCreation.prepare(postCreationPrepare(raw, list.length), list, list.map(part => channelPostBlur(part.kind === 'video' ? part.poster : part.bytes)))
  })
  // #545 S2: one pick for a post's photos and videos, ten in all, in the order picked (iOS's one picker). A photo comes
  // back as its bytes; a video stays on disk and is played through __channel-post-video to make what is sent.
  const postMediaRoom = (remaining: unknown): number => {
    if (typeof remaining !== 'number' || !Number.isInteger(remaining) || remaining < 1 || remaining > maxPostPhotos) throw new Error(tr('사진은 최대 10장까지 고를 수 있습니다.'))
    return remaining
  }
  const readPostMedia = async (owner: import('./platform/channel-post-video-inputs').PostVideoOwner, entries: ({ path: string } | { bytes: Uint8Array })[]): Promise<import('../shared/channel-post-photo').PickedPostMedia[]> => {
    const picked: import('../shared/channel-post-photo').PickedPostMedia[] = []
    try {
      for (const entry of entries) {
        if ('path' in entry && /\.(mp4|mov|m4v)$/i.test(entry.path)) { picked.push({ kind: 'video', ...await channelPostVideoInputs.add(owner, entry.path) }); continue }
        if ('path' in entry) {
          const info = await fileStat(entry.path)
          if (!info.isFile() || info.size > maxBackgroundInputBytes) throw new Error(tr('원본 20 MB 이하의 JPEG 또는 PNG 사진을 선택해 주세요.'))
        }
        const bytes = 'path' in entry ? new Uint8Array(await readFile(entry.path)) : entry.bytes
        backgroundImageInfo(bytes); picked.push({ kind: 'image', bytes })
      }
      owner.validate()
      return picked
    } catch (error) {
      for (const item of picked) if (item.kind === 'video') channelPostVideoInputs.release(owner, item.id); else item.bytes.fill(0)
      throw error
    }
  }
  handle('pick-channel-post-media', async (uid, remaining) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), owner = channelPostVideoOwner(account), room = postMediaRoom(remaining)
    if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
    const result = await dialog.showOpenDialog(mainWindow, { title: tr('사진·영상 선택 (최대 10개)'), properties: ['openFile', 'multiSelections'], filters: [{ name: tr('사진·영상'), extensions: ['jpg', 'jpeg', 'png', 'mp4', 'mov', 'm4v'] }] })
    if (result.canceled) return []
    return readPostMedia(owner, result.filePaths.slice(0, room).map(path => ({ path })))
  })
  // #609: files dropped or pasted onto the post box — a path only the preload names (dropAttachments), or a clipboard picture's bytes.
  handle('add-channel-post-media', async (uid, remaining, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const owner = channelPostVideoOwner(accounts.requireActive(identifier(uid))), room = postMediaRoom(remaining)
    if (!Array.isArray(raw) || !raw.length || raw.length > maxPostPhotos) throw new Error(tr('첨부 목록을 확인해 주세요.'))
    const entries = raw.map((item): { path: string } | { bytes: Uint8Array } => {
      const value = item && typeof item === 'object' ? item as { path?: unknown; bytes?: unknown } : {}
      if (typeof value.path === 'string' && value.path.length <= 32768 && !value.path.includes('\0') && isAbsolute(value.path)) return { path: value.path }
      if (value.path === undefined && value.bytes instanceof Uint8Array && value.bytes.byteLength && value.bytes.byteLength <= maxBackgroundInputBytes) return { bytes: value.bytes }
      throw new Error(tr('첨부 목록을 확인해 주세요.'))
    })
    return readPostMedia(owner, entries.slice(0, room))
  })
  handle('preview-channel-post-video', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return channelPostVideoInputs.preview(channelPostVideoOwner(accounts.requireActive(identifier(uid))), backgroundPhotoId(id))
  })
  handle('original-channel-post-video', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return channelPostVideoInputs.original(channelPostVideoOwner(accounts.requireActive(identifier(uid))), backgroundPhotoId(id))
  })
  handle('release-channel-post-video', (uid, id) => {
    const account = accounts.active
    if (account && account.profile.uid === identifier(uid)) channelPostVideoInputs.release(channelPostVideoOwner(account), backgroundPhotoId(id))
  })
  handle('post-creation-media', (uid, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).postCreation.media(identifier(id))
  })
  handle('post-creation-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).postCreation.action(postCreationAction(raw))
  })
  handle('prepare-comment-creation', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).commentCreation.prepare(commentCreationPrepare(raw))
  })
  handle('comment-creation-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).commentCreation.action(commentCreationAction(raw))
  })
  handle('read-post-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readPostDraft(postDraftTarget(raw))
  })
  handle('save-post-draft', (uid, raw) => accounts.requireActive(identifier(uid)).savePostDraft(postDraftWrite(raw)), true)
  handle('select-comment-draft-parent', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).selectCommentDraftParent(commentDraftParent(raw))
  })
  handle('read-comment-draft' , (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).readCommentDraft(commentDraftTarget(raw))
  })
  handle('save-comment-draft', (uid, raw) => accounts.requireActive(identifier(uid)).saveCommentDraft(commentDraftWrite(raw)), true)
  handle('open-channel-comments', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.posts.comments.open(channelCommentsRequest(raw))
  })
  handle('more-channel-comments', (uid, selectionId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channels.posts.comments.more(identifier(selectionId))
  })
  handle('close-channel-comments', (uid, selectionId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.posts.comments.dismiss(identifier(selectionId))
  })
  handle('open-channel-posts', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).channels.posts.open(channelPostsRequest(raw))
  })
  // #621: a picture or video of the feed, straight to the viewer.
  handle('open-channel-home-media', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).openChannelHomeMedia(channelPostMediaRequest(raw))
  })
  handle('prefetch-channel-home-media', (uid, raw) => {
    if (screenLocked) return
    accounts.requireActive(identifier(uid)).channelHome.media.prefetch(channelPostMediaRequest(raw))
  })
  handle('close-channel-home-media', (uid, selectionId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.closeChannelHomeMedia(identifier(selectionId))
  })
  handle('open-channel-post-media', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).openChannelPostMedia(channelPostMediaRequest(raw))
  })
  handle('prefetch-channel-post-media', (uid, raw) => {
    if (screenLocked) return
    accounts.requireActive(identifier(uid)).channels.posts.media.prefetch(channelPostMediaRequest(raw))
  })
  handle('close-channel-post-media', (uid, selectionId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.closeChannelPostMedia(identifier(selectionId))
  })
  // #453: the film of a channel's list that plays where it stands.
  handle('open-channel-film', (uid, surface, raw) => {
    if (screenLocked || (surface !== 'home' && surface !== 'channel')) return null
    return accounts.requireActive(identifier(uid)).openChannelFilm(surface, channelPostMediaRequest(raw))
  })
  handle('close-channel-film', (uid, selectionId) => { accounts.all.find(each => each.profile.uid === identifier(uid))?.channelFilms.close(identifier(selectionId)) })
  handle('close-channel-posts', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.channels.posts.dismiss(identifier(requestId))
  })
  handle('show-channel-post-pictures', (uid, requestId, raw) => {
    if (accounts.active?.profile.uid !== identifier(uid) || screenLocked) return
    if (!Array.isArray(raw) || raw.length > 200) throw new Error(tr('게시물을 다시 선택해 주세요.'))
    accounts.active.channels.posts.showPictures(identifier(requestId), raw.map(post => ({ id: identifier(post?.id), all: post?.all === true })))
  })
  handle('fetch-channel-picture', (uid, place, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), picture = raw as { channelId?: unknown; postId?: unknown; index?: unknown } | null
    const channelId = identifier(picture?.channelId), postId = identifier(picture?.postId), index = picture?.index
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index >= 1000) throw new Error(tr('사진을 다시 선택해 주세요.'))
    if (place === 'home') session.channelHome.images.fetch(index ? `${channelId}/${postId}/${index}` : `${channelId}/${postId}`); else if (place === 'card') session.postCards.pictures.fetch(`${channelId}/${postId}`); else session.channels.posts.pictures.fetch(`${channelId}/${postId}/${index}`)
  })
  handle('visible-contact-photos', (uid, ids) => {
    try {
      const list = visibleDialogPhotos(ids)
      if (screenLocked && list.length) throw new Error(tr('화면 잠금을 해제해 주세요.'))
      accounts.requireActive(identifier(uid)).contacts.listAvatars.setVisible(list)
      accounts.requireActive(identifier(uid)).presence.setPeers('contacts', list)
      recordAvatarStep('contacts', '', 'visible-request', list.length ? 'some' : 'none')
    } catch (error) { recordAvatarStep('contacts', '', 'visible-request-rejected', error instanceof Error ? error.message : ''); throw error }
  })
  // gaps-4 #10: the contacts box sorts by last seen while it says so; it says off when it closes.
  handle('contacts-presence-order', (uid, on) => {
    // 2-04 release review ⑦: «off» reaches the account it was said for, active or not (a box closed after another account).
    if (on !== true) { accounts.all.find(session => session.profile.uid === identifier(uid))?.presence.watchOrder(false); return }
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).presence.watchOrder(true)
  })
  handle('save-contact-details', (uid, requestId, edit) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 저장해 주세요.'))
    return accounts.requireActive(identifier(uid)).contacts.saveDetails(identifier(requestId), contactDetailsEdit(edit))
  })
  handle('pick-contact-photo', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const owner = accounts.requireActive(identifier(uid)).contacts.photoPreparation(contactPhotoBinding(raw))
    return backgroundPhotos.pick(owner, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
      const result = await dialog.showOpenDialog(mainWindow, { title: tr('연락처 개인 사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
  })
  handle('contact-photo-storage', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).contacts.photoStorageInventory()
  })
  handle('remove-stored-contact-photo', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).contacts.removeStoredPhoto(contactPhotoRemoval(raw))
  })
  handle('save-contact-photo', async (uid, raw, input) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const contact = accounts.requireActive(identifier(uid)).contacts, edit = contactPhotoEdit(raw), owner = contact.photoPreparation(edit)
    if (!edit.photoId) {
      if (input !== undefined) throw new Error(tr('개인 사진 해제를 다시 확인해 주세요.'))
      return contact.savePhoto(edit)
    }
    let bytes: Uint8Array | undefined
    try {
      backgroundPhotos.prepare(edit.photoId, profilePhotoBytes(input))
      bytes = backgroundPhotos.forSave(owner, edit.photoId)
      if (!bytes) throw new Error(tr('이 연락처에서 사진을 다시 선택해 주세요.'))
      await contact.savePhoto(edit, bytes)
    } finally { bytes?.fill(0); backgroundPhotos.release(edit.photoId) }
  })
  handle('delete-contact', (uid, requestId, operationId, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 삭제해 주세요.'))
    if (typeof version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(version)) throw new Error(tr('최신 연락처를 다시 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).contacts.delete(identifier(requestId), identifier(operationId), version)
  })
  handle('undo-contact-delete', (uid, operationId) => accounts.requireActive(identifier(uid)).contacts.undoDelete(identifier(operationId)))
  handle('search-contact', (uid, requestId, publicId) => accounts.requireActive(identifier(uid)).contactDiscovery.search(identifier(requestId), publicMorseId(publicId)))
  // N-49: the person a Morse profile link names (lookupUserByTalkyId); null for an unknown or private ID.
  handle('resolve-profile-link', (uid, morseId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).contactDiscovery.profileLink(publicMorseId(morseId))
  })
  handle('add-contact', (uid, requestId) => accounts.requireActive(identifier(uid)).contactDiscovery.add(identifier(requestId)))
  handle('close-contact-search', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.contactDiscovery.closeSearch(identifier(requestId))
  })
  handle('open-support-chat', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return opened(accounts.requireActive(identifier(uid)).openSupportChat())
  })
  handle('start-contact-chat', (uid, requestId) => opened(accounts.requireActive(identifier(uid)).startContactChat(identifier(requestId))))
  handle('open-unlisted-direct', (uid, chatId) => opened(accounts.requireActive(identifier(uid)).openUnlistedDirect(identifier(chatId))))
  handle('start-member-chat', (uid, groupChatId, peerUid) => opened(accounts.requireActive(identifier(uid)).startMemberChat(identifier(groupChatId), identifier(peerUid))))
  handle('discard-direct-draft', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 다시 시도해 주세요.'))
    return accounts.requireActive(identifier(uid)).discardDirectDraft(identifier(chatId))
  })
  // B509: the window left a new chat; it goes if nothing was written in it. A locked screen leaves it as it is.
  handle('leave-pending-direct', (uid, chatId) => screenLocked ? false : accounts.requireActive(identifier(uid)).leavePendingDirect(identifier(chatId)))
  handle('open-contact-profile', (uid, peerUid, requestId, hint) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    if (hint !== undefined && (typeof hint !== 'string' || hint.length > 512)) throw new Error(tr('사용자를 다시 선택해 주세요.'))
    accounts.requireActive(identifier(uid)).contacts.open(identifier(peerUid), identifier(requestId), hint ?? '')
    accounts.requireActive(identifier(uid)).presence.setPeers('profile', [identifier(peerUid)])
  })
  handle('open-participants', (uid, chatId, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    accounts.requireActive(identifier(uid)).openParticipants(identifier(chatId), identifier(requestId))
  })
  handle('close-participants', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.closeParticipants(identifier(requestId))
  })
  handle('visible-dialog-photos', (uid, ids) => {
    try {
      // B590 ②: the list the window lets go of as the lock covers it is empty — taken quietly, as visible-channel-photos
      // takes it, so no refusal starts the window's 3-second resend while locked.
      const list = visibleDialogPhotos(ids)
      if (screenLocked && list.length) throw new Error(tr('화면 잠금을 해제해 주세요.'))
      accounts.requireActive(identifier(uid)).dialogAvatars.setVisible(list)
      { const session = accounts.requireActive(identifier(uid)); session.presence.setPeers('dialogs', session.directPeers(list)) }
      recordAvatarStep('dialogs', '', 'visible-request', list.length ? 'some' : 'none')
    } catch (error) { recordAvatarStep('dialogs', '', 'visible-request-rejected', error instanceof Error ? error.message : ''); throw error }
  })
  handle('load-group-photo', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).loadGroupPhoto(groupPhotoRequest(request))
  })
  handle('clear-group-photo', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).clearGroupPhoto(groupPhotoClear(request))
  })
  handle('save-group-announcement', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 그룹 소개를 저장해 주세요.'))
    return accounts.requireActive(identifier(uid)).saveGroupAnnouncement(groupAnnouncementEdit(request))
  })
  // #100 ③: the creator's «멤버 권한» (contracts/group-member-rights.md §5).
  handle('group-member-rights-on', uid => screenLocked ? false : accounts.requireActive(identifier(uid)).groupMemberRightsOn())
  handle('save-member-rights', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 멤버 권한을 저장해 주세요.'))
    return accounts.requireActive(identifier(uid)).saveMemberRights(memberRightsEdit(request))
  })
  handle('save-group-name', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 그룹 이름을 저장해 주세요.'))
    return accounts.requireActive(identifier(uid)).saveGroupName(groupNameEdit(request))
  })
  handle('add-participant-contact', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).addParticipantContact(participantAddRequest(request))
  })
  handle('add-profile-contact', (uid, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).contacts.addFromProfile(identifier(requestId))
  })
  handle('add-chat-contact', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).addChatContact(chatContactRequest(request))
  })
  // B484: which rooms the window kept device state for are gone (InquiryRows.gone).
  handle('gone-inquiries', (uid, raw) => {
    if (screenLocked) return { answered: false, gone: [] }
    if (!Array.isArray(raw) || raw.length > goneCheckLimit) throw new Error(tr('문의 목록을 다시 확인해 주세요.'))
    // #840: `waiting`, those whose deletion this device is still carrying out (history-clears.ts). #867: `stayed`, those it left for what came after it.
    const account = accounts.requireActive(identifier(uid))
    return account.inquiryRows.gone(raw.map(inquiryIdentifier)).then(answer => ({ ...answer, waiting: raw.map(inquiryIdentifier).filter(id => account.historyClears.waits('inquiry-delete', id)),
      stayed: raw.map(inquiryIdentifier).filter(id => account.historyClears.stayed(id)) }))
  })
  // B521: «읽음으로 표시» on an inquiry row with unread messages reads them (InquiryRows.readRow).
  // B545 §5: the account's reaction notice settings (users/{uid}/settings/notify.reactions).
  handle('reaction-settings', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).reactionSettingsNow()
  })
  handle('set-reaction-settings', (uid, patch) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).setReactionSettings(reactionSettingsPatch(patch))
  })
  // #113 ②: whether the phones' «… joined by your invite» notice is off (users/{uid}/settings/notify.contactJoined.muted).
  handle('contact-joined-muted', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).contactJoinedMuted()
  })
  handle('set-contact-joined-muted', (uid, value) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    if (typeof value !== 'boolean') throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).setContactJoinedMuted(value)
  })
  // B327: one of the account's personal · group · channel switches (users/{uid} push*Enabled, masked write).
  handle('set-notify-kind', (uid, kind, value) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    if (typeof value !== 'boolean') throw new Error(tr('설정을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).setNotifyKind(notifyKind(kind), value)
  })
  handle('read-inquiry-row', (uid, rowId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    const raw = typeof rowId === 'string' ? rowId : '', match = /^(sub|own)_inq_(.+)$/.exec(raw)
    if (!match) throw new Error(tr('문의 목록을 다시 확인해 주세요.'))
    const id = match[1] === 'sub' ? inquiryIdentifier(match[2]) : identifier(match[2])
    return accounts.requireActive(identifier(uid)).inquiryRows.readRow(`${match[1]}_inq_${id}`)
  })
  handle('delete-inquiry-room', (uid, inquiryId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 삭제해 주세요.'))
    return accounts.requireActive(identifier(uid)).deleteInquiryRoom(inquiryIdentifier(inquiryId))
  })
  handle('add-inquiry-contact', (uid, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    // Nothing recorded an ask that never reached the save itself, which is where the first report of
    // «adding does nothing» left off: the request and the check that stopped it are named here.
    try { recordContactStep('inquiry-ask'); return accounts.requireActive(identifier(uid)).addInquiryContact(inquiryContactRequest(request)) }
    catch (error) { recordContactStep('inquiry-ask-refused', error instanceof Error ? error.message : ''); throw error }
  })
  handle('close-contact-profile', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) { accounts.active.contacts.closeProfile(identifier(requestId)); accounts.active.presence.setPeers('profile', []) }
  })
  handle('copy-contact-id', (uid, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 복사해 주세요.'))
    clipboard.writeText(accounts.requireActive(identifier(uid)).contacts.copyId(identifier(requestId)))
  })
  handle('save-profile-name', (uid, edit) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 이름을 저장해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), next = profileNameEdit(edit)
    const problem = renameProblem(next.displayName, { name: account.profile.displayName, official: Boolean(account.contacts.personOfficial(account.profile.uid)) })
    if (problem) throw new Error(signupNameMessage(problem))
    return account.selfProfile.saveName(next)
  })
  handle('clear-profile-photo', (uid, edit) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 사진을 제거해 주세요.'))
    return accounts.requireActive(identifier(uid)).selfProfile.clearPhoto(profilePhotoClear(edit))
  })
  handle('refresh-channel-join-decisions', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelJoinDecisions.refresh()
  })
  handle('prepare-channel-join-decision', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelJoinDecisions.prepare(channelJoinDecisionRequest(raw))
  })
  handle('channel-join-decision-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelJoinDecisions.action(channelJoinDecisionAction(raw))
  })
  handle('refresh-channel-access', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelAccess.refresh()
  })
  handle('prepare-channel-access', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelAccess.prepare(channelAccessRequest(raw))
  })
  handle('channel-access-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelAccess.action(channelAccessAction(raw))
  })
  handle('pick-channel-photo', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), owner = account.channelPhotoPreparation(channelPhotoBinding(raw))
    return backgroundPhotos.pick(owner, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
      const result = await dialog.showOpenDialog(mainWindow, { title: tr('채널 사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
  })
  handle('queue-channel-photo', async (uid, raw, input) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), request = channelPhotoUploadRequest(raw)
    const owner = account.channelPhotoPreparation({ channelId: request.channelId, title: request.title, version: request.version, kind: request.kind })
    backgroundPhotos.prepare(request.id, channelPhotoBytes(input, request.kind))
    const bytes = backgroundPhotos.forSave(owner, request.id)
    if (!bytes) throw new Error(tr('사진을 다시 선택해 주세요.'))
    try { await account.channelPhotoUpload.queue(request, bytes) }
    finally { bytes.fill(0); backgroundPhotos.release(request.id) }
  })
  handle('channel-photo-upload-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).channelPhotoUpload.action(channelPhotoUploadAction(raw))
  })
  handle('pick-group-photo', async (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), owner = account.groupPhotoPreparation(groupPhotoBinding(raw))
    return backgroundPhotos.pick(owner, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
      const result = await dialog.showOpenDialog(mainWindow, { title: tr('그룹 사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
  })
  handle('queue-group-photo', async (uid, raw, input) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), request = groupPhotoUploadRequest(raw)
    const owner = account.groupPhotoPreparation({ chatId: request.chatId, title: request.title, version: request.version })
    backgroundPhotos.prepare(request.id, profilePhotoBytes(input))
    const bytes = backgroundPhotos.forSave(owner, request.id)
    if (!bytes) throw new Error(tr('사진을 다시 선택해 주세요.'))
    try { await account.groupPhotoUpload.queue(request, bytes) }
    finally { bytes.fill(0); backgroundPhotos.release(request.id) }
  })
  // gaps-4 #13: the new-group step's photo — picked before the group exists (session.newGroupPhotoPreparation), queued as the
  // group's photo once it is listed, under both bindings: the step's and the group's own (groupPhotoPreparation).
  handle('pick-new-group-photo', async (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const owner = accounts.requireActive(identifier(uid)).newGroupPhotoPreparation(backgroundPhotoId(chatId))
    return backgroundPhotos.pick(owner, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
      const result = await dialog.showOpenDialog(mainWindow, { title: tr('그룹 사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
  })
  handle('queue-new-group-photo', async (uid, raw, input) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), request = groupPhotoUploadRequest(raw)
    account.groupPhotoPreparation({ chatId: request.chatId, title: request.title, version: request.version })
    const owner = account.newGroupPhotoPreparation(request.chatId)
    backgroundPhotos.prepare(request.id, profilePhotoBytes(input))
    const bytes = backgroundPhotos.forSave(owner, request.id)
    if (!bytes) throw new Error(tr('사진을 다시 선택해 주세요.'))
    try { await account.groupPhotoUpload.queue(request, bytes) }
    finally { bytes.fill(0); backgroundPhotos.release(request.id) }
  })
  handle('group-photo-upload-action', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).groupPhotoUpload.action(groupPhotoUploadAction(raw))
  })
  handle('pick-profile-photo', async (uid, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), owner = account.selfProfile.photoPreparation(profilePhotoClear({ version }).version)
    return backgroundPhotos.pick(owner, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) throw new Error(tr('창을 다시 열어 주세요.'))
      const result = await dialog.showOpenDialog(mainWindow, { title: tr('프로필 사진 선택'), properties: ['openFile'], filters: [{ name: tr('사진 (JPEG·PNG)'), extensions: ['jpg', 'jpeg', 'png'] }] })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
  })
  handle('queue-profile-photo', async (uid, rawVersion, rawId, input) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const account = accounts.requireActive(identifier(uid)), version = profilePhotoClear({ version: rawVersion }).version, id = backgroundPhotoId(rawId)
    const owner = account.selfProfile.photoPreparation(version)
    backgroundPhotos.prepare(id, profilePhotoBytes(input))
    const bytes = backgroundPhotos.forSave(owner, id)
    if (!bytes) throw new Error(tr('사진을 다시 선택해 주세요.'))
    try { await account.selfProfile.photoUpload.queue(id, bytes, version) }
    finally { bytes.fill(0); backgroundPhotos.release(id) }
  })
  handle('profile-photo-upload-action', (uid, action) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).selfProfile.photoUpload.action(profilePhotoUploadAction(action))
  })
  handle('profile-photo-history-check', uid => screenLocked ? undefined : accounts.requireActive(identifier(uid)).selfProfile.photoUpload.checkHistory())
  handle('profile-photo-history-action', (uid, action) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).selfProfile.photoUpload.historyAction(profilePhotoHistoryAction(action))
  })
  handle('save-bio', (uid, edit) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 소개를 저장해 주세요.'))
    return accounts.requireActive(identifier(uid)).selfProfile.save(bioEdit(edit))
  })
  handle('copy-profile-id', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 복사해 주세요.'))
    clipboard.writeText(accounts.requireActive(identifier(uid)).selfProfile.copyId())
  })
  handle('third-party-notices', async () => {
    const text = await readFile(join(app.getAppPath(), 'resources/THIRD_PARTY_NOTICES.txt'), 'utf8')
    if (text.length > 2 * 1024 * 1024) throw new Error(tr('고지문을 불러오지 못했습니다.'))
    return text
  })
  handle('preferences', async patch => {
    await changePreferences(preferencePatch(patch))
    return rendererSnapshot()
  })
  handle('history', (uid, chatId, before) => accounts.requireActive(identifier(uid)).history(identifier(chatId), historyPosition(before)))
  handle('newer-history', (uid, chatId, after) => {
    const position = historyPosition(after)
    if (!position) throw new Error(tr('잘못된 요청입니다.'))
    return accounts.requireActive(identifier(uid)).newerHistory(identifier(chatId), position)
  })
  handle('latest-history', (uid, chatId) => accounts.requireActive(identifier(uid)).latestHistory(identifier(chatId)))
  handle('search-messages', (uid, chatId, id, query) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 검색해 주세요.'))
    return accounts.requireActive(identifier(uid)).searchMessages(identifier(chatId), identifier(id), searchQuery(query))
  })
  handle('shared-media', (uid, chatId, id, filter, query) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 열어 주세요.'))
    return accounts.requireActive(identifier(uid)).sharedMedia(identifier(chatId), identifier(id), sharedMediaFilter(filter), sharedMediaQuery(query))
  })
  // #387: the photo viewer's photos and videos past the window's list.
  handle('open-room-media', (uid, chatId, id, older, newer) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 열어 주세요.'))
    return accounts.requireActive(identifier(uid)).openRoomMedia(identifier(chatId), identifier(id), { older: historyPosition(older) ?? null, newer: historyPosition(newer) ?? null })
  })
  handle('more-room-media', (uid, chatId, side) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 열어 주세요.'))
    if (side !== 'older' && side !== 'newer') throw new Error(tr('잘못된 요청입니다.'))
    return accounts.requireActive(identifier(uid)).moreRoomMedia(identifier(chatId), side)
  })
  handle('hold-room-media', (uid, chatId, messageId, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 전달해 주세요.'))
    const source = forwardSource({ chatId, messageId, version })
    return accounts.requireActive(identifier(uid)).holdRoomMedia(source.chatId, source.messageId, source.version)
  })
  handle('close-room-media', (uid, chatId) => { if (accounts.active?.profile.uid === identifier(uid)) accounts.active.closeRoomMedia(identifier(chatId)) })
  handle('more-search', (uid, chatId, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 검색해 주세요.'))
    return accounts.requireActive(identifier(uid)).moreSearch(identifier(chatId), identifier(id))
  })
  handle('jump-search', (uid, chatId, id, messageId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).jumpSearch(identifier(chatId), identifier(id), identifier(messageId))
  })
  handle('jump-date', (uid, chatId, at) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0 || at > Date.now() + 86400000) throw new Error(tr('날짜를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).jumpDate(identifier(chatId), at)
  })
  handle('jump-unread', (uid, chatId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).jumpUnread(identifier(chatId))
  })
  handle('jump-message', (uid, chatId, messageId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).jumpMessage(identifier(chatId), identifier(messageId))
  })
  handle('jump-reply', (uid, chatId, messageId, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 선택해 주세요.'))
    if (typeof version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(version)) throw new Error(tr('답장 메시지를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).jumpReply(identifier(chatId), identifier(messageId), version)
  })
  handle('close-search', (uid, chatId, id) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.closeSearch(identifier(chatId), identifier(id))
  })
  // B598 gap 2 (나-4): the person scrolled the room a notice's message is waiting for the network in.
  handle('drop-entry-wait', (uid, chatId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.dropEntryWait(identifier(chatId))
  })
  handle('close-history', (uid, chatId, place) => {
    const accountUid = identifier(uid), id = identifier(chatId)
    if (accounts.active?.profile.uid === accountUid) accounts.active.closeHistory(id, leftPlaceOf(place))
  })
  // #1167: the pointer is on a room's row.
  handle('near-room', (uid, chatId) => { if (accounts.active?.profile.uid === identifier(uid)) accounts.active.nearRoom(identifier(chatId)) })
  handle('left-place', (uid, chatId) => {
    const accountUid = identifier(uid), id = identifier(chatId)
    return accounts.active?.profile.uid === accountUid ? accounts.active.leftPlace(id) : null
  })
  handle('refresh-dialogs', uid => accounts.requireActive(identifier(uid)).refresh())
  // P2 gaps-20 #12: «지금 시도» — one listen now, while the list waits to listen again.
  handle('retry-link-now', uid => {
    if (screenLocked) return
    accounts.requireActive(identifier(uid)).retryListNow()
  })
  handle('open-media', (uid, chatId, request) => accounts.requireActive(identifier(uid)).openMedia(identifier(chatId), mediaRequest(request)))
  // F2: a file bubble fetches its file, stops it, and hands it to the system (tdesktop HistoryView::Document).
  handle('file-state', (uid, chatId, request) => accounts.requireActive(identifier(uid)).files.state(identifier(chatId), mediaRequest(request)))
  handle('fetch-file', (uid, chatId, request) => accounts.requireActive(identifier(uid)).files.fetch(identifier(chatId), mediaRequest(request)))
  handle('cancel-file', (uid, chatId, request) => { accounts.get(identifier(uid))?.files.cancel(identifier(chatId), mediaRequest(request)) })
  handle('open-file', (uid, chatId, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).files.open(identifier(chatId), mediaRequest(request))
  })
  handle('show-file-in-folder', (uid, chatId, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).files.show(identifier(chatId), mediaRequest(request))
  })
  // Telegram's automatic media download: the renderer asks for every photo, and the limit kept for that
  // kind of peer decides whether it is fetched (Data::AutoDownload). `asked` is the person pressing the
  // picture themselves, which passes no limit. A picture that cannot be previewed answers with nothing.
  handle('sticker-preview', (uid, chatId, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).stickerPreview(identifier(chatId), mediaRequest(request))
  })
  handle('photo-preview', (uid, chatId, request, asked) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof asked !== 'boolean') throw new Error(tr('사진을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).photoPreview(identifier(chatId), mediaRequest(request), asked ? null : settings.preferences.autoDownload)
  })
  // The placeholder for a photo whose message carried none: fetched once, kept as a few hundred
  // bytes, and drawn blurred. Telegram fetches the small size here whatever the preference says.
  // #163: only an open, unlocked window has a video fetched ahead; one that left the screen is always let go.
  handle('video-shown', (uid, chatId, request, shown) => {
    if (accounts.active?.profile.uid !== identifier(uid)) return
    accounts.active.videoShown(identifier(chatId), mediaRequest(request), shown === true && !screenLocked)
  })
  handle('channel-video-shown', (uid, request, shown) => {
    if (accounts.active?.profile.uid !== identifier(uid)) return
    accounts.active.channelVideoShown(channelPostMediaRequest(request), shown === true && !screenLocked)
  })
  handle('cancel-photo-preview', (uid, chatId, request) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.cancelPhotoPreview(identifier(chatId), mediaRequest(request))
  })
  handle('photo-thumb', (uid, chatId, request) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).photoThumb(identifier(chatId), mediaRequest(request))
  })
  handle('video-frame', (uid, chatId, request, read) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).videoFrame(identifier(chatId), mediaRequest(request), read === true ? settings.preferences.autoDownload : null)
  })
  handle('open-round-loop', (uid, chatId, request, whole) => {
    if (screenLocked) return null
    return accounts.requireActive(identifier(uid)).openRoundLoop(identifier(chatId), mediaRequest(request), whole === true)
  })
  handle('close-round-loop', (uid, requestId) => { accounts.all.find(each => each.profile.uid === identifier(uid))?.roundLoops.close(identifier(requestId)) })
  handle('cancel-video-frame', (uid, requestId) => { accounts.all.find(each => each.profile.uid === identifier(uid))?.cancelVideoFrame(identifier(requestId)) })
  handle('keep-video-frame', (uid, token, bytes) => {
    if (screenLocked || (bytes !== null && (!(bytes instanceof Uint8Array) || bytes.byteLength > maxVideoFrameBytes))) return null
    return accounts.requireActive(identifier(uid)).videoFrames.keep(identifier(token), bytes)
  })
  handle('pick-attachment', (uid, chatId, mode) => {
    if (mode !== 'media' && mode !== 'file' && mode !== 'album' && mode !== 'any') throw new Error(tr('첨부 종류를 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).pickAttachment(identifier(chatId), mode, async () => {
      if (!mainWindow || mainWindow.isDestroyed()) return null
      const result = await dialog.showOpenDialog(mainWindow, { title: mode === 'album' ? tr('사진 선택 (최대 10장)') : mode === 'media' ? tr('사진·동영상 선택') : tr('파일 선택'),
        // Review 11-20 23:1x (D1): «파일» takes several as tdesktop's GetOpenPaths (ReadFiles, getOpenFileNames).
        properties: ['openFile', 'multiSelections'],
        ...(mode === 'album' ? { filters: [{ name: tr('사진'), extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp'] }] } :
          mode === 'media' ? { filters: [{ name: tr('사진·동영상'), extensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'mp4', 'm4v', 'mov'] }] } : {}) })
      return result.canceled ? null : result.filePaths
    })
  })
  // iOS DataStorageView «캐시 정리»: the browser caches of this window, the pictures kept in memory and each account's
  // picture and media cache files. Messages, drafts and files kept on purpose stay.
  // Ui::UserpicButton Role::OpenPhoto → SessionController::openPhoto, with the peer's album under the arrows.
  handle('open-profile-photos', (uid, peerUid) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).openProfilePhotos(identifier(peerUid))
  })
  handle('show-profile-photo', (uid, peerUid, index) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index > 100) throw new Error(tr('사진을 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).peerPhotos.show(identifier(peerUid), index)
  })
  handle('close-profile-photos', uid => { accounts.get(identifier(uid))?.peerPhotos.close() })
  handle('cache-usage', async () => {
    const browser = mainWindow && !mainWindow.isDestroyed() ? await mainWindow.webContents.session.getCacheSize() : 0
    const pictures = await Promise.all(accounts.all.map(session => session.userpics.usage()))
    const media = await Promise.all(accounts.all.map(session => session.mediaFiles.usage()))
    return browser + [...pictures, ...media].reduce((sum, bytes) => sum + bytes, 0)
  })
  // #161 stage 2 (tdesktop settings_local_storage.cpp:1911-1918): what the cache keeps of each type, every account's
  // added up, with people's pictures as one more line; and one type cleared alone.
  handle('cache-usage-types', async () => {
    const types: Record<string, number> = {}
    for (const usage of await Promise.all(accounts.all.map(session => session.mediaFiles.usageByType())))
      for (const [type, bytes] of Object.entries(usage)) types[type] = (types[type] ?? 0) + (bytes ?? 0)
    const pictures = (await Promise.all(accounts.all.map(session => session.userpics.usage()))).reduce((sum, bytes) => sum + bytes, 0)
    return { ...types, ...(pictures > 0 ? { profile: pictures } : {}) }
  })
  handle('clear-cache-type', async type => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (type === 'profile') { await Promise.all(accounts.all.map(session => session.userpics.clear())); return 0 }
    if (!isMediaCacheType(type)) throw new Error(tr('지울 캐시를 다시 선택해 주세요.'))
    await Promise.all(accounts.all.map(session => session.mediaFiles.clearType(type)))
    // Rehearsal -5 security pass P3: what «모두 정리» also takes, for that type — the plain copies the system opened go with
    // «파일» (opened-files), and the pictures held in memory with a type they draw from.
    const kept = type === 'file' ? (await Promise.all(accounts.all.map(session => session.files.clear()))).reduce((sum, count) => sum + count, 0) : 0
    if (type === 'photo' || type === 'video' || type === 'channel' || type === 'story' || type === 'other') for (const session of accounts.all) session.clearMediaCaches()
    return kept
  })
  handle('clear-cache', async () => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.webContents.session.clearCache()
      await mainWindow.webContents.session.clearStorageData({ storages: ['cachestorage', 'shadercache', 'serviceworkers'] })
    }
    for (const session of accounts.all) session.clearMediaCaches()
    await Promise.all(accounts.all.map(session => session.userpics.clear()))
    await Promise.all(accounts.all.map(session => session.mediaFiles.clear()))
    return (await Promise.all(accounts.all.map(session => session.files.clear()))).reduce((sum, count) => sum + count, 0)
  })
  handle('replace-attachment-image', (uid, chatId, id, itemId, bytes) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength >= 10 * 1024 * 1024) throw new Error(tr('준비한 사진을 확인하지 못했습니다.'))
    return accounts.requireActive(identifier(uid)).replaceAttachmentImage(identifier(chatId), identifier(id), identifier(itemId), bytes)
  })
  handle('restore-attachment-image', (uid, chatId, id, itemId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).restoreAttachmentImage(identifier(chatId), identifier(id), identifier(itemId))
  })
  handle('edit-attachment-video', (uid, chatId, id, itemId, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
    const start = value.start, end = value.end, preset = value.preset, overlay = value.overlay, crop = value.crop === undefined ? undefined : videoCrop(value.crop)
    const png = overlay instanceof Uint8Array && overlay.byteLength > 8 && overlay.byteLength < 10 * 1024 * 1024 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, index) => overlay[index] === byte)
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end - start < 0.5 || end > maxVideoSourceSeconds
      || (preset !== '960x540' && preset !== '1280x720' && preset !== 'medium') || (overlay !== undefined && !png) || crop === null) throw new Error(tr('동영상 편집 내용을 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).editAttachmentVideo(identifier(chatId), identifier(id), identifier(itemId), { start, end, preset, ...(png ? { overlay: overlay as Uint8Array } : {}), ...(crop ? { crop } : {}) })
  })
  handle('press-attachment', (uid, chatId, id) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    accounts.requireActive(identifier(uid)).pressAttachment(identifier(chatId), identifier(id))
  })
  handle('discard-attachment', (uid, id) => { if (accounts.active?.profile.uid === identifier(uid)) accounts.active.discardAttachment(identifier(id)) })
  handle('drop-attachments', (uid, chatId, paths, mode) => {
    if (mode !== 'media' && mode !== 'file') throw new Error(tr('첨부 종류를 확인해 주세요.'))
    // P2 gaps-11 #18: photos past ten go as albums of ten (attachment-staging); files have no album at all, and no cap (D1).
    if (!Array.isArray(paths) || !paths.length || (mode === 'media' && paths.length > maxPhotoSelection) ||
        paths.some(path => typeof path !== 'string' || path.length > 32768 || path.includes('\0') || !isAbsolute(path))) throw new Error(tr('컴퓨터에 저장된 파일을 끌어 놓아 주세요.'))
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 다시 놓아 주세요.'))
    // P2 gaps-59 D2 (history_widget.cpp:710-717 ActivateWindow): a drop from another app brings the window forward, so its box takes the keys.
    showWindow()
    return accounts.requireActive(identifier(uid)).dropAttachments(identifier(chatId), paths, mode)
  })
  // A picture on the clipboard has no file to point at, so its bytes come through (HistoryWidget::canSendFiles).
  handle('paste-attachments', (uid, chatId, items) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 다시 붙여넣어 주세요.'))
    if (!Array.isArray(items) || !items.length || items.length > maxPhotoSelection) throw new Error(tr('첨부 목록을 확인해 주세요.'))
    const entries = items.map(item => {
      const value = item as { name?: unknown; bytes?: unknown }
      if (typeof value.name !== 'string' || value.name.length > 260 || !(value.bytes instanceof Uint8Array) || !value.bytes.byteLength || value.bytes.byteLength >= 50 * 1024 * 1024) {
        throw new Error(tr('붙여넣은 사진을 확인하지 못했습니다.'))
      }
      return { name: value.name, bytes: value.bytes }
    })
    return accounts.requireActive(identifier(uid)).pasteAttachments(identifier(chatId), entries)
  })
  // P2 gaps-6 #5 (tdesktop sendTextAsFile): a paste past one message becomes a «message.txt» selection, never text sent.
  handle('paste-text-file', (uid, chatId, text) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제한 뒤 다시 붙여넣어 주세요.'))
    if (typeof text !== 'string' || !text.length || text.length > 50 * 1024 * 1024) throw new Error(tr('첨부 목록을 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).pasteTextFile(identifier(chatId), text)
  })
  handle('send-attachment', (uid, chatId, id, caption, itemIds, reply, video, silent, later, more) => {
    if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > maxAlbumPhotos || new Set(itemIds).size !== itemIds.length) throw new Error(tr('첨부 목록을 확인해 주세요.'))
    return accounts.requireActive(identifier(uid)).sendAttachment(identifier(chatId), identifier(id), draftText(caption), itemIds.map(identifier), replyBinding(reply), videoFacts(video), silent === true, attachmentLater(later), more === true)
  })
  handle('close-media', (uid, requestId) => {
    if (accounts.active?.profile.uid === identifier(uid)) accounts.active.closeMedia(identifier(requestId))
  })
  // D16: asked where (the save dialog, opening in the chosen folder) or saved straight into that folder under a name not
  // taken there — tdesktop's «Ask download path for every file» (core_settings.h _askDownloadPath).
  // Review 12-04 09:1x P3: refused while locked — asked then, and again when the place is chosen (a video still being
  // completed when the app locked) — as choosing the folder is; a straight save never replaces a file (placeNew).
  // P2 gaps-21 ★13: a save answers a one-time token for the file it wrote (its toast shows it in its folder), or false.
  const savePlace = async (name: string): Promise<SaveTarget | null> => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!mainWindow || mainWindow.isDestroyed()) return null
    const folder = downloadFolder.get().path, file = basename(name)
    if (downloadAsk(settings.preferences.askDownloadPath)) {
      // Over the viewer when it is there: a sheet of the chat window would lie under it (#516).
      const result = await dialog.showSaveDialog(viewerSurface?.window ?? mainWindow, { title: tr('첨부 저장'), defaultPath: join(folder, file), buttonLabel: tr('저장'), properties: ['showOverwriteConfirmation'] })
      return result.canceled ? null : result.filePath ?? null
    }
    return { path: join(folder, uniqueDownloadName(file, candidate => existsSync(join(folder, candidate)))), exclusive: true }
  }
  handle('save-media', async (uid, requestId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    let chosen = null as string | null
    const saved = await accounts.requireActive(identifier(uid)).media.save(identifier(requestId), async name => {
      const target = await savePlace(name); chosen = typeof target === 'string' ? target : target?.path ?? null; return target
    })
    return saved && chosen ? savedFiles.remember(chosen) : false
  })
  // #365: the profile photo on screen, by the same choice of place.
  handle('save-picture', async bytes => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const path = await savePicture(bytes, savePlace)
    return path ? savedFiles.remember(path) : false
  })
  handle('show-saved-file', token => {
    if (screenLocked) return false
    return savedFiles.show(token, path => shell.showItemInFolder(path))
  })
  // D16: the folder a save goes to — shown, chosen only through this picker, or put back to the Downloads folder.
  handle('download-folder', () => downloadFolder.get())
  handle('choose-download-folder', async () => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!mainWindow || mainWindow.isDestroyed()) return downloadFolder.get()
    const result = await dialog.showOpenDialog(mainWindow, { title: tr('저장 위치'), defaultPath: downloadFolder.get().path, properties: ['openDirectory', 'createDirectory'] })
    if (!result.canceled && result.filePaths[0]) downloadFolder.set(result.filePaths[0])
    return downloadFolder.get()
  })
  handle('reset-download-folder', () => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    downloadFolder.reset(); return downloadFolder.get()
  })
  handle('message-actions', (uid, chatId) => accounts.requireActive(identifier(uid)).messageActions(identifier(chatId)))
  handle('mutate-message', (uid, chatId, request) => accounts.requireActive(identifier(uid)).mutateMessage(identifier(chatId), actionRequest(request)))
  handle('check-message-action', (uid, chatId, id) => accounts.requireActive(identifier(uid)).checkMessageAction(identifier(chatId), identifier(id)))
  handle('dismiss-message-action', (uid, chatId, id) => accounts.requireActive(identifier(uid)).dismissMessageAction(identifier(chatId), identifier(id)))
  handle('reply-shown', (uid, chatId, messageId) => accounts.requireActive(identifier(uid)).replyShown(identifier(chatId), identifier(messageId)))
  handle('mark-reaction-visible', (uid, chatId, messageId) => {
    if (screenLocked) return false
    return accounts.requireActive(identifier(uid)).markReactionVisible(identifier(chatId), identifier(messageId))
  })
  handle('mark-visible-read', (uid, chatId, revision, messageId) => {
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new Error(tr('잘못된 표시 위치입니다.'))
    return accounts.requireActive(identifier(uid)).markVisibleRead(identifier(chatId), revision, identifier(messageId))
  })
  handle('mark-bottom-read', (uid, chatId, revision) => {
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new Error(tr('잘못된 표시 위치입니다.'))
    return accounts.requireActive(identifier(uid)).markBottomRead(identifier(chatId), revision)
  })
  handle('draft', (uid, chatId) => accounts.requireActive(identifier(uid)).draft(identifier(chatId)))
  // 1-07 release review ④: the words a photo box took go back to the chat's draft of their own account, which may no longer be
  // the active one (the box closed by an account change, composer-text.ts giveBack).
  handle('give-back-composer-words', (uid, chatId, text) => accounts.get(identifier(uid))?.giveBackComposerWords(identifier(chatId), draftText(text)) ?? false, true)
  handle('word-targets', uid => accounts.requireActive(identifier(uid)).wordTargets())
  handle('put-words', (uid, chatId, text) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).putWords(identifier(chatId), draftText(text))
  })
  handle('pin-message', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).pinMessage(pinMessageRequest(raw))
  })
  handle('jump-pinned', (uid, chatId, messageId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).jumpPinned(identifier(chatId), identifier(messageId))
  })
  handle('reply-draft', (uid, chatId) => accounts.requireActive(identifier(uid)).replyDraft(identifier(chatId)))
  // B343: one route for both (translationRoute): this Mac's helper, the server, or none. On the server's route the menu
  // offers «번역» for any received text — the server judges the language, as Telegram's does.
  // #119: `target` — the language chosen for the room (renderer app/translate-target.ts), one of the 30 or the app's.
  handle('translation-gate', async (uid, chatId, messageId, target) => {
    if (screenLocked) return false
    const session = accounts.requireActive(identifier(uid)), route = translationRouteOf(session)
    const text = session.translationSource(identifier(chatId), identifier(messageId))
    return route === 'device' ? translator.differs(text, translationTarget(normalizeTranslateTarget(target))) : route === 'server'
  })
  handle('translate-message', async (uid, chatId, messageId, target) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    const session = accounts.requireActive(identifier(uid)), route = translationRouteOf(session), id = identifier(messageId)
    if (route === 'server') return (await session.translateOnServer(identifier(chatId), [id], normalizeTranslateTarget(target) ?? undefined))[id] ?? { status: 'failed' }
    if (route === 'none') return { status: 'unavailable' }
    return translator.translate(session.translationSource(identifier(chatId), id), translationTarget(normalizeTranslateTarget(target)))
  })
  // B343: «전체번역» on the server's route — the messages on screen in one request (up to 20 each, ServerTranslator).
  handle('translate-messages', async (uid, chatId, messageIds, target) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (!Array.isArray(messageIds) || !messageIds.length || messageIds.length > 100) throw new Error(tr('번역할 수 있는 메시지가 아닙니다.'))
    const session = accounts.requireActive(identifier(uid))
    if (translationRouteOf(session) !== 'server') return {}
    return session.translateOnServer(identifier(chatId), [...new Set(messageIds.map(id => identifier(id)))], normalizeTranslateTarget(target) ?? undefined)
  })
  // #119 (review 11-29 23:4x): the languages a room may be translated into on this route — on the Mac's own, those Apple
  // translates here (ready or to download), asked of the helper once; on the server's, its table; none, nothing.
  handle('translation-languages', async uid => {
    const route = translationRouteOf(accounts.requireActive(identifier(uid)))
    return translateLanguages(route, route === 'device' ? await translator.availability(translateTargets) : null)
  })
  // System Settings › General › Language & Region › Translation Languages
  handle('open-translation-settings', () => openLink('x-apple.systempreferences:com.apple.Localization-Settings.extension'))
  // B487b: «설정 열기» after a refused microphone or camera — the system's page for that device, chosen here only.
  handle('open-device-settings', device => {
    const address = device === 'microphone' || device === 'camera' ? deviceSettingsAddress(device, process.platform) : null
    if (!address) throw new Error(tr('이 컴퓨터에서는 설정을 열 수 없습니다.'))
    return openLink(address)
  })
  // A10 §4 «자세히·이의 제기» / «도움»: a new mail to the operator naming the account, the app and the system (Telegram
  // SendToBannedHelp). Any saved account may ask — a banned one is not connected.
  handle('operator-mail', (uid, sanction, until) => {
    // A saved account, or the one a sign-in was just refused for (the screen's account), or none yet.
    const entry = authentication.entrySnapshot.account
    const state = uid === '' ? { uid: '', userId: '' } : accountStates().find(item => item.uid === identifier(uid))
      ?? (entry?.uid === identifier(uid) ? { uid: entry.uid, userId: entry.userId } : undefined)
    if (!state || (sanction !== 'restricted' && sanction !== 'banned')) throw new Error(tr('계정을 다시 선택해 주세요.'))
    const system = `${process.platform === 'darwin' ? 'macOS' : process.platform === 'win32' ? 'Windows' : process.platform} ${process.getSystemVersion()}`
    return openLink(operatorMailURL(sanction, { uid: state.uid, userId: state.userId, appVersion: app.getVersion(), system,
      until: typeof until === 'number' && Number.isSafeInteger(until) && until > 0 ? until : null }))
  })
  // A link pressed in a message (Telegram's UrlClickHandler::Open): only web, file transfer and mail addresses
  // leave the app, so a message can never start another program through a custom scheme.
  // reCAPTCHA's notice lives on the sign-in screen now that the check itself is not shown: Google's two pages only.
  handle('open-recaptcha-terms', which => openLink(which === 'terms' ? 'https://policies.google.com/terms' : 'https://policies.google.com/privacy'))
  handle('open-message-link', raw => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof raw !== 'string' || !raw || raw.length > 4096) throw new Error(tr('링크를 열 수 없습니다.'))
    let url: URL
    try { url = new URL(raw) } catch { throw new Error(tr('링크를 열 수 없습니다.')) }
    if (!['http:', 'https:', 'ftp:', 'mailto:'].includes(url.protocol)) throw new Error(tr('링크를 열 수 없습니다.'))
    return openLink(url.href)
  })
  // P2 gaps-11 #3: the one who made a poll ends it (session.closePoll).
  handle('close-poll', (uid, chatId, messageId, version) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    if (typeof version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(version)) throw new Error(tr('최신 메시지를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).closePoll(identifier(chatId), identifier(messageId), version)
  })
  handle('select-reply', (uid, chatId, messageId, version) => {
    if (typeof version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(version)) throw new Error(tr('최신 메시지를 다시 선택해 주세요.'))
    return accounts.requireActive(identifier(uid)).selectReply(identifier(chatId), identifier(messageId), version)
  })
  handle('cancel-reply', (uid, chatId, selectionId) => accounts.requireActive(identifier(uid)).cancelReply(identifier(chatId), identifier(selectionId)))
  handle('save-draft', (uid, chatId, text) => accounts.requireActive(identifier(uid)).saveDraft(identifier(chatId), draftText(text)), true)
  // #166 G16: every draft of this account, here and on its other devices.
  handle('clear-all-drafts', uid => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).clearAllDrafts()
  })
  // #713 · #714: an edit's words and an inquiry room's, on this device (shared/field-drafts.ts).
  handle('save-field-draft', async (uid, field, room, draft) => { await accounts.requireActive(identifier(uid)).saveFieldDraft(fieldDraftKind(field), identifier(room), fieldDraft(draft)) }, true)
  handle('field-draft', (uid, field, room) => accounts.requireActive(identifier(uid)).fieldDraft(fieldDraftKind(field), identifier(room)))
  handle('edit-draft', (uid, chatId) => accounts.requireActive(identifier(uid)).editDraft(identifier(chatId)))
  // B530: a room left (or the app going away) sends its waiting cloud draft at once.
  handle('push-draft', (uid, chatId) => accounts.requireActive(identifier(uid)).pushDraft(identifier(chatId)), true)
  handle('take-cloud-draft', (uid, chatId, text) => accounts.requireActive(identifier(uid)).takeCloudDraft(identifier(chatId), draftText(text)))
  handle('app-badge-drawn', (key, dataURL) => {
    if (typeof key !== 'string' || key.length > 20 || typeof dataURL !== 'string' || dataURL.length > 200000 || !dataURL.startsWith('data:image/png;base64,')) return
    desktopShell.overlayDrawn(key, dataURL)
  })
  handle('app-badge-failed', (key, name) => {
    if (typeof key !== 'string' || key.length > 20 || typeof name !== 'string') return
    desktopShell.overlayFailed(key, name)
  })
  handle('complete-close', (id, success) => { if (pendingClose?.id === identifier(id)) pendingClose.finish(success === true) }, true)
  handle('send-text', (uid, chatId, text, id, reply, silent, event, note) => accounts.requireActive(identifier(uid)).sendText(identifier(chatId), draftText(text), identifier(id), replyBinding(reply), silent === true, sentEvent(event), sentNote(note)))
  handle('send-poll', (uid, chatId, poll, id, reply) => accounts.requireActive(identifier(uid)).sendPoll(identifier(chatId), sentPoll(poll), identifier(id), replyBinding(reply)))
  handle('schedule-event-reminder', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).scheduleEventReminder(eventReminderRequest(raw))
  })
  handle('send-deferred', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).sendDeferred(deferredSendRequest(raw))
  })
  // Contract F-forward «다름 5»: the field's forward queued after the text, once forward_media_share is on.
  handle('schedule-forward-draft', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).scheduleForwardDraft(forwardScheduleRequest(raw))
  })
  handle('forward-schedule-available', uid => accounts.requireActive(identifier(uid)).forwardScheduleAvailable())
  // Contract «다름 6»: the share box's send menu queues the forward into the chats chosen.
  handle('schedule-forward-sheet', (uid, raw) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).scheduleForwardSheet(forwardSheetScheduleRequest(raw))
  })
  // The one 1:1 chosen in the share box: its last seen is watched while the box is open («온라인시 보내기»).
  handle('share-presence-peers', (uid, raw) => {
    if (!Array.isArray(raw) || raw.length > maxForwardTargets) throw new Error(tr('전달할 다른 대화를 확인해 주세요.'))
    const id = identifier(uid), list = raw.map(identifier)
    // Self-review ①: the box's clear is taken whatever the state — under the lock (a schedule under way may close the box
    // there), and for an account no longer the active one (the layers close after a switch).
    if (!list.length) { accounts.all.find(session => session.profile.uid === id)?.presence.setPeers('share', []); return }
    if (screenLocked) return
    const session = accounts.requireActive(id)
    session.presence.setPeers('share', session.directPeers(list))
  })
  // The composer says whether its person is typing; nothing leaves this device when «입력 중 표시 보내기» is off.
  handle('report-typing', (uid, chatId, typing) => {
    if (screenLocked || typeof typing !== 'boolean') return
    const account = accounts.active
    if (!account || account.profile.uid !== identifier(uid)) return
    if (typing && !settings.preferences.sendTypingIndicator) return
    account.reportTyping(identifier(chatId), typing)
  })
  handle('cancel-deferred', (uid, chatId, kind, messageId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).cancelDeferred(identifier(chatId), deferredKind(kind), identifier(messageId))
  })
  handle('retry-deferred', (uid, chatId, kind, messageId) => {
    if (screenLocked) throw new Error(tr('화면 잠금을 해제해 주세요.'))
    return accounts.requireActive(identifier(uid)).retryDeferred(identifier(chatId), deferredKind(kind), identifier(messageId))
  })
  handle('retry-message', (uid, chatId, id) => accounts.requireActive(identifier(uid)).retry(identifier(chatId), identifier(id)))
  handle('outgoing', async(uid, chatId) => {const account=accounts.requireActive(identifier(uid)),target=identifier(chatId),value=await account.outgoing(target);voiceQueuePreviews.observe(account.profile.uid,target,value);return value})
  handle('discard-outgoing', (uid, chatId, id) => accounts.requireActive(identifier(uid)).discard(identifier(chatId), identifier(id)))
}

// Api::Updates::updateOnline (Telegram Desktop, mtproto_config defaults): the account shown in a
// focused, visible window is online until the user is idle for offlineIdleTimeout; after the window
// loses focus it stays online for offlineBlurTimeout. Other accounts on this device are offline.
const offlineBlurTimeout = 5000, onlineUpdatePeriod = 120000
let presenceTimer: ReturnType<typeof setTimeout> | null = null, presenceBlurUntil = 0
// Review 11:1x ①: the same look at the idle time tells the reads when the person went away or came back — tdesktop's
// isIdle is set by updateOnline and ended by checkIdleFinish (api_updates.cpp:1005-1012 · :1064-1074), and coming back
// the window reads what it shows (window_controller.cpp:189-194).
const readingIdle = new IdleWatch()
// #554 (rejoin review 12-23 W4): the window goes to another account the same way from the menu and from a notification — the
// account left lets go of the videos it chose for a channel post, as on a switch (ee69e0e8), then the window shows the other.
function windowToAccount(uid: string): void {
  const left = accounts.active?.profile.uid
  if (left && left !== uid) channelPostVideoInputs.releaseAll(left)
  accounts.setActive(uid); authentication.select(uid); void credentialVault.setActive(uid); void publish(); updatePresence()
}
function updatePresence(): void {
  if (presenceTimer) clearTimeout(presenceTimer)
  presenceTimer = null
  const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null
  const shown = shutdown === 'running' && !screenLocked && !systemSuspended && Boolean((window?.isVisible() || viewerSurface?.seen) && !window?.isMinimized())
  const focused = Boolean(window?.isFocused() || viewerSurface?.focused), now = Date.now(), idle = powerMonitor.getSystemIdleTime() * 1000
  const online = shown && (focused || now < presenceBlurUntil) && !systemIdle(idle)
  if (readingIdle.changed(idle)) {
    for (const session of accounts.all) session.readingActivityChanged()
    emit({ type: 'reading-idle', idle: readingIdle.value })
  }
  const activeUid = accounts.active?.profile.uid
  // 1-21 release review ⑦: a locked app or an account not the active one watches nobody's status.
  for (const session of accounts.all) { session.presence.setOnline(online && session.profile.uid === activeUid); session.presence.setWatching(!screenLocked && session.profile.uid === activeUid) }
  if (shown) accounts.active?.presence.prepare()
  if (shutdown !== 'running') return
  // Online: look again before the idle limit or the blur grace ends. Idle in a focused window:
  // Updates::checkIdleFinish polls every 900 ms for the user to come back.
  const wait = online ? Math.max(1000, Math.min(onlineUpdatePeriod, offlineIdleTimeout - idle, focused ? onlineUpdatePeriod : presenceBlurUntil - now)) : shown && focused ? 900 : 0
  if (wait > 0) presenceTimer = setTimeout(updatePresence, wait)
}
// iOS maxDeviceAccounts / server device slots: two accounts, four with premium.
function maxAccounts(): number { return accounts.active?.selfProfile.snapshot.profile?.premium ? 4 : 2 }
// B348 (Windows PC 10-14 17:3x: the tray said «Morse» with unread messages — the count was 0): an account counts once
// its chat list is here, whatever its socket is doing. The badge and the accounts list took only accounts whose socket was
// «ready»; the socket ends every few minutes server-side and a send goes by Firestore meanwhile, so a list on screen could
// count as nothing. tdesktop counts from the chats it has, connected or not (Domain::updateUnreadBadge,
// main_domain.cpp:302-314). The socket's state stays in badge-check.log, for what it tells about the connection.
function countsInBadge(session: { readStatus: string }): boolean { return session.readStatus === 'ready' }
function badgeDialogs(uid: string, dialogs: DialogSummary[]): DialogSummary[] { return countedDialogs(dialogs, uid, id => putAwayInquiryRows.get(uid)?.has(id) ?? false) }
// Backlog #347: a saved account with no session shows its own photo from its cache file (saved-account-photos.ts).
const savedAccountPhotos = new SavedAccountPhotos(join(app.getPath('userData'), 'accounts'), () => localKey?.ready ? localKey.hex() : null, () => { void publish() })
function accountStates(): AccountAuthState[] {
  const activeUid = accounts.active?.profile.uid ?? null
  return authentication.states().map(state => {
    const session = accounts.get(state.uid), own = session?.account
    // B353: the same count as the Dock's, for this account (accountBadgeState, tdesktop unreadWithMentionsBadge).
    const badge = session && countsInBadge(session) ? accountBadgeState(state.uid, badgeDialogs(state.uid, session.dialogs()), settings?.preferences.badgeMode ?? 'messages', settings?.preferences.badgeIncludeMuted ?? true, session.accountPreferences()) : { count: 0, muted: false }
    // Each account's own photo, as Settings::AccountsList paints every account's userpic.
    // #347: without one (the start screen's saved accounts), the photo its session last confirmed, from its cache file.
    const photo = session?.selfProfile.snapshot.photo
    // Review 12-16 00:1x: under the app lock nothing of it is read or kept — the lock screen comes first (main-window.tsx), as
    // tdesktop's passcode screen stands before the accounts list; a passcode-sealed local key is not there yet either.
    const hidden = Boolean(session) || !appLock || appLock.locked
    if (hidden) savedAccountPhotos.drop(state.uid)
    const url = photo?.status === 'ready' ? photo.url : hidden ? null : savedAccountPhotos.url(state.uid)
    return { ...state, userId: own?.userId || state.userId, displayName: own?.displayName || state.displayName, connected: Boolean(session), active: state.uid === activeUid, unread: badge.count, unreadMuted: badge.muted,
      photo: url }
  })
}
async function changePreferences(update: Partial<Preferences>): Promise<void> {
  if (update.closeToTrayChoice === true && (process.platform !== 'win32' || !desktopShell.status().trayAvailable)) throw new Error(tr('시스템 트레이를 사용할 수 없습니다.'))
  // B378 ③ (Windows only): «start minimized» never over a local passcode (settings_advanced.cpp:675-678, :733-739), and
  // the start with Windows is the system's to take: the setting keeps what it said (AutostartToggle done, :698-716), and
  // «start minimized» goes off with it.
  if ((update.autoStart !== undefined || update.startMinimized !== undefined) && process.platform !== 'win32') throw new Error(tr('Windows에서만 사용할 수 있습니다.'))
  if (update.startMinimized === true && appLock?.enabled) throw new Error(tr('앱 잠금이 켜져 있으면 최소화된 상태로 시작할 수 없어요. 앱 잠금을 먼저 꺼 주세요.'))
  if (update.autoStart !== undefined) {
    const enabled = toggleAutostart(update.autoStart)
    if (update.autoStart && !enabled) emit({ type: 'error', message: tr('Windows 시작 시 실행을 설정하지 못했습니다.') })
    update.autoStart = enabled
    if (!enabled) update.startMinimized = false
  }
  const owner = update.chatBackground ? backgroundPhotoOwner({ kind: 'device' }) : undefined
  const photo = update.chatBackground?.preset === 'photo' ? backgroundPhotos.forSave(owner!, update.chatBackground.photoId) : undefined
  try { await settings.update(update, photo, owner?.validate) }
  finally { photo?.fill(0) }
  await preferencesApplied(update)
}
// B378 ①: the tray's or the Dock's notifications line (toggledNotifications), applied as the settings' own switch is.
async function toggleNotificationsFromMenu(from: NotificationsMenu): Promise<void> {
  if (!settings || shutdown !== 'running') return
  const { update, flashRemembered } = toggledNotifications(settings.preferences, settings.trayFlashRemembered, from)
  try { await settings.updateFromTray(update, flashRemembered); await preferencesApplied(update) }
  catch { emit({ type: 'error', message: tr('설정을 저장하지 못했습니다.') }) }
}
async function preferencesApplied(update: Partial<Preferences>): Promise<void> {
  // gaps-3 #4: the name box, on a line of its own so the line below stays as other branches change it.
  if ('showNotificationName' in update) for (const session of accounts.all) session.notificationPreferencesChanged()
  // #161: every account's cache takes the new size and time at once.
  if ('cacheLimits' in update) for (const session of accounts.all) session.cacheLimitsChanged()
  // #616: what automatic download held back on screen is asked for once it is allowed (a chat's photos ask by themselves, message.tsx).
  if ('autoDownload' in update) for (const session of accounts.all) { session.channelHome.images.allowedMore(); session.channels.posts.pictures.allowedMore(); session.postCards.pictures.allowedMore() }
  if ('notifications' in update || 'flashOnNotification' in update || 'showNotificationPreview' in update || 'notifyPersonal' in update || 'notifyGroup' in update || 'notifyChannel' in update || 'inAppNotifications' in update) for (const session of accounts.all) session.notificationPreferencesChanged()
  // P2 gaps 3 #5: turned off, the accounts not in use take their notices back (tdesktop settings_notifications.cpp:921-931).
  if ('notifyAllAccounts' in update && !settings.preferences.notifyAllAccounts) for (const session of accounts.all) if (session !== accounts.active) session.notificationPreferencesChanged()
  if ('spellCheck' in update && mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.session.setSpellCheckerEnabled(settings.preferences.spellCheck)
  applyTheme()
  await publish()
}
function updateDesktopShell(): void {
  if (!settings) return
  // B348: which accounts the count can see, by their states only (badge-check.log).
  if (process.platform === 'win32') recordBadgeStep('accounts', { all: accounts.all.length, states: accounts.all.map(session => `${session.state}/${session.readStatus}`).join(','), locked: screenLocked, running: shutdown === 'running' })
  desktopShell.update(settings.preferences, accounts.all.filter(countsInBadge)
    .map(session => ({ uid: session.profile.uid, dialogs: badgeDialogs(session.profile.uid, session.dialogs()), categories: session.accountPreferences() })), shutdown === 'running' && !screenLocked, Boolean(appLock?.locked))
}
function updateScreenProtection(): void {
  const wasLocked = screenLocked
  screenLocked = screenIsLocked || systemSuspended || userInactive || Boolean(appLock?.locked)
  if (screenLocked) appWasLocked = Boolean(appLock?.locked) || (wasLocked && appWasLocked)
  if (screenLocked) { voiceQueuePreviews.clear();voiceCaptures.lock();storySavedAudio.clear(); storyAudioInputs.clear(); storySavedVideos.clear(); storyVideoInputs.clear(); channelPostVideoInputs.releaseAll(); backgroundPhotos.clear() }
  emit({ type: 'background-photo-availability', available: !screenLocked })
  if (screenLocked) viewerSurface?.close()
  if (screenLocked) { contextMenus.close(); accounts.active?.cancelSearch() }
  if (screenLocked) clearProfilePhotoCache()
  // An Apple/Google identity shown for a recovery code (A3 §9) does not outlive a lock.
  if (screenLocked) backupRotations?.dropProofs()
  for (const session of accounts.all) {
    session.selfProfile.setLocked(screenLocked); session.contacts.setLocked(screenLocked); session.setLocked(screenLocked, Boolean(appLock?.locked))
    session.notificationLockChanged(); session.readingActivityChanged()
  }
  if (!screenLocked) { voiceCaptures.unlock(); if (voiceKeptUnsaid) sayVoiceKept() }
  updatePresence()
  // B288: unlocked — the window shows the list once the pictures it was drawing are back from the cache file (a short wait
  // at most), so the list does not come back blank.
  if (wasLocked && !screenLocked) void Promise.race([Promise.all(accounts.all.map(session => session.restoreLockedPictures())), new Promise(resolve => setTimeout(resolve, 300))]).finally(() => { recordUnlockRows(); void publish() })
  else void publish()
}
// B590: what the first list after an unlock draws — of the rows on screen with a picture, how many carry it ready
// (counts only, avatar-check.log; an identical line is not written twice).
function recordUnlockRows(): void {
  const avatars = accounts.active?.dialogAvatars
  if (!avatars) return
  const shown = avatars.visibleIds().map(id => avatars.snapshot(id)).filter(value => value !== null)
  recordAvatarStep('dialogs', '', 'unlock-first-list', `ready ${shown.filter(value => value.status === 'ready').length} of ${shown.length} pictured rows`)
}
function appLockSnapshot(): AppLockSnapshot {
  return appLock?.snapshot(touchIdAvailable) ?? { enabled: false, locked: false, autoLock: 3600, systemUnlock: 'none', systemUnlockEnabled: false, systemUnlockAllowed: false }
}
function requireLocalKey(): LocalDataKey {
  if (!localKey) throw new Error(tr('잠시 후 다시 시도해 주세요.'))
  return localKey
}
function requireAppLock(): AppLock {
  if (!appLock) throw new Error(tr('잠시 후 다시 시도해 주세요.'))
  return appLock
}
function cancelAutoLock(): void {
  if (autoLockTimer) clearTimeout(autoLockTimer)
  autoLockTimer = null; shouldLockAt = 0
}
// Core::Application::lockByPasscode
function lockApp(): void {
  if (!appLock?.enabled || appLock.locked) return
  // #1233: a window asked for while the app was open does not stand over the lock screen, which asks for itself.
  touchPrompt.cancel(); appLock.lock(); cancelAutoLock(); updateScreenProtection()
}
// Core::Application::checkAutoLock: lock after the chosen time without system input, or when the
// timer fires more than three seconds late (kAutoLockTimeoutLateMs, e.g. the computer slept).
function checkAutoLock(): void {
  if (!appLock?.enabled || appLock.locked || !accounts.active || shutdown !== 'running') { cancelAutoLock(); return }
  const now = Date.now(), lockInMs = appLock.autoLockSeconds * 1000, idle = powerMonitor.getSystemIdleTime() * 1000
  if (idle >= lockInMs || (shouldLockAt > 0 && now > shouldLockAt + 3000)) { lockApp(); return }
  if (autoLockTimer) clearTimeout(autoLockTimer)
  shouldLockAt = now + lockInMs - idle
  autoLockTimer = setTimeout(() => { autoLockTimer = null; checkAutoLock() }, lockInMs - idle)
}
function refreshScreenLock(): void {
  const state = powerMonitor.getSystemIdleState(1)
  if (state === 'locked') screenIsLocked = true
  else if (state === 'active' || state === 'idle') screenIsLocked = false
}
// Nothing can be shown until the start-up sequence has built what a window needs, and the window it
// opens is coming with it (createWindow at the end of app.whenReady). `settings` is set several awaits
// earlier than the rest, so an activation landing in that gap — a dock click, a second launch, a
// morse:// link — reached createWindow with windowState still undefined and ended the launch with «A
// JavaScript error occurred in the main process: Cannot read properties of undefined (reading
// 'initial')». A link that arrives first is kept in pendingSchemeLink and taken by the window when it
// opens, so nothing is lost by refusing here.
// B374: the window goes away and the app keeps running — to the tray on Windows, where the first time one balloon says so
// (DesktopShell.showTrayHint, tdesktop showTrayMessage); on macOS as a closed window does.
function hideToTray(window: BrowserWindow): void {
  void windowState.save(); window.hide()
  if (!settings.trayHintSeen && desktopShell.showTrayHint()) void settings.markTrayHintSeen().catch(() => {})
  viewerSurface?.close()
}
function showWindow(): void {
  if (shutdown !== 'running' || !windowsReady) return
  if (!mainWindow || mainWindow.isDestroyed()) { createWindow(); return }
  // #717: a page that crashed left an empty window; asked for again, it is read anew (did-finish-load tells it what it needs).
  if (mainWindow.webContents.isCrashed()) mainWindow.webContents.reload()
  windowState.show()
}
// P2 gaps-17 #10 (global_menu_mac.mm:350-360 → AboutBox): «Morse 정보» opens the app's own about screen (Settings › about: version,
// update, licence, notices) in an open account window; at sign-in or under the lock, the system panel as before.
function showAbout(): void {
  if (shutdown === 'running' && !screenLocked && accounts.active && mainWindow && !mainWindow.isDestroyed()) { windowState.show(); emit({ type: 'show-about' }); return }
  app.showAboutPanel()
}
// #667: a link or a notification opens something in the chat window, so a viewer over it goes first, as tdesktop's does
// (window_session_controller.cpp:428, mainwidget.cpp:1482 hideMediaView). The Dock and the tray bring both back as they were.
function showForTarget(): void { viewerSurface?.close(); showWindow() }
function shortcut(command: ShortcutCommand): void {
  if (shutdown !== 'running' || screenLocked || contextMenus.open || !mainWindow || mainWindow.isDestroyed()) return
  // Account proof and native dialogs own their keyboard focus while they are open.
  if (BrowserWindow.getFocusedWindow() !== mainWindow) return
  emit({ type: 'shortcut', command })
}
// A notification of another account switches the window to that account first (Telegram).
function openNotificationChat(uid: string, chatId: string, messageId?: string): void {
  const owner = accounts.get(uid)
  // P2 gaps-36 #1 (notifications_manager.cpp:1333-1340): locked, the window comes to its lock screen and every notification
  // goes — nothing of the chat is opened behind the lock.
  if (screenLocked && shutdown === 'running') { showWindow(); for (const session of accounts.all) session.clearNotifications(); return }
  const valid = (): boolean => Boolean(owner && accounts.get(uid) === owner &&
    owner.readStatus === 'ready' && !screenLocked && shutdown === 'running' &&
    owner.dialogs().some(dialog => dialog.id === chatId && dialog.participantUids.includes(uid) && dialog.kind !== 'secret'))
  if (!valid()) return
  showForTarget()
  // P2 gaps-63 (main_domain.cpp:557-565): another account's open goes to the window unswitched — it switches as the accounts list does, a recording asked about first.
  const send = (): void => { if (valid()) emit({ type: 'open-notification-chat', accountUid: uid, chatId, ...messageId ? { messageId } : {} }) }
  if (mainWindow?.webContents.isLoadingMainFrame()) mainWindow.webContents.once('did-finish-load', send)
  else send()
}
// A 1:1 inquiry room opens beside its channel, as pressing its row in the list does.
function openNotificationInquiry(uid: string, channelId: string, inquiryId: string): void {
  const owner = accounts.get(uid)
  // P2 gaps-36 #1 (notifications_manager.cpp:1333-1340): locked, the window comes to its lock screen and every notification
  // goes — nothing of the chat is opened behind the lock.
  if (screenLocked && shutdown === 'running') { showWindow(); for (const session of accounts.all) session.clearNotifications(); return }
  const valid = (): boolean => Boolean(owner && accounts.get(uid) === owner && owner.readStatus === 'ready' && !screenLocked && shutdown === 'running')
  if (!valid()) return
  showForTarget()
  // P2 gaps-63 (main_domain.cpp:557-565): another account's open goes to the window unswitched — it switches as the accounts list does, a recording asked about first.
  const send = (): void => { if (valid()) emit({ type: 'open-notification-inquiry', accountUid: uid, channelId, inquiryId }) }
  if (mainWindow?.webContents.isLoadingMainFrame()) mainWindow.webContents.once('did-finish-load', send)
  else send()
}
// B515: a join request approved — the window shows that account's channel, as a channelJoinApproved push opens it.
function openNotificationChannel(uid: string, channelId: string): void {
  const owner = accounts.get(uid)
  // P2 gaps-36 #1 (notifications_manager.cpp:1333-1340): locked, the window comes to its lock screen and every notification
  // goes — nothing of the chat is opened behind the lock.
  if (screenLocked && shutdown === 'running') { showWindow(); for (const session of accounts.all) session.clearNotifications(); return }
  const valid = (): boolean => Boolean(owner && accounts.get(uid) === owner && owner.readStatus === 'ready' && !screenLocked && shutdown === 'running')
  if (!valid()) return
  showForTarget()
  // P2 gaps-63 (main_domain.cpp:557-565): another account's open goes to the window unswitched — it switches as the accounts list does, a recording asked about first.
  const send = (): void => { if (valid()) emit({ type: 'open-notification-channel', accountUid: uid, channelId }) }
  if (mainWindow?.webContents.isLoadingMainFrame()) mainWindow.webContents.once('did-finish-load', send)
  else send()
}
// D19 (#174; tdesktop platform/mac/specific_mac.mm:459-469 PreventsQuit): on macOS a ⌘Q on the keyboard quits only when
// held or pressed twice, with a panel saying so (shared/shortcuts.ts ConfirmQuit) — unless turned off. The menu clicked,
// the Dock's «Quit» or an update's restart quit at once, as there (only a key press is asked about).
const confirmQuit = new ConfirmQuit()
const quitPanel = new QuitPanel()
let quitPanelTimer: ReturnType<typeof setTimeout> | undefined
function quitStep(step: QuitStep, sees: boolean): void {
  if (!step) return
  clearTimeout(quitPanelTimer)
  if (step === 'quit') { quitPanel.close(); app.quit() }
  else if (step === 'hide') quitPanel.hide()
  else {
    quitPanel.show(tr('종료하려면 ⌘Q를 길게 누르거나 한 번 더 누르세요'))
    // With no release to wait for, the panel goes after tdesktop's kShowDuration.
    if (!sees) quitPanelTimer = setTimeout(() => quitStep(confirmQuit.cancel(), false), quitPanelMs)
  }
}
function quitKeyPressed(repeat: boolean, sees: boolean): void {
  quitStep(confirmQuit.press(Date.now(), repeat, settings?.preferences.macWarnBeforeQuit !== false, sees), sees)
}
function createMenu(): void {
  const platform = process.platform === 'darwin' ? 'macOS' : 'Windows'
  // B283: no menu bar in the window on Windows and Linux (null also takes the bar off every window there).
  if (!applicationMenuShown(platform)) { Menu.setApplicationMenu(null); return }
  const item = (command: ShortcutCommand): MenuItemConstructorOptions => ({
    label: shortcuts[command].label, accelerator: shortcutAccelerator(command, platform), click: () => shortcut(command)
  })
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ label: 'Morse', submenu: [
      { label: tr('Morse 정보'), click: showAbout }, { type: 'separator' },
      item('show-settings'),
      { type: 'separator' }, { role: 'services' }, { type: 'separator' },
      { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
      { label: tr('Morse 종료'), accelerator: 'Command+Q', click: (_item, _window, event) => { if (event.triggeredByAccelerator) quitKeyPressed(false, false); else app.quit() } }
    ] } as MenuItemConstructorOptions] : []),
    { label: tr('파일'), submenu: [
      item('show-chats'), item('show-contacts'), item('show-channels'),
      ...(process.platform !== 'darwin' ? [
        item('show-settings'),
        { role: 'quit', label: tr('Morse 종료') } as MenuItemConstructorOptions
      ] : [{ role: 'close' } as MenuItemConstructorOptions])
    ] },
    { label: tr('편집'), submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' },
      { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
    { label: tr('대화'), submenu: [item('find-dialog'), item('find-message'), { type: 'separator' },
      item('previous-dialog'), item('next-dialog'), item('focus-composer')] },
    // P2 gaps-38 ⑥ (review 00:0x; global_menu_mac.mm:179-203): role items with the app's own words — Electron's are English.
    { label: tr('보기'), submenu: [{ role: 'resetZoom', label: tr('실제 크기') }, { role: 'zoomIn', label: tr('확대', [], 'menu') }, { role: 'zoomOut', label: tr('축소') },
      { type: 'separator' }, { role: 'togglefullscreen', label: tr('전체 화면 전환') }] },
    { label: tr('창'), submenu: [{ role: 'minimize', label: tr('최소화') }, { role: 'zoom', label: tr('확대/축소') }, ...(process.platform === 'darwin' ? [{ role: 'front', label: tr('모두 앞으로 가져오기') } as MenuItemConstructorOptions] : [])] },
    { label: tr('도움말'), submenu: [item('show-shortcuts')] }
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}
// B301: a media viewer is open — its zoom keys are the viewer's, not the page's — and whether it asked for the whole screen.
// tdesktop's viewer fills the screen, a choice it keeps (mediaViewPosition, media_view_overlay_widget.cpp:1137-1182); on
// macOS without the full-screen animation or a new Space (a borderless window over everything,
// platform/mac/overlay_widget_mac.mm:82-153), which is the window's «simple» full screen here. What the viewer put full
// screen it puts back when it closes; a window the person made full screen stays so.
let viewerOpen = false
// #516: the media viewer's own window (platform/viewer-surface.ts); made for each chat window.
let viewerSurface: ViewerSurface | null = null
function viewerStep(step: unknown): void {
  if (step === 'open-full' || step === 'open-small') { if (!screenLocked) { viewerOpen = true; viewerSurface?.permit(step === 'open-full') } }
  else if (step === 'show') { if (screenLocked) viewerSurface?.close(); else viewerSurface?.show(contentProtected) }
  else if (step === 'full' || step === 'small') viewerSurface?.setFull(step === 'full')
  else if (step === 'close') { viewerOpen = false; viewerSurface?.close() }
}
// B283: what the menu's roles do on macOS, for the window's own keys elsewhere (Electron's zoomIn/zoomOut step 0.5).
function windowCommand(window: BrowserWindow, command: WindowCommand): void {
  const contents = window.webContents
  if (command === 'close-window') window.close()
  else if (command === 'minimize-window') window.minimize()
  else if (command === 'quit') app.quit()
  else if (command === 'zoom-in') contents.setZoomLevel(Math.min(9, contents.getZoomLevel() + 0.5))
  else if (command === 'zoom-out') contents.setZoomLevel(Math.max(-8, contents.getZoomLevel() - 0.5))
  else if (command === 'zoom-reset') contents.setZoomLevel(0)
  else window.setFullScreen(!window.isFullScreen())
}
function createWindow(): void {
  if (shutdown !== 'running') return
  mainWindow = new BrowserWindow({
    ...windowState.initial(), show: false, title: 'Morse',
    ...macWindowOptions(process.platform), ...(glassNow() ? { vibrancy: 'sidebar' as const } : {}),
    backgroundColor: windowBackground(),
    icon: join(app.getAppPath(), 'resources/brand/morse.png'),
    webPreferences: { preload: join(__dirname, '../preload/index.cjs'), sandbox: true,
      contextIsolation: true, nodeIntegration: false, webSecurity: true, webviewTag: false,
      spellcheck: true, devTools: !app.isPackaged, navigateOnDragDrop: false, additionalArguments: [`--morse-language=${language()}`] }
  })
  const window = mainWindow
  windowState.attach(window)
  window.webContents.session.setSpellCheckerEnabled(settings.preferences.spellCheck)
  window.setContentProtection(contentProtected)
  window.webContents.on('before-input-event', (event, input) => {
    const normalized = { key: input.key, code: input.code, ctrlKey: input.control, metaKey: input.meta,
      altKey: input.alt, shiftKey: input.shift, isComposing: input.isComposing }
    // D19: on macOS ⌘Q from the keyboard asks first; its release tells how long it was held.
    if (process.platform === 'darwin' && quitKey(normalized)) {
      event.preventDefault()
      if (input.type === 'keyDown') quitKeyPressed(input.isAutoRepeat, true)
      else quitStep(confirmQuit.release(Date.now()), true)
      return
    }
    if (process.platform === 'darwin' && input.type === 'keyUp') quitStep(confirmQuit.release(Date.now()), true)
    const command = windowShortcutFor(normalized, process.platform === 'darwin' ? 'macOS' : 'Windows', viewerOpen)
    if (command) { event.preventDefault(); if (input.type === 'keyDown' && !input.isAutoRepeat) windowCommand(window, command); return }
    // Keep the DOM key event for focused controls and scoped dispatch. Prevent
    // Electron from invoking the same custom command again via its menu.
    window.webContents.setIgnoreMenuShortcuts(composingKey(normalized) || Boolean(shortcutFor(normalized, process.platform === 'darwin' ? 'macOS' : 'Windows')) || (viewerOpen && Boolean(viewerZoomKey(normalized))))
  })
  window.on('blur', () => { quitStep(confirmQuit.cancel(), true); contextMenus.close(); if (!window.webContents.isDestroyed()) window.webContents.setIgnoreMenuShortcuts(false) })
  window.on('hide', () => contextMenus.close()); window.on('minimize', () => contextMenus.close())
  // B348d: the title is the shell's («Morse (n)», DesktopShell.updateTitle), not the page's <title>; shown again from the
  // tray, the count's pictures and tooltip go again (tdesktop showFromTray, main_window.cpp:621-628).
  window.on('page-title-updated', event => event.preventDefault())
  window.on('show', () => desktopShell.refresh())
  // Self-review 11 F1: a page that loads while the person is away hears it too — the presence says only a change.
  window.webContents.on('did-finish-load', () => { emit({ type: 'full-screen', value: window.isFullScreen() }); emit({ type: 'reading-idle', idle: readingIdle.value }); desktopShell.windowReset(); updateDesktopShell() })
  // B58: the page's wheel events carry no phases. Chromium's gestureScrollBegin/End mark a whole scroll sequence (a
  // phase-less wheel makes one per tick — measured 10-02 on Electron 44), not the fingers lifting, so only a fling, if
  // one is reported, is passed on: like Telegram's ScrollMomentum it ends the swipe and its coasting is not a new one.
  // #293: a Mac says it itself, from AppKit's own events (platform/scroll-phases.ts); this is for where nothing does.
  window.webContents.on('input-event', (_event, input) => {
    // #293: every gesture input is noted, so a swipe's end line says whether a fling or a scroll end came with it.
    if (input.type.startsWith('gesture')) noteGestureInput(input.type)
    if (input.type === 'gestureFlingStart' && !scrollPhasesHeard()) emit({ type: 'scroll-phase', phase: 'momentum', at: Date.now() })
    // F5: whether a press reached the window at all (tap-diagnostics.ts).
    else if (input.type === 'mouseDown' || input.type === 'mouseUp') noteWindowInput(input.type === 'mouseDown' ? 'down' : 'up', window.isFocused())
  })
  window.on('enter-full-screen', () => emit({ type: 'full-screen', value: true }))
  window.on('leave-full-screen', () => emit({ type: 'full-screen', value: false }))
  const readingActivityChanged = (): void => { for (const session of accounts.all) session.readingActivityChanged() }
  window.on('focus', readingActivityChanged); window.on('blur', readingActivityChanged)
  window.on('focus', updatePresence); window.on('blur', () => { presenceBlurUntil = Date.now() + offlineBlurTimeout; updatePresence() })
  for (const change of ['show', 'hide', 'minimize', 'restore'] as const) window.on(change as 'show', updatePresence)
  window.on('show', readingActivityChanged); window.on('hide', readingActivityChanged)
  window.on('minimize', readingActivityChanged); window.on('restore', readingActivityChanged)
  viewerSurface = new ViewerSurface(window, process.platform, { app, screen, focus: () => updatePresence(), key: viewer => viewer.webContents.on('before-input-event', (event, input) => {
    const normalized = { key: input.key, code: input.code, ctrlKey: input.control, metaKey: input.meta, altKey: input.alt, shiftKey: input.shift, isComposing: input.isComposing }
    const command = windowShortcutFor(normalized, process.platform === 'darwin' ? 'macOS' : 'Windows', true)
    if (!command) { viewer.webContents.setIgnoreMenuShortcuts(Boolean(shortcutFor(normalized, process.platform === 'darwin' ? 'macOS' : 'Windows')) || Boolean(viewerZoomKey(normalized))); return }
    // The window's own keys: ⌘W closes the viewer and not the chat window behind it; the rest is the app's.
    event.preventDefault()
    if (input.type !== 'keyDown' || input.isAutoRepeat) return
    if (command === 'close-window') viewerSurface?.close()
    else if (command === 'minimize-window' || command === 'quit') windowCommand(window, command)
  }) })
  window.webContents.setWindowOpenHandler(details => viewerSurface?.open(details) ?? { action: 'deny' })
  window.webContents.on('did-create-window', viewer => viewerSurface?.created(viewer))
  window.webContents.on('will-navigate', (event, url) => { if (!trustedURL(url)) event.preventDefault() })
  window.webContents.on('will-attach-webview', event => event.preventDefault())
  window.webContents.on('context-menu', (_event, params) => {
    if (params.frame !== window.webContents.mainFrame || !trustedURL(params.frame.url)) return
    const account = accounts.active
    const valid = (): boolean => accounts.active === account && !screenLocked && shutdown === 'running' && !window.isDestroyed() && window.isFocused() && trustedURL(window.webContents.getURL())
    const flags = params.editFlags, password = params.formControlType === 'input-password'
    // Chromium's spell checker offers its suggestions first, as a text field's menu does elsewhere.
    const suggestions: ContextMenuItem[] = params.isEditable && params.misspelledWord ? [
      ...params.dictionarySuggestions.slice(0, 6).map(word => ({ label: word, choose: () => { window.webContents.replaceMisspelling(word); return null } })),
      ...(params.dictionarySuggestions.length ? [] : [{ label: tr('추천 단어 없음'), enabled: false }]),
      // P2 gaps-21 ★1 (tdesktop lng_spellchecker_add, spellchecker_common.cpp:550-553): the word stops being underlined.
      { label: tr('사전에 추가'), choose: () => { window.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord); return null } },
      { type: 'separator' as const }] : []
    const items: ContextMenuItem[] = params.isEditable
      // P2 gaps-81 M1/M2 (tdesktop lang_translator.cpp:26-33): in the app's words, as the Edit menu (gaps-38 ⑥), and with «삭제».
      ? [...suggestions, { role: 'undo', label: tr('실행 취소'), enabled: flags.canUndo }, { role: 'redo', label: tr('다시 실행'), enabled: flags.canRedo }, { type: 'separator' },
        { role: 'cut', label: tr('잘라내기'), enabled: !password && flags.canCut }, { role: 'copy', label: tr('복사'), enabled: !password && flags.canCopy },
        { role: 'paste', label: tr('붙여넣기'), enabled: flags.canPaste }, { role: 'delete', label: tr('삭제'), enabled: flags.canDelete }, { type: 'separator' }, { role: 'selectAll', label: tr('모두 선택'), enabled: flags.canSelectAll }]
      : params.selectionText && !password ? [{ role: 'copy', label: tr('복사'), enabled: flags.canCopy }, { role: 'selectAll', label: tr('모두 선택'), enabled: flags.canSelectAll }] : []
    if (items.length) void contextMenus.show(window, null, randomUUID(), valid, () => items).catch(() => {})
  })
  window.webContents.on('render-process-gone', () => {
    voiceQueuePreviews.clear();voiceCaptures.clear();storySavedAudio.clear(); storyAudioInputs.clear(); storySavedVideos.clear(); storyVideoInputs.clear(); channelPostVideoInputs.releaseAll(); backgroundPhotos.clear()
    contextMenus.close(); viewerSurface?.close()
    for (const session of accounts.all) session.readingActivityChanged()
    dialog.showErrorBox('Morse', tr('화면이 중단되었습니다. 앱을 다시 열어 주세요.'))
  })
  window.once('ready-to-show', () => { const hidden = startedHidden; startedHidden = false; if (shutdown === 'running' && !hidden) windowState.show() })
  window.on('close', event => {
    if (shutdown !== 'running') return
    event.preventDefault()
    if (process.platform === 'darwin' || desktopShell.canCloseToTray(settings.preferences)) hideToTray(window)
    else app.quit()
  })
  window.on('blur', () => { windowBlurredAt = Date.now() })
  window.on('focus', () => desktopShell.windowFocused())
  window.on('closed', () => { voiceQueuePreviews.clear();voiceCaptures.clear();storySavedAudio.clear(); storyAudioInputs.clear(); storySavedVideos.clear(); storyVideoInputs.clear(); channelPostVideoInputs.releaseAll(); backgroundPhotos.clear(); contextMenus.close(); if (mainWindow === window) mainWindow = null })
  void window.loadURL(entryURL).catch(() => dialog.showErrorBox('Morse', tr('앱 화면을 불러오지 못했습니다. 설치 파일을 확인해 주세요.')))
}

async function flushRendererDrafts(): Promise<boolean> {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isCrashed() || mainWindow.webContents.isLoadingMainFrame()) return true
  return new Promise(resolve => {
    const id = randomUUID()
    const finish = (success: boolean): void => {
      if (pendingClose?.id !== id) return
      pendingClose = null; clearTimeout(timer); resolve(success)
    }
    const timer = setTimeout(() => finish(false), 10000)
    pendingClose = { id, finish }
    emit({ type: 'prepare-close', requestId: id })
  })
}

async function configureRenderer(): Promise<void> {
  const rendererRoot = resolve(__dirname, '../renderer')
  const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8' }
  protocol.handle('morse', async request => {
    const url = new URL(request.url)
    if(url.hostname==='app' && url.pathname.startsWith('/__voice-queue/')){
      if(shutdown!=='running' || screenLocked || url.search || url.hash || url.username || url.password || url.port)return new Response(null,{status:403})
      return voiceQueuePreviews.response(url.pathname.slice('/__voice-queue/'.length),request)
    }
    if(url.hostname==='app' && url.pathname.startsWith('/__voice-capture/')){
      if(shutdown!=='running' || screenLocked || url.search || url.hash || url.username || url.password || url.port)return new Response(null,{status:403})
      return voiceCaptures.response(url.pathname.slice('/__voice-capture/'.length),request)
    }
    if(url.hostname==='app' && url.pathname.startsWith('/__story-saved-audio/')) {
      if(shutdown!=='running' || screenLocked || url.search || url.hash || url.username || url.password || url.port)return new Response(null,{status:403})
      return storySavedAudio.response(url.pathname.slice('/__story-saved-audio/'.length),request)
    }
    if(url.hostname==='app' && url.pathname.startsWith('/__story-audio-input/')) {
      if(shutdown!=='running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null,{status:403})
      return storyAudioInputs.response(url.pathname.slice('/__story-audio-input/'.length),request)
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__story-saved-video/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return storySavedVideos.response(url.pathname.slice('/__story-saved-video/'.length), request)
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-post-video/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return channelPostVideoInputs.response(url.pathname.slice('/__channel-post-video/'.length), request)
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__story-video-input/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return storyVideoInputs.response(url.pathname.slice('/__story-video-input/'.length), request)
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__background-photo/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return backgroundPhotos.response(url.pathname.slice('/__background-photo/'.length), request)
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__contact-personal/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.contacts.personalPhotos.response(url.pathname.slice('/__contact-personal/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-photo-upload/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelPhotoUpload.response(url.pathname.slice('/__channel-photo-upload/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__group-photo-upload/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.groupPhotoUpload.response(url.pathname.slice('/__group-photo-upload/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__public-channel-avatar/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelPublicPreview.avatars.response(url.pathname.slice('/__public-channel-avatar/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__public-channel-cover/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelPublicPreview.cover.response(url.pathname.slice('/__public-channel-cover/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-cover/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channels.cover.response(url.pathname.slice('/__channel-cover/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-avatar/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      const channelAvatar = url.pathname.slice('/__channel-avatar/'.length)
      const listed = accounts.active?.channels.avatars.response(channelAvatar, request)
      if (listed && listed.status !== 403) return listed
      // The chat list's inquiry rows and discussion rows show the same channel pictures.
      const rows = accounts.active?.inquiryRowImages(channelAvatar, request)
      if (rows && rows.status !== 403) return rows
      const discussion = accounts.active?.discussionAvatars.response(channelAvatar, request)
      if (discussion && discussion.status !== 403) return discussion
      // A profile's linked channel and the personal channel chooser show them too.
      const personal = accounts.active?.personalChannels.avatars.response(channelAvatar, request)
      if (personal && personal.status !== 403) return personal
      const shared = accounts.active?.postCards.avatars.response(channelAvatar, request)
      if (shared && shared.status !== 403) return shared
      return accounts.active?.channelHome.avatars.response(channelAvatar, request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-story/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelStories.response(url.pathname.slice('/__channel-story/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-home-media/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelHome.media.response(url.pathname.slice('/__channel-home-media/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-home-image/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelHome.images.response(url.pathname.slice('/__channel-home-image/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__post-card-picture/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.postCards.pictures.response(url.pathname.slice('/__post-card-picture/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-post-picture/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channels.posts.pictures.response(url.pathname.slice('/__channel-post-picture/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__public-channel-post-media/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelPublicPreview.media.response(url.pathname.slice('/__public-channel-post-media/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__own-story-audio/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.ownStories.audio.response(url.pathname.slice('/__own-story-audio/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__own-story-video-audio/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.ownStories.video.response(url.pathname.slice('/__own-story-video-audio/'.length), request, true) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__own-story-video/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.ownStories.video.response(url.pathname.slice('/__own-story-video/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__peer-story-video-audio/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.peerStoryVideo.response(url.pathname.slice('/__peer-story-video-audio/'.length), request, true) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__peer-story-video/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.peerStoryVideo.response(url.pathname.slice('/__peer-story-video/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__peer-story-photo-audio-image/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.peerStoryPhotoAudio.response('image', url.pathname.slice('/__peer-story-photo-audio-image/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__peer-story-photo-audio-sound/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.peerStoryPhotoAudio.response('audio', url.pathname.slice('/__peer-story-photo-audio-sound/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__peer-story-photo/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.peerStoryPhoto.response(url.pathname.slice('/__peer-story-photo/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__own-story-photo/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.ownStories.photo.response(url.pathname.slice('/__own-story-photo/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-post-media/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channels.posts.media.response(url.pathname.slice('/__channel-post-media/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith(`/${userpicRoute}/`)) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      // One address per picture: whichever current list, box or profile shows it answers with its bytes.
      const token = url.pathname.slice(userpicRoute.length + 2), active = accounts.active
      const holders: (() => Response | Promise<Response>)[] = active ? [
        () => active.dialogAvatars.response(token, request), () => active.contacts.listAvatars.response(token, request),
        () => active.contacts.photoResponse(token, request), () => active.groupPhotoResponse(token, request), () => active.channelPeople.response(token, request)
      ] : []
      // The accounts list shows every account's own photo.
      for (const session of accounts.all) holders.push(() => session.selfProfile.photoResponse(token, request))
      holders.push(() => savedAccountPhotos.response(token, request))
      // A picture opened from a profile, including an earlier one this device remembers.
      if (active) holders.push(() => active.peerPhotos.response(token, request))
      for (const holder of holders) {
        const response = await holder()
        if (response.status !== 403) return response
      }
      return new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__profile-upload/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.selfProfile.photoUpload.response(url.pathname.slice('/__profile-upload/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__profile-history/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.selfProfile.photoUpload.historyResponse(url.pathname.slice('/__profile-history/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__inquiry-draft/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.inquiryAttachmentPreview(url.pathname.slice('/__inquiry-draft/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith(`/${localPreviewRoute}/`)) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return localPreviews.response(url.pathname.slice(localPreviewRoute.length + 2), request)
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__draft-media/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.attachmentPreview(url.pathname.slice('/__draft-media/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__sticker/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.stickerResponse(url.pathname.slice('/__sticker/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__sending-media/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.sendingMediaResponse(url.pathname.slice('/__sending-media/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__sticker-pack/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      const [setId, itemId, ...rest] = url.pathname.slice('/__sticker-pack/'.length).split('/')
      // #369: …/<set>/<sticker>/thumb is the sticker's small thumbnail.
      if (!setId || !itemId || (rest.length && !(rest.length === 1 && rest[0] === 'thumb'))) return new Response(null, { status: 403 })
      return (rest.length === 1 && rest[0] === 'thumb' ? accounts.active?.stickerPackThumbResponse(setId, itemId, request) : accounts.active?.stickerPackResponse(setId, itemId, request)) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__photo-preview/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.photoPreviewResponse(url.pathname.slice('/__photo-preview/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__video-frame/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.videoFrames.response(url.pathname.slice('/__video-frame/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__round-loop/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.roundLoops.response(url.pathname.slice('/__round-loop/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__channel-film/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.channelFilms.response(url.pathname.slice('/__channel-film/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (url.hostname === 'app' && url.pathname.startsWith('/__media/')) {
      if (shutdown !== 'running' || screenLocked || url.search || url.hash || url.username || url.password || url.port) return new Response(null, { status: 403 })
      return accounts.active?.media.response(url.pathname.slice('/__media/'.length), request) ?? new Response(null, { status: 403 })
    }
    if (request.method !== 'GET' || url.hostname !== 'app') return new Response(null, { status: 403 })
    let file: string
    try { file = resolve(rendererRoot, `.${decodeURIComponent(url.pathname)}`) }
    catch { return new Response(null, { status: 400 }) }
    if (!file.startsWith(`${rendererRoot}${sep}`) || !['.html', '.js', '.css', '.jpg', '.png', '.webp', '.svg', '.otf', '.txt'].includes(extname(file))) {
      return new Response(null, { status: 403 })
    }
    try {
      return new Response(new Uint8Array(await readFile(file)), {
        headers: { 'Content-Type': mime[extname(file)]!, 'X-Content-Type-Options': 'nosniff' }
      })
    } catch { return new Response(null, { status: 404 }) }
  })
  const recordingRefusal=(contents:Electron.WebContents|null,isMainFrame:boolean,url:string|undefined,media:CaptureMedia):string=>
    !contents || contents!==mainWindow?.webContents?'not-main-window':!isMainFrame?'not-main-frame':!url || !trustedURL(url)?'untrusted-page':shutdown!=='running'?'shutting-down':screenLocked?'locked':!voiceCaptures.permissionAllowed(media)?'no-reserved-grant':''
  const audioPermission=(contents:Electron.WebContents|null,isMainFrame:boolean,url:string|undefined,media:CaptureMedia='audio'):boolean=>!recordingRefusal(contents,isMainFrame,url,media)
  // The device decision, once per request (the check handler is asked far more often and is left out).
  const audioRequestPermission=(contents:Electron.WebContents|null,isMainFrame:boolean,url:string|undefined,media:CaptureMedia):boolean=>{
    const refusal=recordingRefusal(contents,isMainFrame,url,media)
    recordVoiceStep(media==='video'?'camera-request':'microphone-request',refusal || 'allowed')
    return !refusal
  }
  session.defaultSession.setPermissionRequestHandler((contents,permission,callback,details)=>{if(permission==='fullscreen'){callback(fullscreenAllowed(Boolean(mainWindow && !mainWindow.isDestroyed() && contents===mainWindow.webContents),details.isMainFrame,details.requestingUrl,trustedURL));return}const types='mediaTypes' in details?details.mediaTypes:undefined;const media:CaptureMedia|null=!Array.isArray(types) || !types.length || types.some(type=>type!=='audio' && type!=='video')?null:types.includes('video')?'video':'audio';if(permission==='media' && !media)recordVoiceStep('microphone-request','not-audio-or-video');callback(permission==='media' && media!==null && audioRequestPermission(contents,details.isMainFrame,details.requestingUrl,media))})
  session.defaultSession.setPermissionCheckHandler((contents,permission,_origin,details)=>permission==='fullscreen'?fullscreenAllowed(Boolean(contents && mainWindow && !mainWindow.isDestroyed() && contents===mainWindow.webContents),details.isMainFrame,details.requestingUrl ?? '',trustedURL):permission==='media' && (details.mediaType==='audio' || details.mediaType==='video') && audioPermission(contents,details.isMainFrame,details.requestingUrl,details.mediaType==='video'?'video':'audio'))
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url)
    const local = (url.protocol === 'morse:' && url.hostname === 'app') || url.protocol === 'data:' || url.protocol === 'blob:'
    const development = Boolean(developmentURL && ['http:', 'ws:'].includes(url.protocol) && url.host === new URL(developmentURL).host)
    callback({ cancel: !(local || development) })
  })
}

// Shown by the system, so it stays after the app is gone; a second at most, for the installation looks whether the app is running.
function sayInstalling(): Promise<void> {
  return new Promise(done => {
    if (!Notification.isSupported()) { done(); return }
    const note = new Notification({ title: tr('업데이트를 설치하고 있어요'), body: tr('끝나면 저절로 다시 열려요. 직접 열지 않아도 돼요.') })
    setTimeout(done, 1000); note.once('failed', () => done()); note.show()
  })
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  startCrashRecording()
  app.on('second-instance', (_event, argv) => {
    const link = argv.find(value => /^(morse|talky):/i.test(value))
    if (link) receiveSchemeLink(link)
    else if (app.isReady() && settings) showWindow()
  })
  // macOS hands a morse:// or talky:// link to the running app, or starts it with one.
  app.on('open-url', (event, url) => { event.preventDefault(); receiveSchemeLink(url) })
  { const link = process.argv.find(value => /^(morse|talky):/i.test(value)); if (link) receiveSchemeLink(link) }
  app.on('activate', () => { if (app.isReady() && settings) showWindow() })
  app.on('before-quit', event => {
    if (shutdown === 'done') return
    event.preventDefault()
    if (shutdown === 'closing') return
    shutdown = 'closing'; touchPrompt.cancel(); voiceCaptures.endRecording(); contextMenus.close(); updateDesktopShell()
    for (const session of accounts.all) { session.contacts.cancelDeleteForQuit(); session.notificationPreferencesChanged() }
    void (async () => {
      if (!await flushRendererDrafts()) {
        shutdown = 'running'
        for (const session of accounts.all) session.notificationPreferencesChanged()
        updateDesktopShell(); showWindow()
        dialog.showErrorBox('Morse', tr('작성 중인 내용의 저장을 확인하지 못했습니다. 내용을 복사해 보관한 뒤 다시 종료해 주세요.'))
        return
      }
      // #506: long enough to be read — the window is gone for the ten seconds or more the installation takes.
      const told = appUpdates.requested ? new Promise(resolve => setTimeout(resolve, 2500)) : null
      if (told) emit({ type: 'installing-update' })
      // B530: the cloud drafts still waiting go up before the accounts close (tdesktop waits for its draft saves to quit,
      // ApiWrap::checkQuitPreventFinished); a network that does not answer holds the quit for three seconds at most.
      await Promise.race([Promise.all(accounts.all.map(session => session.flushCloudDrafts().catch(() => {}))), new Promise(resolve => setTimeout(resolve, 3000))])
      try { await windowState?.save(); accountsClosing = true; translator.close(); mediaHelper.close(); await authentication?.close(); accounts.closeAll(); await accounts.flush(); await settings?.flush()
        // B483: what ended a helper or a window while closing reaches crash-check.log before the app is gone (a second at most).
        await Promise.race([crashStepsWritten(), new Promise(resolve => setTimeout(resolve, 1000))]) }
      catch { dialog.showErrorBox('Morse', tr('종료 중 저장소 오류가 발생했습니다. 다음 실행 시 저장 상태를 확인해 주세요.')) }
      finally { await told; shutdown = 'done'; desktopShell.close(); appUpdates.close(); markCleanExit(); if (appUpdates.requested) { noteInstallAsked(app.getPath('userData'), app.getVersion()); appUpdates.install() } else app.quit() }
    })()
  })
  void app.whenReady().then(async () => {
    watchForStalls()
    if (app.isPackaged) for (const scheme of ['morse', 'talky']) app.setAsDefaultProtocolClient(scheme)
    if (!['darwin', 'win32'].includes(process.platform)) throw new Error(tr('macOS와 Windows에서 사용할 수 있습니다.'))
    // #506 ④: opened by hand while its own update is being installed — it says so and goes, and the new version opens by itself.
    if (app.isPackaged) {
      const asked = installAsked(app.getPath('userData'))
      if (process.platform === 'darwin' && await givesWayToInstall(asked, app.getVersion(), () => helperAtWork(app.getPath('exe')))) { leaveReopener(app.getPath('exe')); await sayInstalling(); app.exit(0); return }
      updateNotInstalled = installFailed(asked, app.getVersion(), process.platform)
      if (updateNotInstalled || asked?.from !== app.getVersion()) forgetInstallAsked(app.getPath('userData'))
    }
    settings = new SettingsStore(app.getPath('userData'))
    await settings.load()
    settings.onRead(() => { void preferencesApplied(settings.preferences).catch(() => {}) })
    // The user's decision 12-06 18:2x (review 18:4x (나)): a device background once chosen from «Morse 패턴» goes back to the default.
    await resetPatternDeviceBackground(settings).catch(() => false)
    const launch: LaunchState = { platform: process.platform, atLogin: launchedAtLogin(process.argv), autoStart: settings.waiting || settings.preferences.autoStart,
      startMinimized: settings.preferences.startMinimized, passcodeLocked: false, trayAvailable: false }
    if (autostartSkipped(launch)) { toggleAutostart(false); app.exit(0); return }
    windowState = new WindowState(settings, message => emit({ type: 'error', message }))
    appLock = new AppLock(app.getPath('userData'))
    await appLock.load()
    localKey = new LocalDataKey(app.getPath('userData'))
    setLocalDataKey(() => localKey!.hex())
    // A key record that cannot be read may be a refused keychain prompt as well as a damaged file, so the local data is
    // only replaced when the person chooses to start it over.
    if (await localKey.load() === 'unreadable') {
      const { response } = await dialog.showMessageBox({ type: 'warning', defaultId: 0, cancelId: 2, noLink: true,
        buttons: [tr('다시 열기'), tr('로컬 데이터 새로 시작'), tr('종료')],
        message: tr('이 기기의 로컬 데이터 키를 읽지 못했습니다.'),
        detail: localKeyUnreadableDetail(process.platform) })
      if (response === 1) await replaceLocalData()
      else { if (response === 0) app.relaunch(); app.exit(0); return }
    }
    touchIdAvailable = process.platform === 'darwin' && systemPreferences.canPromptTouchID()
    refreshScreenLock(); screenLocked = screenIsLocked || appLock.locked
    credentialVault = new CredentialVault(join(app.getPath('userData'), 'credentials'))
    forgottenAccounts = new ForgottenAccounts(fileStore(join(app.getPath('userData'), 'forgotten-accounts.json')))
    backupRotations = new BackupCodeRotations({
      read: uid => credentialVault.pendingRotation(uid), save: (uid, rotation) => credentialVault.savePendingRotation(uid, rotation),
      clear: uid => credentialVault.clearPendingRotation(uid), kept: uid => credentialVault.backupCode(uid), keep: (uid, code) => credentialVault.saveBackupCode(uid, code),
      refuse: (uid, code, mark) => credentialVault.refuseBackupCode(uid, code, mark), refused: uid => credentialVault.backupCodeRefused(uid),
      show: (uid, shown) => credentialVault.keepShown({ uid, ...shown }), unshow: (uid, code) => credentialVault.dropShown(entry => entry.uid === uid && entry.code === code)
    }, uid => {
      const session = accounts.get(uid)
      return session ? request => 'proof' in request ? session.accountTools.updateBackupCodeByProvider(request.next, request.proof)
        : session.accountTools.updateBackupCode(request.old, request.next) : null
    }, generateBackupCode)
    authentication = new AuthenticationDomain(productionAuthentication(), credentialVault, app.getVersion(), () => { void publish() }, {
        activated: (profile, credentials, makeActive) => {
          forgottenAccounts?.signedIn(profile.uid)
          accounts.activate(profile, credentials, join(app.getPath('userData'), 'accounts'), makeActive)
          const session = accounts.get(profile.uid)
          session?.selfProfile.setLocked(screenLocked); session?.contacts.setLocked(screenLocked); session?.setLocked(screenLocked, Boolean(appLock?.locked))
          if (accounts.active?.profile.uid === profile.uid) void credentialVault.setActive(profile.uid)
          // A recovery code change left waiting (A3) goes on once the account is connected again.
          backupRotations?.retryNow(profile.uid)
          readVersionGate(true)
          checkAutoLock()
          updatePresence()
        },
        opening: uid => { lineSoon('asia-northeast3-talky-a38c3.cloudfunctions.net'); lineAhead(uid) },
        connection: (uid, state) => accounts.connection(uid, state),
        notificationHint: (uid, hint) => accounts.get(uid)?.notificationHint(hint),
        reactionUpdated: (uid, body) => accounts.get(uid)?.reactionUpdated(body),
        closed: (uid, purge) => { accounts.close(uid, purge); if (purge) forgetAccountWindowValues(uid); updatePresence() },
        forgetStored: uid => { savedAccountPhotos.drop(uid); accounts.purgeStored(uid, join(app.getPath('userData'), 'accounts')) },
        maxAccounts: () => maxAccounts(),
        activeUid: () => accounts.active?.profile.uid ?? null
      })
    if (process.platform === 'win32') app.setAppUserModelId(windowsAppUserModelId)
    notificationState?.prepare()
    desktopShell.initialize()
    startedHidden = startHidden({ ...launch, passcodeLocked: appLock.locked, trayAvailable: desktopShell.status().trayAvailable })
    notifications.initialize()
    applyTheme()
    // B409-2: the window dates a message it is sending with the server's time.
    serverClock.subscribe(() => { void publish() })
    nativeTheme.on('updated', () => {
      applyWindowLook()
      void publish()
      desktopShell.refresh()
    })
    // B348d-2: a change of scale or resolution makes Windows build the taskbar again (tdesktop: WM_SETTINGCHANGE,
    // integration_win.cpp:242-247).
    screen.on('display-metrics-changed', () => desktopShell.refresh())
    // #384: the system's proxy is followed from the first connection on; a PAC file that takes long does not hold the window.
    await Promise.race([systemProxy.start({
      resolve: url => session.defaultSession.resolveProxy(url), down: () => reachability.down,
      changed: () => { recordConnectionStep('proxy', systemProxy.on ? 'on' : 'off'); if (shutdown === 'running') reachability.returned('proxy') }
    }), new Promise(done => setTimeout(done, 1000))])
    setInterval(() => { if (!systemSuspended) void systemProxy.refresh() }, 10000).unref()
    await configureRenderer()
    windowsReady = true
    registerIPC(); createMenu(); createWindow()
    startScrollPhases((phase, at) => { noteScrollPhase(phase, at); if (phase !== 'rest') emit({ type: 'scroll-phase', phase, at }) })
    appUpdates.start()
    readVersionGate(true)
    setInterval(() => readVersionGate(false), 3600 * 1000).unref()
    if (localKey.ready) startAccounts(); else void authentication.prepare()
    for (const event of ['resume', 'unlock-screen', 'user-did-become-active'] as const) powerMonitor.on(event as 'resume', () => checkAutoLock())
    checkAutoLock()
    powerMonitor.on('suspend', () => {
      systemSuspended = true; updateScreenProtection(); void windowState.save(); authentication.suspend(); updatePresence()
    })
    powerMonitor.on('resume', () => {
      if (shutdown !== 'running') return
      systemSuspended = false; refreshScreenLock(); updateScreenProtection(); windowState.recover(); authentication.resume(); updatePresence()
      for (const session of accounts.all) session.resumeReminders()
    })
    // base::NetworkReachability (tdesktop mtproto/mtp_instance.cpp restarts every session on availableChanges): the
    // system saying the network is there again makes every connection and queue try now (network/reachability.ts).
    watchSystemOnline(() => net.isOnline(), () => { if (shutdown === 'running') reachability.returned('system') })
    // Decide-86b C1: the link state is drawn again whenever the system or the requests say something new.
    reachability.watch(() => { if (shutdown === 'running') void publish() }); systemNetwork.watch(() => { if (shutdown === 'running') void publish() })
    reachability.subscribe(reason => { recordConnectionStep('network-back', reason); const uid = accounts.active?.profile.uid; if (uid) backupRotations?.retryNow(uid); readVersionGate(false) })
    powerMonitor.on('lock-screen', () => { screenIsLocked = true; updateScreenProtection() })
    powerMonitor.on('unlock-screen', () => { screenIsLocked = false; updateScreenProtection() })
    powerMonitor.on('user-did-resign-active', () => { userInactive = true; updateScreenProtection() })
    powerMonitor.on('user-did-become-active', () => { userInactive = false; refreshScreenLock(); updateScreenProtection() })
  }).catch(error => {
    // Review 11-21 21:4x #8: a file system's English (EACCES …) is not shown; its code stays in the crash log.
    dialog.showErrorBox(tr('Morse를 열 수 없습니다'), ownText(error) ?? tr('앱을 열지 못했어요. 다시 열어 주세요.'))
    app.quit()
  })
}
