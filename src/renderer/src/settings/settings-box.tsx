// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { usePagePlace } from '../app/page-place'
import { autoDownloadSourceLabel, autoDownloadKindLabel, autoDownloadKinds, autoDownloadSizeLabel, autoDownloadSizeSteps, autoDownloadSources, type AutoDownloadKind } from '../../../shared/auto-download'
import { changeBackupCode, deleteAccount, showBlockedUsersBox, showPrivacyRuleBox, showSessionsBox, usePrivacyRuleText, showMessagePrivacyBox, useMessagePrivacyText } from './security-boxes'
import { TwoStepEntry } from './two-step-box'
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowLeft, AtSign, Forward, Bell, Camera, ChevronRight, FileText, FolderOpen, HardDrive, Image as ImageIcon, Info, LogOut, Megaphone, MessageSquare, Palette, Shield, Star, Trash2, User, X, Clock3, KeyRound, ShieldOff, Timer, Lock, BatteryLow, Download, Lightbulb, CircleHelp, ShieldCheck, Users, QrCode as QrCodeIcon, Crown, CircleCheck, Globe, History, ImagePlus, Keyboard, MonitorSmartphone, RefreshCw, Heart, UsersRound, RotateCcw } from 'lucide-react'
import { cacheDaySteps, cacheSizeLabel, cacheSizeSteps, cacheTimeUnit } from '../../../shared/cache-limits'
import { downloadAsk } from '../../../shared/download-path'
import { chooseQuickReaction, chosenQuickReaction, useQuickReaction } from '../app/quick-reaction'
import { expandedReactions, reactionFallback, readRecentReactions } from '../history/recent-reactions'
import emojiList from '../history/emoji-data.json'
import { mediaCacheTypes, type MediaCacheType } from '../../../shared/cache-types'
import { showFileConfirmationsBox } from './file-confirmations-box'
import type { Preferences, ThemePreference } from '../../../shared/model'
import { reactionKinds, type ReactionSettings, type ReactionSettingsPatch, type ReactionSource } from '../../../shared/reaction-settings'
import type { BackgroundStorageSnapshot } from '../../../shared/background-storage'
import type { ContactPhotoStorage } from '../../../shared/contact-photo'
import type { VoiceDraftStorageSnapshot } from '../../../shared/voice-draft-storage'
import { maxProfileNameLength } from '../../../shared/profile-name'
import { renameProblem, signupNameMessage } from '../../../shared/signup-name'
import { desktop, useDesktop } from '../app/store'
import { useRead } from '../app/line-back'
import { updateReady } from '../../../shared/app-updates'
import { installUpdate, updateWords } from '../window/update-bar'
import { showShortcutsBox } from '../boxes/shortcuts-box'
import { gplURL, releaseSourceURL } from '../../../shared/app-release'
import { linkedParts } from '../ui/linked-text'
import { showStoryComposer } from '../stories/story-composer'
import { showOwnStoryViewer } from '../stories/own-story-viewer'
import { controller } from '../app/ui'
import { bytes, errorText } from '../app/format'
import { clearedFields, trackWrite } from '../app/drafts'
import { changeProfilePhoto } from '../app/photos'
import { showPhotoViewer } from '../ui/photo-viewer'
import { showChatBackgroundBox } from '../boxes/chat-background-box'
import { ChatThemePicker } from './chat-theme-picker'
import { modeChoices } from '../../../shared/chat-theme-choices'
import { motionKind, motionStrengths, type MotionStrength } from '../../../shared/chat-motion'
import { showFoldersBox } from '../boxes/chat-folder-boxes'
import { showPasscodeSettings } from './passcode-boxes'
import { AccountsList } from '../window/accounts-list'
import { showAutoDeleteDefaultsBox } from '../boxes/auto-delete-box'
import { autoDeleteDefault, autoDeleteMonths, privateMode } from '../app/account-settings'
import { autoDeleteOptions } from '../../../shared/chat-auto-delete'
import { showTextEditBox } from '../boxes/text-edit-box'
import { Avatar } from '../ui/avatar'
import { Spinner, Switch } from '../ui/controls'
import { Box, confirmBox, informBox } from '../ui/layers'
import { autoDeleteMonthOptions, blockedRowDetail, type DataExport } from '../../../shared/account-tools'
import { serverDoes } from '../../../shared/server-parts'
import { useBlockedUids } from '../app/blocked-users'
import { useRecentlyDeleted, useRecentlyDeletedOn } from '../dialogs/recently-deleted'
import { usePowerSaving, type PowerSavingOption } from '../app/power-saving'
import { openPolicy, showGuideBox, showSupportBox } from './support-boxes'
import { showProfileShareBox } from '../boxes/profile-share-box'
import { openPersonalChannel, PersonalChannelSection, showPersonalChannelBox, useOwnedChannels, usePersonalChannelCard } from '../info/personal-channel'
import { inBoth, languageEnglishNames, languageNames, languages, locale, tr, type Language } from '../../../shared/i18n'
import { onlyHereNote } from '../../../shared/backup-code-text'
import { notifyView, notifyViewPatch } from '../../../shared/notify-view'
import { listKeyTarget } from '../../../shared/list-keys'
import { closeToTrayEffective } from '../../../shared/close-to-tray'
import type { NotifyKind } from '../../../shared/notify-kinds'
import { lastKinds } from '../app/notify-kinds'

export type Page = 'main' | 'profile' | 'notifications' | 'reactions' | 'chat' | 'privacy' | 'data' | 'storage' | 'power' | 'language' | 'about' | 'auto-photo' | 'auto-video' | 'auto-file'
const titles: Record<Page, string> = { main: tr('설정'), language: tr('언어'), profile: tr('내 정보'), notifications: tr('알림 및 소리'), reactions: tr('반응'), chat: tr('채팅 설정'), privacy: tr('개인 계정 및 보안'), data: tr('데이터 및 저장공간'), storage: tr('이 기기에 보관한 파일'), power: tr('절전'), about: tr('Morse Desktop 정보'), 'auto-photo': tr('사진'), 'auto-video': tr('영상'), 'auto-file': tr('파일') }
const parents: Partial<Record<Page, Page>> = { storage: 'data', power: 'data', reactions: 'notifications', 'auto-photo': 'data', 'auto-video': 'data', 'auto-file': 'data' }
const modeLabels: Record<ThemePreference, string> = { system: tr('시스템 설정 따르기'), light: tr('라이트'), dark: tr('다크'), black: tr('순수 블랙') }

function update(patch: Partial<Preferences>): void {
  void window.morse.updatePreferences(patch).then(next => desktop.replace(next)).catch(reason => controller.toast(errorText(reason, tr('설정을 저장하지 못했습니다.')), 'error'))
}

export function Toggle({ label, detail, checked, onChange, disabled }: { label: string; detail?: string; checked: boolean; onChange(value: boolean): void; disabled?: boolean }) {
  return <label className="settings-toggle">
    <span className="settings-toggle-text"><span>{label}</span>{detail && <small>{detail}</small>}</span>
    <Switch label={label} checked={checked} disabled={disabled} onChange={onChange} />
  </label>
}

function Entry({ icon, label, detail, onClick, danger, chevron = !danger }: { icon: ReactNode; label: string; detail?: string; onClick(): void; danger?: boolean; chevron?: boolean }) {
  return <button type="button" className={`list-button${danger ? ' danger' : ''}`} onClick={onClick}>
    <span className="list-button-icon">{icon}</span>
    <span className="list-button-text"><span className="ellipsis">{label}</span>{detail && <small>{detail}</small>}</span>
    {chevron && <ChevronRight size={18} className="list-button-chevron" />}
  </button>
}

// Settings::Advanced «Version and updates» (lng_settings_check_now, lng_settings_latest_installed,
// lng_settings_update_ready, lng_settings_update_fail).
function UpdateStatus() {
  const update = useDesktop(state => state?.appUpdate ?? null)
  if (!update?.available) return null
  const text = updateWords(update)
  return <div className="settings-update">
    {text && <span className={update.status === 'error' ? 'error' : ''}>{text}</span>}
    {update.status === 'ready'
      ? <button type="button" className="button primary" onClick={() => { void window.morse.installAppUpdate().catch(() => {}) }}>{tr('재시작해 업데이트')}</button>
      : <button type="button" className="button secondary" disabled={update.status === 'checking' || update.status === 'downloading'} onClick={() => { void window.morse.checkAppUpdate().catch(() => {}) }}>{tr('업데이트 확인')}</button>}
  </div>
}

// B456: tdesktop opens Settings beside the chat list (SessionNavigation::showSettings → showSection,
// window_session_controller.cpp:1484-1496), so the bar under the list stays at hand. Here Settings covers the window, so its
// first page makes the same offer while a downloaded version waits. «Morse Desktop 정보» keeps the full status.
function ReadyUpdateEntry() {
  const version = useDesktop(state => updateReady(state?.appUpdate) ? state?.appUpdate.version ?? '' : null)
  if (version === null) return null
  return <Entry icon={<RefreshCw size={20} />} label={tr('Morse 업데이트')} detail={tr('새 버전 {0} 준비됨', [version])} chevron={false} onClick={installUpdate} />
}

// Settings::Information: photo, name, bio, Morse ID and the personal channel.
// B545 §5 (contracts/B545-reaction-push.md): users/{uid}/settings/notify.reactions, the same page the phones show —
// Telegram-iOS ReactionNotificationSettingsController.swift:226-263, 296-380: reactions to my messages and to my stories,
// each on (starting with my contacts) or off (nobody); one that is on says whose reactions notify and offers everyone or
// my contacts; with either on, the sender's name and the sound. Each change writes only its own field.
function useReactionSettings(accountUid: string) {
  const [settings, setSettings] = useState<ReactionSettings | null>(null)
  useRead(accountUid, !settings, live => { void window.morse.reactionSettings(accountUid).then(value => { if (live()) setSettings(value) }).catch(() => {}) })
  const change = (patch: ReactionSettingsPatch): void => {
    const before = settings
    if (before) setSettings({ ...before, ...patch })
    void trackWrite(window.morse.setReactionSettings(accountUid, patch)).then(setSettings).catch(reason => {
      setSettings(before); controller.toast(errorText(reason, tr('반응 알림 설정을 저장하지 못했습니다.')), 'error')
    })
  }
  return { settings, change }
}
// #113 ②: Telegram-Android's «Contact joined» (NotificationsSettingsActivity.java:210 events, :670-678 EnableContactJoined,
// on by default) — here the phones' notice that someone came in by this account's invite (contactJoined.muted).
function ContactJoinedToggle({ accountUid }: { accountUid: string }) {
  const [muted, setMuted] = useState<boolean | null>(null), [busy, setBusy] = useState(false)
  useRead(accountUid, muted === null, live => { void window.morse.contactJoinedMuted(accountUid).then(value => { if (live()) setMuted(value) }).catch(() => {}) })
  const change = (on: boolean): void => {
    if (muted === null || busy) return
    const before = muted
    setBusy(true); setMuted(!on)
    void trackWrite(window.morse.setContactJoinedMuted(accountUid, !on)).then(setMuted).catch(reason => {
      setMuted(before); controller.toast(errorText(reason, tr('초대 알림 설정을 저장하지 못했습니다.')), 'error')
    }).finally(() => setBusy(false))
  }
  return <Toggle label={tr('내 초대로 친구가 됐을 때')} detail={tr('내 초대 링크로 친구가 되면 휴대폰에 알려요')} checked={muted === null ? true : !muted} disabled={muted === null || busy} onChange={change} />
}
function ReactionsEntry({ accountUid, open }: { accountUid: string; open(): void }) {
  const { settings } = useReactionSettings(accountUid)
  const kinds = settings ? reactionKinds(settings).map(kind => kind === 'messages' ? tr('메시지', [], 'reaction-kind') : tr('스토리', [], 'reaction-kind')) : []
  return <Entry icon={<Heart size={20} />} label={tr('반응')} detail={kinds.length ? kinds.join(', ') : undefined} onClick={open} />
}
function ReactionsPage({ accountUid }: { accountUid: string }) {
  const { settings, change } = useReactionSettings(accountUid)
  if (!settings) return <p className="settings-note">{tr('불러오는 중...')}</p>
  const kind = (key: 'messages' | 'stories', label: string) => {
    const source: ReactionSource = settings[key]
    return <>
      <Toggle label={label} detail={source === 'everyone' ? tr('모든 사람에게서') : source === 'contacts' ? tr('내 연락처에서') : undefined}
        checked={source !== 'nobody'} onChange={value => change({ [key]: value ? 'contacts' : 'nobody' })} />
      {source !== 'nobody' && (['everyone', 'contacts'] as const).map(value =>
        <label key={value} className="settings-radio"><input type="radio" name={`reaction-${key}`} checked={source === value} onChange={() => change({ [key]: value })} />
          <span>{value === 'everyone' ? tr('모든 사람') : tr('내 연락처')}</span></label>)}
    </>
  }
  return <>
    <div className="section-label">{tr('알림 받을 것')}</div>
    {kind('messages', tr('내 메시지에 단 반응'))}
    {kind('stories', tr('내 스토리에 단 반응'))}
    {reactionKinds(settings).length > 0 && <>
      <div className="section-label">{tr('설정', [], 'reaction-options')}</div>
      <Toggle label={tr('보낸 사람 이름 보이기')} checked={settings.showSender} onChange={value => change({ showSender: value })} />
      <div className="section-label">{tr('소리')}</div>
      {(['default', 'none'] as const).map(value =>
        <label key={value} className="settings-radio"><input type="radio" name="reaction-sound" checked={(settings.sound ?? 'default') === value} onChange={() => change({ sound: value })} />
          <span>{value === 'default' ? tr('기본 소리') : tr('소리 없음')}</span></label>)}
    </>}
  </>
}

export function ProfilePage({ accountUid, close }: { accountUid: string; close(): void }) {
  const state = useDesktop(value => value?.selfProfile ?? null)
  // As this window knows it (name-prompt.tsx).
  const official = useDesktop(value => Boolean(value?.contacts?.marks?.[accountUid]))
  const [photoBusy, setPhotoBusy] = useState(false)
  // The personal channel (settings_information.cpp SetupPersonalChannel; iOS EditProfileView.personalChannelRow): the
  // channel linked as the server has it, except while a pick made here is on its way — that one is shown until the
  // server says the same, and goes back if the write is refused.
  const owned = useOwnedChannels(accountUid)
  const [pendingChannel, setPendingChannel] = useState<{ id: string | null } | null>(null)
  const serverChannel = state?.profile?.personalChannelId || null
  useEffect(() => { if (pendingChannel && pendingChannel.id === serverChannel) setPendingChannel(null) }, [pendingChannel, serverChannel])
  const linkedChannel = pendingChannel ? pendingChannel.id : serverChannel
  const channelCard = usePersonalChannelCard(accountUid, state?.profile?.uid ?? null, linkedChannel)
  const oldPhotos = Boolean(state?.photoUpload.history.length)
  useEffect(() => { if (oldPhotos) void window.morse.checkProfilePhotoHistory(accountUid).catch(() => {}) }, [accountUid, oldPhotos])
  if (!state || state.status === 'loading') return <div className="empty-state"><Spinner size={22} /></div>
  const self = state.status === 'ready' ? state.profile : null
  if (!self) return <div className="empty-state">
    <span>{state.message || tr('프로필을 불러오지 못했습니다.')}</span>
    <button className="button secondary" onClick={() => { void window.morse.refreshProfile(accountUid).catch(reason => controller.toast(errorText(reason, tr('프로필을 다시 불러오지 못했습니다.')), 'error')) }}>{tr('다시 불러오기')}</button>
  </div>
  const upload = state.photoUpload
  // Review 12-02 16:2x (#66 ③): the sign-up's rule, said before it saves (tdesktop EditNameBox::save, add_contact_box.cpp:1643-1654).
  const editName = (): void => showTextEditBox({ title: tr('이름'), label: tr('이름'), initial: self.displayName, maxLength: maxProfileNameLength,
    problem: name => { const problem = renameProblem(name, { name: self.displayName, official }); return problem && problem !== 'empty' ? signupNameMessage(problem) : null },
    save: displayName => window.morse.saveProfileName(accountUid, { version: self.version, displayName: displayName.trim() }).then(result => ({ outcome: result.status, message: result.message })) })
  const editBio = (): void => showTextEditBox({ title: tr('소개'), label: tr('소개'), initial: self.bio, maxLength: 500, multiline: true, note: tr('서로 연락처에 추가한 사람과 내 초대 링크를 연 사람에게 표시됩니다.'),
    save: bio => window.morse.saveBio(accountUid, { version: self.version, bio }).then(result => ({ outcome: result.status, message: result.message })) })
  async function changePhoto(): Promise<void> {
    setPhotoBusy(true)
    try { await changeProfilePhoto(accountUid) }
    catch (reason) { controller.toast(errorText(reason, tr('프로필 사진을 바꾸지 못했습니다.')), 'error') }
    finally { setPhotoBusy(false) }
  }
  async function clearPhoto(): Promise<void> {
    if (!self || !await confirmBox({ title: tr('프로필 사진 삭제'), text: tr('현재 프로필 사진을 삭제할까요?'), confirm: tr('삭제'), danger: true })) return
    try {
      const result = await trackWrite(window.morse.clearProfilePhoto(accountUid, { version: self.version }))
      if (result.status !== 'saved') controller.toast(result.message, result.status === 'rejected' ? 'error' : 'default')
    } catch (reason) { controller.toast(errorText(reason, tr('프로필 사진을 삭제하지 못했습니다.')), 'error') }
  }
  async function copyId(): Promise<void> {
    try { await window.morse.copyProfileId(accountUid); controller.toast(tr('Morse ID를 복사했습니다.')) }
    catch (reason) { controller.toast(errorText(reason, tr('Morse ID를 복사하지 못했습니다.')), 'error') }
  }
  // A restored history photo is already uploaded; it only needs to be applied.
  async function restorePhoto(id: string): Promise<void> {
    if (!self || photoBusy) return
    setPhotoBusy(true)
    const latestVersion = (): string => desktop.value?.selfProfile?.profile?.version ?? self.version
    try {
      await trackWrite(window.morse.profilePhotoHistoryAction(accountUid, { id, action: 'restore', version: self.version }))
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { unsubscribe(); reject(new Error(tr('이전 사진을 준비하지 못했습니다.'))) }, 5000)
        const check = (): void => { const value = desktop.value?.selfProfile?.photoUpload; if (value && !value.busy && value.id === id && value.status === 'ready') { clearTimeout(timer); unsubscribe(); resolve() } }
        const unsubscribe = desktop.subscribe(check)
        check()
      })
      const outcome = await trackWrite(window.morse.profilePhotoUploadAction(accountUid, { id, action: 'apply', version: latestVersion() }))
      controller.toast(outcome === 'checking' ? tr('사진이 바뀌었는지 확인하고 있어요.') : tr('이전 사진으로 바꿨습니다.'))
    } catch (reason) {
      const value = desktop.value?.selfProfile?.photoUpload
      if (value?.id === id && value.status === 'ready' && !value.busy) await window.morse.profilePhotoUploadAction(accountUid, { id, action: 'discard', version: latestVersion() }).catch(() => {})
      controller.toast(errorText(reason, tr('이전 사진으로 바꾸지 못했습니다.')), 'error')
    } finally { setPhotoBusy(false) }
  }
  async function forgetPhoto(id: string): Promise<void> {
    if (!self || photoBusy) return
    if (!await confirmBox({ title: tr('사진 기록 지우기'), text: tr('이 기기에 남은 이전 사진 기록을 지울까요? 현재 프로필 사진은 바뀌지 않습니다.'), confirm: tr('지우기'), danger: true })) return
    try { await trackWrite(window.morse.profilePhotoHistoryAction(accountUid, { id, action: 'forget', version: self.version })) }
    catch (reason) { controller.toast(errorText(reason, tr('사진 기록을 지우지 못했습니다.')), 'error') }
  }
  // editingOpenPersonalChannel / SavePersonalChannel: choosing the linked channel again does nothing; any other choice
  // is written at once with its toast, and a refused write puts the row back.
  function pickChannel(next: string | null, previous: string | null): void {
    if (next === previous) return
    controller.toast(next === null ? tr('개인 채널을 숨겼어요.') : previous === null ? tr('개인 채널을 추가했어요.') : tr('개인 채널을 바꿨어요.'))
    const pick = { id: next }
    setPendingChannel(pick)
    const restore = (): void => setPendingChannel(current => current === pick ? null : current)
    void trackWrite(window.morse.savePersonalChannel(accountUid, { channelId: next }))
      .then(result => { if (result === 'unconfirmed') { restore(); controller.toast(tr('저장 결과를 확인하지 못했습니다.')) } })
      .catch(reason => { restore(); controller.toast(errorText(reason, tr('저장하지 못했습니다.')), 'error') })
  }
  // PeerInfoSettingsItems settingsEditingItems: the row is there while a channel is linked or the account owns one.
  // Not read, it is not there: «추가» beside a channel already linked was said of a list no line had brought; it is read again when the line is back.
  const ownedList = owned?.status === 'ready' ? owned : null, ownedChannels = ownedList?.channels ?? []
  const linkedName = linkedChannel ? ownedChannels.find(channel => channel.id === linkedChannel)?.name ?? null : null
  const busy = photoBusy || upload.busy || state.saving
  return <>
    <div className="profile-edit-cover">
      <Avatar name={self.displayName || 'M'} url={state.photo.status === 'ready' ? state.photo.url : null} size={96}
        onOpen={() => { if (state.photo.status === 'ready' && state.photo.url) showPhotoViewer(state.photo.url, self.displayName || tr('내 프로필 사진'), { accountUid, peerUid: self.uid }) }} />
      <div className="profile-edit-actions">
        <button className="button secondary" disabled={busy} onClick={() => { void changePhoto() }}>{photoBusy ? <Spinner size={14} /> : <Camera size={16} />}{tr('사진 변경')}</button>
        {self.hasPhoto && <button className="button flat danger" disabled={busy} onClick={() => { void clearPhoto() }}><Trash2 size={16} />{tr('사진 삭제')}</button>}
      </div>
      {upload.busy && upload.status === 'upload' && <span className="box-note">{tr('사진을 올리는 중… {0}%', [Math.round(upload.progress * 100)])}</span>}
    </div>
    {upload.history.length > 0 && <div className="profile-history">
      <div className="section-label">{tr('이전 사진 · 눌러서 다시 사용')}</div>
      <div className="profile-history-grid">{upload.history.map(item => <div key={item.id} className="profile-history-item">
        <button type="button" className="profile-history-photo" disabled={busy} aria-label={tr('이 사진으로 바꾸기')} onClick={() => { void restorePhoto(item.id) }}><img src={item.preview} alt="" draggable={false} /></button>
        <button type="button" className="profile-history-remove" aria-label={tr('기록에서 지우기')} disabled={busy} onClick={() => { void forgetPhoto(item.id) }}><X size={12} /></button>
      </div>)}</div>
    </div>}
    <div className="section-divider" />
    <Entry icon={<User size={20} />} label={self.displayName} detail={tr('이름')} chevron={false} onClick={editName} />
    <Entry icon={<FileText size={20} />} label={self.bio || tr('소개 추가')} detail={tr('소개')} chevron={false} onClick={editBio} />
    {self.userId && <Entry icon={<AtSign size={20} />} label={`@${self.userId}`} detail={tr('Morse ID · 눌러서 복사')} chevron={false} onClick={() => { void copyId() }} />}
    {ownedList && (linkedChannel !== null || ownedChannels.length > 0) && <Entry icon={<Megaphone size={20} />} label={linkedName ?? tr('추가')} detail={tr('채널')} chevron={false}
      onClick={() => showPersonalChannelBox({ accountUid, ownedRequestId: ownedList.requestId, linkedId: linkedChannel, pick: next => pickChannel(next, linkedChannel) })} />}
    {/* iOS shows the plan and keeps the purchase screen off (MorseFeatureFlags.premiumPurchaseUIEnabled = false). */}
    <Entry icon={<Crown size={20} />} label={tr('Morse 프리미엄')} detail={self.premium ? tr('프리미엄 사용 중 · 계정 4개, 메시지 고정 10개') : tr('무료 플랜 · 계정 2개, 메시지 고정 3개')} chevron={false}
      onClick={() => { if (!self.premium) controller.toast(tr('공개 예정')) }} />
    {/* How others see the linked channel: this page is also my profile (the main menu's «내 프로필»). */}
    {channelCard && <>
      <div className="section-divider" />
      <PersonalChannelSection accountUid={accountUid} card={channelCard} onOpen={() => { close(); void openPersonalChannel(accountUid, channelCard.channelId) }} />
    </>}
    {/* tdesktop's My Profile shows the account's stories; Morse keeps adding and viewing them here. */}
    <div className="section-divider" />
    <Entry icon={<ImagePlus size={20} />} label={tr('스토리 올리기')} onClick={() => showStoryComposer(accountUid)} />
    <Entry icon={<History size={20} />} label={tr('내 스토리')} onClick={() => showOwnStoryViewer(accountUid)} />
    {self.userId && <Entry icon={<QrCodeIcon size={20} />} label={tr('내 프로필 공유')} detail={tr('QR 코드와 링크')} onClick={() => showProfileShareBox(self.displayName, self.userId, state.photo.status === 'ready' ? state.photo.url : null)} />}
  </>
}

interface StorageRow { key: string; title: string; detail: string; remove(): Promise<void>; open?(): void }

function StorageSection({ title, used, limit, rows, empty, onRemove }: { title: string; used: number; limit: number; rows: StorageRow[]; empty: string; onRemove(row: StorageRow): void }) {
  return <div className="storage-section">
    <div className="section-label">{title}</div>
    <p className="storage-usage">{tr('{0} / {1} 사용', [bytes(used), bytes(limit)])}</p>
    {!rows.length ? <p className="settings-note">{empty}</p> : rows.map(row => <div key={row.key} className="storage-row">
      <span className="storage-row-text"><strong className="ellipsis">{row.title}</strong><small>{row.detail}</small></span>
      {row.open && <button className="icon-button small" aria-label={tr('{0} 대화 열기', [row.title])} onClick={row.open}><MessageSquare size={18} /></button>}
      <button className="icon-button small" aria-label={tr('{0} 지우기', [row.title])} onClick={() => onRemove(row)}><Trash2 size={18} /></button>
    </div>)}
  </div>
}

// Device storage kept for this account: chat background photos, contact photos and voice drafts.
function StoragePage({ accountUid, onOpenChat }: { accountUid: string; onOpenChat(chatId: string): void }) {
  const [backgrounds, setBackgrounds] = useState<BackgroundStorageSnapshot | null>(null)
  const [photos, setPhotos] = useState<ContactPhotoStorage | null>(null)
  const [voices, setVoices] = useState<VoiceDraftStorageSnapshot | null>(null)
  const [loading, setLoading] = useState(true), [reload, setReload] = useState(0)
  useEffect(() => {
    let alive = true
    setLoading(true)
    void Promise.allSettled([window.morse.backgroundStorage(accountUid), window.morse.contactPhotoStorage(accountUid), window.morse.voiceDraftStorage(accountUid)]).then(([background, photo, voice]) => {
      if (!alive) return
      setBackgrounds(background.status === 'fulfilled' ? background.value : null)
      setPhotos(photo.status === 'fulfilled' ? photo.value : null)
      setVoices(voice.status === 'fulfilled' ? voice.value : null)
      setLoading(false)
    })
    return () => { alive = false }
  }, [accountUid, reload])
  async function remove(row: StorageRow): Promise<void> {
    if (!await confirmBox({ title: tr('보관 파일 지우기'), text: tr('‘{0}’을(를) 이 기기에서 지울까요?', [row.title]), confirm: tr('지우기'), danger: true })) return
    try { await trackWrite(row.remove()); controller.toast(tr('지웠습니다.')) }
    catch (reason) { controller.toast(errorText(reason, tr('지우지 못했습니다.')), 'error') }
    finally { setReload(value => value + 1) }
  }
  if (loading) return <div className="empty-state"><Spinner size={22} /></div>
  return <>
    <p className="settings-note">{tr('이 기기에만 보관된 파일입니다. 지워도 서버의 대화와 연락처는 바뀌지 않습니다.')}</p>
    {backgrounds ? <StorageSection title={tr('대화 배경 사진')} used={backgrounds.bytes} limit={backgrounds.limit} empty={tr('보관한 대화 배경 사진이 없습니다.')} onRemove={row => { void remove(row) }}
      rows={backgrounds.items.map(item => ({ key: `${item.chatId}:${item.photoId}`, title: item.title || tr('대화 목록에 없는 대화'), detail: bytes(item.bytes),
        remove: () => window.morse.removeStoredBackground(accountUid, { token: backgrounds.token, chatId: item.chatId, version: item.version, photoId: item.photoId, operationId: crypto.randomUUID() }) }))} />
      : <p className="settings-note">{tr('대화 배경 보관 정보를 불러오지 못했습니다.')}</p>}
    <div className="section-divider" />
    {photos ? <StorageSection title={tr('연락처 개인 사진')} used={photos.bytes} limit={photos.limit} empty={tr('보관한 연락처 사진이 없습니다.')} onRemove={row => { void remove(row) }}
      rows={photos.items.map(item => ({ key: `${item.uid}:${item.photoId}`, title: item.name || tr('연락처에 없는 사용자'), detail: bytes(item.bytes),
        remove: () => window.morse.removeStoredContactPhoto(accountUid, { token: photos.token, uid: item.uid, version: item.version, photoId: item.photoId, operationId: crypto.randomUUID() }) }))} />
      : <p className="settings-note">{tr('연락처 사진 보관 정보를 불러오지 못했습니다.')}</p>}
    <div className="section-divider" />
    {voices ? <StorageSection title={tr('보내지 않은 음성')} used={voices.bytes} limit={voices.limit} empty={tr('보관한 음성 초안이 없습니다.')} onRemove={row => { void remove(row) }}
      rows={voices.items.map(item => ({ key: `${item.chatId}:${item.voice.id}`, title: item.title || tr('대화 목록에 없는 대화'), detail: bytes(item.voice.bytes),
        remove: () => window.morse.removeStoredVoiceDraft(accountUid, { chatId: item.chatId, revision: item.revision, id: item.voice.id, token: voices.token, operationId: crypto.randomUUID() }),
        // The chat opens through main's check that this draft still belongs to it.
        open: item.listed ? () => { void window.morse.resolveVoiceDraftNavigation(accountUid, { chatId: item.chatId, revision: item.revision, id: item.voice.id, token: voices.token })
          .then(result => onOpenChat(result.chatId)).catch(reason => controller.toast(errorText(reason, tr('대화를 열지 못했습니다.')), 'error')) } : undefined }))} />
      : <p className="settings-note">{tr('음성 초안 보관 정보를 불러오지 못했습니다.')}</p>}
  </>
}

// iOS DataStorageView: what Morse keeps on this computer, the photo send quality, and power saving.
// TimeLimitText (settings_local_storage.cpp:139-148): months, else weeks, else «Never».
function cacheTimeLabel(days: number): string {
  const { unit, count } = cacheTimeUnit(days)
  return unit === 'never' ? tr('계속 보관') : unit === 'months' ? tr('{0}개월', [count]) : tr('{0}주', [count])
}
// #174: saved first, then a restart offered; declined, it applies from the next start (boot.ts reads it).
async function switchHardwareAcceleration(on: boolean): Promise<void> {
  try { desktop.replace(await window.morse.updatePreferences({ hardwareAcceleration: on })) }
  catch (reason) { controller.toast(errorText(reason, tr('설정을 저장하지 못했습니다.')), 'error'); return }
  if (await confirmBox({ title: tr('하드웨어 가속'), text: tr('Morse를 다시 시작하면 적용돼요. 작성 중인 내용은 저장돼요.'), confirm: tr('지금 다시 시작') })) await window.morse.relaunchApp()
}
function DataPage({ accountUid, preferences, onPage }: { accountUid: string; preferences: Preferences; onPage(page: Page): void }) {
  const [cache, setCache] = useState<number | null>(null), [clearing, setClearing] = useState(false), [clearingDrafts, setClearingDrafts] = useState(false)
  // P2 gaps-29 ★2 (tdesktop settings_local_storage.cpp:1778-1804): a kind cleared in the box counts the total again.
  const [cacheRead, setCacheRead] = useState(0)
  // #166 G16 (TA DataSettingsActivity.java:200 «Delete all drafts»; Telegram messages.clearAllDrafts): asked first — it
  // cannot be undone and reaches the account's other devices.
  async function clearDrafts(): Promise<void> {
    if (clearingDrafts || !await confirmBox({ title: tr('쓰다 만 글 모두 지우기'), text: tr('모든 대화의 보내지 않은 글을 이 계정의 모든 기기에서 지울까요? 되돌릴 수 없어요.'), confirm: tr('지우기'), danger: true })) return
    setClearingDrafts(true)
    try {
      const { left } = await trackWrite(window.morse.clearAllDrafts(accountUid))
      for (const empty of clearedFields) empty()
      controller.toast(left ? tr('쓰다 만 글을 지웠어요. 다른 기기에 있는 {0}개는 연결되면 지워져요.', [left]) : tr('쓰다 만 글을 모두 지웠어요.'))
    } catch (reason) { controller.toast(errorText(reason, tr('쓰다 만 글을 지우지 못했어요.')), 'error') }
    finally { setClearingDrafts(false) }
  }
  useEffect(() => { void window.morse.cacheUsage().then(value => setCache(Number.isFinite(value) ? value : null)).catch(() => setCache(null)) }, [clearing, cacheRead])
  const { active } = usePowerSaving(), mac = desktop.value?.platform === 'macOS'
  // #1166: here also for one who does not use the archive, and with nothing deleted yet.
  const deletedKept = useRecentlyDeletedOn(accountUid), deleted = useRecentlyDeleted().rows.length
  async function clear(): Promise<void> {
    if (clearing || !await confirmBox({ title: tr('캐시 정리'), text: tr('{0}의 캐시를 정리해요.\n메시지는 삭제되지 않으며, 필요할 때 다시 다운로드돼요.', [bytes(cache ?? 0)]) + '\n' + cacheOfAll(), confirm: tr('정리') })) return
    setClearing(true)
    try { const kept = await window.morse.clearCache(); controller.toast(kept > 0 ? changedFilesKept(kept) : tr('캐시가 정리됐어요')) }
    catch (reason) { controller.toast(errorText(reason, tr('캐시를 정리하지 못했습니다.')), 'error') }
    finally { setClearing(false) }
  }
  return <>
    <div className="section-label">{tr('비울 수 있는 캐시')}</div>
    {/* #161 stage 2: the cache told and cleared by type (tdesktop settings_local_storage.cpp:1911-1918); «모두 정리» in the box. */}
    <Entry icon={<Trash2 size={20} />} label={clearing ? tr('정리 중...') : tr('캐시 정리')} detail={cache === null ? '' : bytes(cache)} onClick={() => showCacheTypesBox(() => { void clear() }, () => setCacheRead(read => read + 1))} />
    <DownloadPathRows preferences={preferences} />
    <Entry icon={<HardDrive size={20} />} label={tr('이 기기에 보관한 파일')} detail={tr('대화 배경, 연락처 사진, 보내지 않은 음성')} onClick={() => onPage('storage')} />
    {(deletedKept || deleted > 0) && <Entry icon={<RotateCcw size={20} />} label={tr('최근 삭제한 대화')} detail={deleted ? tr('대화 {0}개', [deleted]) : ''} onClick={() => controller.openDeleted()} />}
    <Entry icon={<FileText size={20} />} label={clearingDrafts ? tr('지우는 중...') : tr('쓰다 만 글 모두 지우기')} detail={tr('모든 대화의 보내지 않은 글')} chevron={false} onClick={() => { void clearDrafts() }} />
    {/* #161 (contracts/cache-limits.md): tdesktop's «Manage local storage» bars (settings_local_storage.cpp setupLimits
        :2047-2091) — the cache's size, and how long it keeps what is not used; a change applies at once. */}
    <div className="section-label">{tr('최대 캐시 크기')} · {cacheSizeLabel(preferences.cacheLimits.bytes)}</div>
    <div className="settings-slider"><input type="range" min={0} max={cacheSizeSteps.length - 1} step={1} value={Math.max(0, cacheSizeSteps.indexOf(preferences.cacheLimits.bytes))} aria-label={tr('최대 캐시 크기')}
      onChange={event => update({ cacheLimits: { ...preferences.cacheLimits, bytes: cacheSizeSteps[Number(event.target.value)]! } })} /></div>
    <div className="section-label">{tr('보관 기간')} · {cacheTimeLabel(preferences.cacheLimits.days)}</div>
    <div className="settings-slider"><input type="range" min={0} max={cacheDaySteps.length - 1} step={1} value={Math.max(0, cacheDaySteps.indexOf(preferences.cacheLimits.days))} aria-label={tr('보관 기간')}
      onChange={event => update({ cacheLimits: { ...preferences.cacheLimits, days: cacheDaySteps[Number(event.target.value)]! } })} /></div>
    <div className="section-divider" />
    {/* #163 (contracts/auto-download.md §10): photos, videos and files, each opening its own page — Telegram's «Automatic
        media download» (tdesktop Settings › Advanced, boxes/auto_download_box.cpp). */}
    <div className="section-label">{tr('자동 미디어 다운로드')}</div>
    {autoDownloadKinds.map(kind => <Entry key={kind} icon={<Download size={20} />} label={autoDownloadKindLabel(kind)} detail={preferences.autoDownload[kind].on ? tr('받음') : tr('끔')} onClick={() => onPage(`auto-${kind}`)} />)}
    <p className="settings-note">{tr('자동으로 받은 미디어는 이 기기에 저장되어 바로 열려요.')}</p>
    <div className="section-divider" />
    <div className="section-label">{tr('전송 화질')}</div>
    {preferences.compressMediaUploads || active ? <p className="settings-note">{tr('절전 모드의 업로드 자동 압축이 켜져 있어 사진을 압축해서 보내요.')}</p> : null}
    {([['auto', tr('자동'), tr('긴 변 1280px')], ['original', tr('원본'), tr('긴 변 2560px까지')], ['compressed', tr('압축'), tr('긴 변 512px')]] as const).map(([id, label, detail]) =>
      <label key={id} className="settings-radio"><input type="radio" name="photo-quality" checked={preferences.photoSendQuality === id} onChange={() => update({ photoSendQuality: id, photoSendHd: null })} /><span>{tr('사진 화질 · {0}', [label])}<small>{detail}</small></span></label>)}
    {/* #817: videos are made smaller on a Mac alone (index.ts setVideoCompressor); elsewhere they go as they are. */}
    {!mac ? <p className="settings-note">{tr('Windows에서는 동영상을 줄이지 않고 보내요. 50 MB 미만의 동영상을 보낼 수 있어요.')}</p> : preferences.compressMediaUploads || active ? <p className="settings-note">{tr('절전 모드의 업로드 자동 압축이 켜져 있어 동영상을 360p로 압축해서 보내요.')}</p> : null}
    {mac && ([['auto', tr('자동'), '480p (960×540)'], ['original', tr('원본'), '720p (1280×720)'], ['compressed', tr('압축'), '360p']] as const).map(([id, label, detail]) =>
      <label key={id} className="settings-radio"><input type="radio" name="video-quality" checked={preferences.videoSendQuality === id} onChange={() => update({ videoSendQuality: id })} /><span>{tr('영상 화질 · {0}', [label])}<small>{detail}</small></span></label>)}
    <div className="section-divider" />
    <div className="section-label">{tr('절전 모드')}</div>
    <Entry icon={<BatteryLow size={20} />} label={tr('절전')} detail={active ? tr('켜짐') : tr('꺼짐')} onClick={() => onPage('power')} />
    {/* #174 (D20): tdesktop's graphics choices under Advanced (settings_advanced.cpp:920; a restart asked at :888-893) —
        the Data page, as its branch had it (review 12-03 18:2x: a hand-join had moved it to the download pages). */}
    <div className="section-divider" />
    <Toggle label={tr('하드웨어 가속')} detail={tr('화면이 깨지거나 깜박이면 꺼 보세요. 다시 시작하면 적용돼요.')} checked={preferences.hardwareAcceleration} onChange={on => { void switchHardwareAcceleration(on) }} />
  </>
}

// #163 (contracts/auto-download.md §10, Desktop §11 ⓐ): one kind's page — whether it comes without a press (Desktop knows
// no network, as tdesktop keeps none), from which kinds of room (dimmed while off), and for videos and files up to what size
// on the contract's bar (§5; a limit between its steps, as the 8 MB default, shows as it is until the bar moves).
function AutoDownloadPage({ kind, preferences }: { kind: AutoDownloadKind; preferences: Preferences }) {
  const setting = preferences.autoDownload[kind]
  const change = (next: Partial<typeof setting>): void => update({ autoDownload: { ...preferences.autoDownload, [kind]: { ...setting, ...next, sources: { ...setting.sources, ...next.sources } } } })
  const step = autoDownloadSizeSteps.findIndex(size => size >= setting.limit)
  return <>
    <Toggle label={tr('자동으로 받기')} checked={setting.on} onChange={on => change({ on })} />
    <div className="section-divider" />
    <div className="section-label">{tr('자동으로 받을 대화')}</div>
    {autoDownloadSources.map(source => <Toggle key={source} label={autoDownloadSourceLabel(source)} checked={setting.sources[source]} disabled={!setting.on}
      onChange={value => change({ sources: { ...setting.sources, [source]: value } })} />)}
    <p className="settings-note">{kind === 'photo' ? tr('채널은 채널 글 사진과 채널 문의방의 사진이에요.') : tr('채널은 채널 문의방의 미디어예요.')}</p>
    {kind !== 'photo' && <>
      <div className="section-divider" />
      <div className="section-label">{kind === 'video' ? tr('최대 영상 크기') : tr('최대 파일 크기')} · {tr('최대 {0}', [autoDownloadSizeLabel(setting.limit)])}</div>
      <div className="settings-slider"><input type="range" min={0} max={autoDownloadSizeSteps.length - 1} step={1} value={step < 0 ? autoDownloadSizeSteps.length - 1 : step} disabled={!setting.on}
        aria-label={kind === 'video' ? tr('최대 영상 크기') : tr('최대 파일 크기')} onChange={event => change({ limit: autoDownloadSizeSteps[Number(event.target.value)]! })} /></div>
    </>}
  </>
}

// iOS LanguagePickerView: 한국어, Русский and English, the current one checked. The window's words and main's labels
// are read when Morse starts, so a new choice is saved and Morse starts again (drafts are saved on the way out).
const languageFlags: Readonly<Record<Language, string>> = { ko: '🇰🇷', ru: '🇷🇺', en: '🇺🇸', ja: '🇯🇵' }
function LanguagePage() {
  const current = window.morse.language
  const preferences = useDesktop(state => state?.preferences ?? null)
  const [busy, setBusy] = useState(false)
  async function choose(next: Language): Promise<void> {
    if (busy || next === current) return
    // P2 gaps-27 ★: asked in the language now and again in the one chosen, as tdesktop does (lang_cloud_manager.cpp:502-504).
    if (!await confirmBox({ title: languageNames[next], text: inBoth('언어를 바꾸려면 Morse를 다시 시작해야 해요. 작성 중인 내용은 저장돼요.', next), confirm: tr('다시 시작') })) return
    setBusy(true)
    try { desktop.replace(await window.morse.updatePreferences({ language: next })); await window.morse.relaunchApp() }
    catch (reason) { controller.toast(errorText(reason, tr('설정을 저장하지 못했습니다.')), 'error'); setBusy(false) }
  }
  // P2 gaps-27 ★: ↑↓ · PageUp/PageDown · Home/End along the rows (tdesktop language_box.cpp:224-232 · :383-386).
  function move(event: KeyboardEvent<HTMLDivElement>): void {
    const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('.settings-language')]
    const index = rows.indexOf(document.activeElement as HTMLButtonElement)
    const next = listKeyTarget(event.key, index, languages.length, languages.length)
    if (next === null) return
    event.preventDefault(); rows[next]?.focus()
  }
  return <>
    {/* #174 D15: tdesktop LanguageBox::setupTop (language_box.cpp:1557-1575) — «Show Translate Button» above the languages.
        On by default here (tdesktop: off) — approved 12-04, automatic translation is Morse's main feature. */}
    <div className="section-label">{tr('메시지 번역')}</div>
    <Toggle label={tr('번역 단추 보이기')} detail={tr('텍스트가 있는 메시지의 메뉴에 «번역»이 나와요.')} checked={preferences?.translateButton !== false} onChange={value => update({ translateButton: value })} />
    <div className="section-divider" />
    <p className="settings-note">{tr('언어를 바꾸면 Morse가 다시 시작돼요')}</p>
    <div className="settings-language-list" role="listbox" aria-label={tr('언어')} onKeyDown={move}>
    {languages.map(id => <button key={id} type="button" role="option" aria-selected={id === current} className="settings-language" lang={id} disabled={busy} onClick={() => { void choose(id) }}>
      <span className="settings-language-flag" aria-hidden="true">{languageFlags[id]}</span>
      {/* P2 gaps-27 ★ (tdesktop language_box.cpp:332-339): its own name, and its English name under it. */}
      <span className="settings-language-text"><strong>{languageNames[id]}</strong><small>{languageEnglishNames[id]}</small></span>
      {id === current && <CircleCheck size={22} className="settings-language-check" />}
    </button>)}
    </div>
  </>
}

// iOS PowerSavingView: turned on always or by a low battery, and then every option applies.
function PowerSavingPage({ preferences }: { preferences: Preferences }) {
  const { active, effective } = usePowerSaving()
  const option = (key: PowerSavingOption, label: string, detail: string) =>
    <Toggle label={label} detail={detail} checked={effective(key)} disabled={active} onChange={value => update({ [key]: value })} />
  return <>
    <div className="settings-hero"><strong>{tr('배터리를 더 오래')}</strong><span>{tr('애니메이션, 업로드 크기와 입력 중 표시를 조정해 배터리 사용을 줄여요')}</span></div>
    {active && <p className="settings-note">{tr('절전 모드 활성화됨 · 절전 모드가 켜져 있는 동안 모든 옵션이 적용돼요. 바꾸려면 절전 모드를 끄거나 충전하세요.')}</p>}
    <div className="section-label">{tr('자동화')}</div>
    <Toggle label={tr('배터리 부족 시 자동')} detail={tr('20% 이하로 떨어지면 절전 모드 자동 켜짐')} checked={preferences.powerSavingAuto} onChange={value => update({ powerSavingAuto: value })} />
    <Toggle label={tr('항상 켜기')} detail={tr('배터리 상태와 무관하게 모든 절전 옵션 활성화')} checked={preferences.powerSavingAlwaysOn} onChange={value => update({ powerSavingAlwaysOn: value })} />
    <div className="section-label">{tr('미디어')}</div>
    {option('compressMediaUploads', tr('업로드 자동 압축'), desktop.value?.platform === 'macOS' ? tr('사진과 동영상을 보낼 때 자동으로 압축') : tr('사진을 보낼 때 자동으로 압축'))}
    {/* Review 12-02 19:0x (D26): tdesktop «Stickers in chats» (settings_power_saving.cpp:148). */}
    {option('pauseChatStickers', tr('대화 스티커 멈추기'), tr('대화의 움직이는 스티커를 첫 장면에 멈춰 둠'))}
    <div className="section-label">{tr('인터페이스')}</div>
    {option('reduceMessageAnimations', tr('메시지 애니메이션 줄이기'), tr('스크롤, 등장 효과 단순화'))}
    {option('disableTypingIndicators', tr('입력 중 표시 끄기'), tr('상대방의 입력 중 표시 안 받음'))}
  </>
}

// AccountSecurityView «자동 회원 탈퇴» (AutoDeleteAccountSheet): the account goes after this long without a visit.
const autoDeleteLabels: Record<number, [string, string]> = { 0: [tr('끔'), tr('자동 삭제 안 함')], 1: [tr('1개월'), tr('30일 미접속 시')], 3: [tr('3개월'), tr('90일 미접속 시')], 6: [tr('6개월'), tr('180일 미접속 시')], 12: [tr('1년'), tr('360일 미접속 시')] }
// #832: the window follows what is kept — a pick that was not goes back in it too, not only in the row behind it.
function AutoDeleteMonthsBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const months = autoDeleteMonths.use(accountUid)
  return <Box title={tr('자동 회원 탈퇴')} width={380} className="settings-list-box" onClose={close} buttons={<button className="button flat" onClick={close}>{tr('완료')}</button>}>
    <p className="box-text">{tr('오래 접속하지 않으면 계정이 자동으로 삭제돼요', [])}</p>
    {autoDeleteMonthOptions.map(value => <label key={value} className="settings-radio"><input type="radio" name="auto-delete-months" checked={months === value}
      onChange={() => { void autoDeleteMonths.pick(accountUid, value) }} />
      <span>{autoDeleteLabels[value]![0]}<small>{autoDeleteLabels[value]![1]}</small></span></label>)}
  </Box>
}
function AutoDeleteEntry({ accountUid }: { accountUid: string }) {
  const months = autoDeleteMonths.use(accountUid)
  useRead(accountUid, months === null, () => { void autoDeleteMonths.load(accountUid) })
  const open = (): void => { controller.showLayer(close => <AutoDeleteMonthsBox accountUid={accountUid} close={close} />) }
  return <Entry icon={<Timer size={20} />} label={tr('자동 회원 탈퇴')} detail={months === null ? '' : months === 0 ? tr('꺼짐') : autoDeleteLabels[months]?.[0] ?? tr('{0}개월', [months])} onClick={open} />
}

// The new-chat auto-delete default lives with the account, not this device: the row asks for it wherever it stands, and names none until it is there.
export function NewChatTimerEntry({ accountUid }: { accountUid: string }) {
  const seconds = autoDeleteDefault.use(accountUid)
  useRead(accountUid, seconds === null, () => { void autoDeleteDefault.load(accountUid) })
  return <Entry icon={<Timer size={20} />} label={tr('자동 삭제 메시지')} onClick={() => showAutoDeleteDefaultsBox(accountUid)}
    detail={seconds === null ? tr('새 채팅 기본값') : tr('새 채팅 기본값 · {0}', [autoDeleteOptions.find(item => item.seconds === seconds)?.label ?? tr('자동 삭제 꺼짐')])} />
}

// AccountSecurityView DataExportSheet: the server prepares a JSON file and a download address that expires.
function DataExportBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const [busy, setBusy] = useState(false), [result, setResult] = useState<DataExport | null>(null), [error, setError] = useState('')
  async function start(): Promise<void> {
    if (busy) return
    setBusy(true); setError('')
    try { setResult(await window.morse.requestDataExport(accountUid)) }
    catch (reason) { setError(tr('익스포트 실패: {0}', [errorText(reason, tr('다시 시도해 주세요.'))])) }
    finally { setBusy(false) }
  }
  return <Box title={tr('내 데이터 다운로드')} width={400} className="plain-headings" onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <p className="box-text">{tr('아래 정보를\nJSON 파일로 다운로드할 수 있어요', [])}</p>
    <div className="section-label">{tr('포함되는 정보')}</div>
    <ul className="export-list"><li>{tr('프로필 정보 (사용자 ID, 표시명)')}</li><li>{tr('연락처 목록')}</li><li>{tr('채널 구독 정보')}</li><li>{tr('차단된 사용자 목록')}</li><li>{tr('개인정보 설정과 2단계 인증 상태')}</li></ul>
    {result ? <>
      <p className="box-note">{tr('{0} JSON 파일 준비됨 · {1}까지', [bytes(result.fileSizeBytes), new Date(result.expiresAt).toLocaleString(locale())])}</p>
      <button className="button primary block" onClick={() => { void window.morse.openDataExport(result.downloadURL).catch(reason => controller.toast(errorText(reason, tr('내려받지 못했습니다.')), 'error')) }}><Download size={16} />{tr('내려받기')}</button>
    </> : <button className="button primary block" disabled={busy} onClick={() => { void start() }}>{busy ? <><Spinner size={14} />{tr('요청 중...')}</> : tr('다운로드 요청')}</button>}
    <p className="box-note">{tr('처리에 최대 1분이 걸려요. 메시지는 담기지 않아요.')}</p>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}
function showDataExportBox(accountUid: string): void { controller.showLayer(close => <DataExportBox accountUid={accountUid} close={close} />) }

// Settings::Main as a layer with its own back navigation.
function SettingsBox({ accountUid, initialPage, close }: { accountUid: string; initialPage: Page; close(): void }) {
  const [page, setPage] = useState<Page>(initialPage)
  const place = usePagePlace(page)
  const preferences = useDesktop(state => state?.preferences ?? null)
  const systemDark = useDesktop(state => state?.systemDark ?? true)
  const dark = preferences?.theme === 'dark' || preferences?.theme === 'black' || (preferences?.theme === 'system' && systemDark)
  const profile = useDesktop(state => state?.selfProfile ?? null)
  // B327: the personal · group · channel switches are the account's (users/{uid} push*Enabled), written one field at a time. The switch moves at once,
  // until the account's own value says so, and goes back when it was not kept.
  const kept = profile?.status === 'ready' ? profile.profile?.notifyKinds ?? null : null
  const [asked, setAsked] = useState<Partial<Record<NotifyKind, boolean>>>({})
  useEffect(() => { setAsked({}) }, [accountUid])
  useEffect(() => { setAsked(current => kept ? Object.fromEntries(Object.entries(current).filter(([kind, on]) => kept[kind as NotifyKind] !== on)) : current) }, [kept?.personal, kept?.group, kept?.channel])
  const kinds = kept && { ...kept, ...asked }, shownKinds = kinds ?? lastKinds(accountUid, kept)
  const keptNow = useRef(kept); keptNow.current = kept
  const without = (all: Partial<Record<NotifyKind, boolean>>, kind: NotifyKind): Partial<Record<NotifyKind, boolean>> => Object.fromEntries(Object.entries(all).filter(([each]) => each !== kind))
  const setKind = async (kind: NotifyKind, value: boolean): Promise<void> => {
    setAsked(current => ({ ...current, [kind]: value }))
    try {
      await trackWrite(window.morse.setNotifyKind(accountUid, kind, value))
      // Off and on again quickly: the account may say the last alone, which it said before — nothing changes there for the effect above to see.
      setAsked(current => keptNow.current?.[kind] === value && current[kind] === value ? without(current, kind) : current)
    }
    catch (reason) { setAsked(({ [kind]: last, ...rest }) => last === undefined || last === value ? rest : { ...rest, [kind]: last }); controller.toast(errorText(reason, tr('알림 설정을 저장하지 못했습니다.')), 'error') }
  }
  const account = useDesktop(state => state?.accounts.find(item => item.uid === state.activeAccountUid) ?? null)
  const notifications = useDesktop(state => state?.notifications ?? null)
  const integration = useDesktop(state => state?.platformIntegration ?? null)
  const blocked = useBlockedUids(accountUid)
  const appVersion = useDesktop(state => state?.appVersion ?? '')
  const lockEnabled = useDesktop(value => value?.appLock?.enabled ?? false)
  const otherAccounts = useDesktop(value => (value?.accountStates.length ?? 0) > 1)
  if (!preferences) return null
  const name = profile?.profile?.displayName || account?.displayName || ''
  const userId = profile?.profile?.userId || account?.userId || ''
  async function signOut(): Promise<void> {
    if (!await confirmBox({ title: tr('로그아웃'), text: tr('이 컴퓨터에서 이 계정을 로그아웃할까요? 이 컴퓨터에 있는 이 계정의 초안과 아직 보내지 못한 메시지는 지워져요. {1} 서버에 있는 대화는 남아요.{0}\n\n다시 로그인하려면 이 계정으로 로그인된 휴대폰(QR 코드 스캔용), 복구 코드, 연결해 둔 Apple이나 Google 계정 중 하나가 필요해요.', [otherAccounts ? tr(' 다른 계정은 계속 연결되어 있어요.') : '', onlyHereNote()]), confirm: tr('로그아웃'), danger: true,
      other: { label: tr('복구 코드 바꾸기'), run: () => { void changeBackupCode(accountUid) } } })) return
    try { close(); await window.morse.authentication.signOut() }
    catch (reason) { controller.toast(errorText(reason, tr('로그아웃하지 못했습니다.')), 'error') }
  }
  return <section className="box settings-box" role="dialog" aria-modal="true" aria-label={titles[page]}>
    <header className="box-title">
      {page !== 'main' && <button className="icon-button small" aria-label={tr('뒤로')} onClick={() => setPage(parents[page] ?? 'main')}><ArrowLeft size={18} /></button>}
      <h2>{titles[page]}</h2>
      <button className="icon-button small" aria-label={tr('닫기')} data-autofocus onClick={close}><X size={18} /></button>
    </header>
    <div className="settings-body" ref={place.ref} onScroll={place.onScroll}>
      {page === 'main' && <>
        <ReadyUpdateEntry />
        <button type="button" className="settings-profile editable" onClick={() => setPage('profile')}>
          <Avatar name={name || 'M'} url={profile?.photo.status === 'ready' ? profile.photo.url : null} size={64} />
          <span className="settings-profile-text"><strong className="ellipsis">{name}</strong>{userId && <span>@{userId}</span>}</span>
        </button>
        <div className="section-label">{tr('계정')}</div>
        <AccountsList variant="settings" onDone={close} />
        <Entry icon={<User size={20} />} label={tr('내 정보')} detail={tr('사진, 이름, 소개')} onClick={() => setPage('profile')} />
        <Entry icon={<Bell size={20} />} label={tr('알림 및 소리')} onClick={() => setPage('notifications')} />
        <Entry icon={<MessageSquare size={20} />} label={tr('채팅 설정')} detail={tr('테마, 배경, 글자 크기, 보내기 키')} onClick={() => setPage('chat')} />
        <Entry icon={<Shield size={20} />} label={tr('개인 계정 및 보안')} onClick={() => setPage('privacy')} />
        <Entry icon={<Globe size={20} />} label={tr('언어')} detail={languageNames[window.morse.language]} onClick={() => setPage('language')} />
        <Entry icon={<HardDrive size={20} />} label={tr('데이터 및 저장공간')} detail={tr('사진 화질, 캐시, 절전')} onClick={() => setPage('data')} />
        <Entry icon={<Keyboard size={20} />} label={tr('키보드 단축키')} onClick={() => showShortcutsBox(desktop.value?.platform ?? 'unsupported')} />
        {/* SettingsView: 기능 소개 · 고객 센터 · 개인정보처리방침 · 이용약관(6A-3) · 커뮤니티 가이드라인. */}
        <div className="section-divider" />
        <Entry icon={<Lightbulb size={20} />} label={tr('기능 소개')} onClick={showGuideBox} />
        <Entry icon={<CircleHelp size={20} />} label={tr('고객 센터')} onClick={() => showSupportBox(accountUid, appVersion)} />
        <Entry icon={<ShieldCheck size={20} />} label={tr('개인정보처리방침')} onClick={() => openPolicy('privacy')} />
        <Entry icon={<FileText size={20} />} label={tr('이용약관')} onClick={() => openPolicy('terms')} />
        <Entry icon={<Users size={20} />} label={tr('커뮤니티 가이드라인')} onClick={() => openPolicy('community')} />
        <Entry icon={<Info size={20} />} label={tr('Morse Desktop 정보')} onClick={() => setPage('about')} />
        <div className="section-divider" />
        <Entry icon={<LogOut size={20} />} label={tr('로그아웃')} danger onClick={() => { void signOut() }} />
      </>}
      {page === 'profile' && <ProfilePage accountUid={accountUid} close={close} />}
      {page === 'notifications' && <>
        {notifications && !notifications.supported && <p className="settings-note">{notifications.message}</p>}
        <Toggle label={tr('데스크톱 알림')} checked={preferences.notifications} disabled={notifications?.supported === false} onChange={value => update({ notifications: value })} />
        {/* iOS NotificationSettingsView: 알림 받기 · 알림 방식 · 앱 사용 중 · 앱 아이콘 배지. */}
        <div className="section-label">{tr('알림 받기')}</div>
        <Toggle label={tr('개인 대화', [], 'notify')} detail={tr('1:1 메시지 알림')} checked={shownKinds?.personal ?? preferences.notifyPersonal} disabled={!preferences.notifications || !kinds} onChange={value => { void setKind('personal', value) }} />
        <Toggle label={tr('그룹', [], 'notify')} detail={tr('그룹 메시지 알림')} checked={shownKinds?.group ?? preferences.notifyGroup} disabled={!preferences.notifications || !kinds} onChange={value => { void setKind('group', value) }} />
        <Toggle label={tr('채널', [], 'notify')} detail={tr('구독한 채널의 새 게시물')} checked={shownKinds?.channel ?? preferences.notifyChannel} disabled={!preferences.notifications || !kinds} onChange={value => { void setKind('channel', value) }} />
        {/* B545 §5: «반응» last in the group, as the phones put it under their stories row (Telegram-iOS
            NotificationsAndSoundsController.swift:563-601); its line names the kinds that notify. */}
        <ReactionsEntry accountUid={accountUid} open={() => setPage('reactions')} />
        <div className="section-label">{tr('알림 방식')}</div>
        <Toggle label={tr('소리')} checked={preferences.notificationSound} disabled={!preferences.notifications} onChange={value => update({ notificationSound: value })} />
        {/* B378 ②: tdesktop «Flash the taskbar icon» / «Bounce the Dock icon» (settings_notifications.cpp:970-981), apart from
            desktop notifications as there. */}
        <Toggle label={desktop.value?.platform === 'Windows' ? tr('작업 표시줄 아이콘 깜박이기') : tr('Dock 아이콘 튀기기')} detail={tr('창이 뒤에 있을 때 새 메시지가 오면 알려 줍니다')} checked={preferences.flashOnNotification} onChange={value => update({ flashOnNotification: value })} />
        {/* gaps-3 #4: tdesktop's two boxes (settings_notifications.cpp:1085-1127) — the name, then the preview, which needs it. */}
        <Toggle label={tr('보낸 사람 이름')} detail={tr('알림에 대화 이름을 표시합니다')} checked={notifyView(preferences) !== 'nothing'} disabled={!preferences.notifications}
          onChange={value => update(notifyViewPatch('name', value))} />
        <Toggle label={tr('메시지 미리보기')} detail={tr('알림에 메시지 내용을 표시합니다')} checked={notifyView(preferences) === 'preview'} disabled={!preferences.notifications}
          onChange={value => update(notifyViewPatch('preview', value))} />
        <div className="section-label">{tr('앱 사용 중')}</div>
        <Toggle label={tr('앱 사용 중 알림')} detail={tr('Morse를 사용하는 동안 다른 메시지 도착 시 표시')} checked={preferences.inAppNotifications} disabled={!preferences.notifications} onChange={value => update({ inAppNotifications: value })} />
        {/* P2 gaps 3 #5: tdesktop «Show notifications from — All accounts» (settings_notifications.cpp:899-940), with two or more. */}
        {otherAccounts && <>
          <div className="section-label">{tr('알림 받을 계정')}</div>
          <Toggle label={tr('모든 계정')} detail={tr('끄면 지금 쓰고 있는 계정의 알림만 받습니다')} checked={preferences.notifyAllAccounts} disabled={!preferences.notifications} onChange={value => update({ notifyAllAccounts: value })} />
        </>}
        <div className="section-label">{tr('앱 아이콘 배지')}</div>
        <Toggle label={tr('배지 표시')} detail={desktop.value?.platform === 'Windows' ? tr('작업 표시줄 아이콘에 알림 카운트 표시') : tr('Dock 아이콘에 알림 카운트 표시')} checked={preferences.showUnreadBadge} onChange={value => update({ showUnreadBadge: value })} />
        {preferences.showUnreadBadge && <>
          <label className="settings-radio"><input type="radio" name="badge-mode" checked={preferences.badgeMode === 'messages'} onChange={() => update({ badgeMode: 'messages' })} /><span>{tr('메시지 수')}<small>{tr('안 읽은 메시지 총 개수')}</small></span></label>
          <label className="settings-radio"><input type="radio" name="badge-mode" checked={preferences.badgeMode === 'chats'} onChange={() => update({ badgeMode: 'chats' })} /><span>{tr('채팅 수')}<small>{tr('안 읽은 채팅방 개수')}</small></span></label>
          {/* F-AC-005: tdesktop «Include muted chats» (settings/sections/settings_notifications.cpp:1340). */}
          <Toggle label={tr('알림 끈 대화 포함')} detail={tr('알림을 끈 대화의 안 읽은 메시지도 셉니다')} checked={preferences.badgeIncludeMuted} onChange={value => update({ badgeIncludeMuted: value })} />
          {/* D17: tdesktop «Show total unread count» in the window title (settings_advanced.cpp:361) — the badge keeps its number. */}
          <Toggle label={tr('창 제목에 안 읽은 수 표시')} checked={preferences.titleUnreadCount} onChange={value => update({ titleUnreadCount: value })} />
        </>}
        {/* B374: only Windows has a tray, so the toggle shows what Windows does — the tray until the person chooses. */}
        {/* P2 gaps-69 A1 (settings_advanced.cpp:639-670): a tray that could not be made says so where its toggle would be. */}
        {desktop.value?.platform === 'Windows' && integration && !integration.trayAvailable && integration.message && <p className="settings-note">{integration.message}</p>}
        {integration?.trayAvailable && <Toggle label={tr('창을 닫으면 트레이로 최소화')} checked={closeToTrayEffective(preferences, 'win32')} onChange={value => update({ closeToTrayChoice: value })} />}
        {/* D19: tdesktop «Show warning before quitting with ⌘Q» (settings_advanced.cpp:571-588) — macOS only, as there. */}
        {desktop.value?.platform === 'macOS' && <Toggle label={tr('⌘Q로 종료하기 전에 경고 보이기')} checked={preferences.macWarnBeforeQuit} onChange={value => update({ macWarnBeforeQuit: value })} />}
        {/* B378 ③: tdesktop «Launch Telegram when system starts» and «Launch minimized», the second only while the first is on
            and never over a local passcode (settings_advanced.cpp:673-744). Windows only, as there. */}
        {desktop.value?.platform === 'Windows' && <>
          <Toggle label={tr('Windows 시작 시 Morse 실행')} checked={preferences.autoStart} onChange={value => update({ autoStart: value })} />
          {preferences.autoStart && <Toggle label={tr('최소화된 상태로 시작')} detail={tr('창을 열지 않고 알림 영역에서 시작합니다')} checked={preferences.startMinimized && !lockEnabled}
            // P2 gaps-69 A2 (settings_advanced.cpp:733-738): under a local passcode an inform box, and the toggle stays off.
            onChange={value => { if (value && lockEnabled) informBox({ text: tr('앱 잠금이 켜져 있으면 최소화된 상태로 시작할 수 없어요. 앱 잠금을 먼저 꺼 주세요.') }); else update({ startMinimized: value }) }} />}
        </>}
        {/* #113 ②: a section of its own, last as on the phones (#927), as Telegram-Android's «Events» (NotificationsSettingsActivity.java:210) holds «Contact joined». */}
        {serverDoes.contactJoined && <><div className="section-label">{tr('그 밖의 알림')}</div>
          <ContactJoinedToggle accountUid={accountUid} /></>}
      </>}
      {page === 'reactions' && <ReactionsPage accountUid={accountUid} />}
      {page === 'chat' && <>
        {/* Chat themes ③ (user 12-06 21:4x): the theme cards, then the mode — «블랙» is «클래식»'s (chat-theme-choices.ts). */}
        <div className="section-label"><Palette size={14} />{' '}{tr('테마')}</div>
        <ChatThemePicker preferences={preferences} onChoose={chatTheme => update({ chatTheme })} />
        <div className="section-label">{tr('모드')}</div>
        {modeChoices(preferences.chatTheme, preferences.theme).map(mode => <label key={mode} className="settings-radio">
          <input type="radio" name="theme" checked={preferences.theme === mode} onChange={() => update(mode === 'dark' || mode === 'black' ? { theme: mode, nightTheme: mode } : { theme: mode })} /><span>{modeLabels[mode]}</span>
        </label>)}
        {/* Chat theme motion (contract §9 · theme.motion.*): only under a theme that moves («구름» · «오로라»). */}
        {motionKind(preferences.chatTheme, dark) && <label className="settings-select"><span>{tr('배경 움직임')}</span>
          <select value={preferences.chatMotion} aria-label={tr('배경 움직임')} onChange={event => update({ chatMotion: event.target.value as MotionStrength })}>
            {motionStrengths.map(strength => <option key={strength} value={strength}>{strength === 'off' ? tr('끔') : strength === 'subtle' ? tr('은은하게') : tr('또렷하게')}</option>)}
          </select>
        </label>}
        <Entry icon={<ImageIcon size={20} />} label={tr('기본 채팅 배경')} detail={tr('따로 정하지 않은 대화에 적용')} onClick={() => showChatBackgroundBox(accountUid, null)} />
        <div className="section-divider" />
        <Entry icon={<FolderOpen size={20} />} label={tr('채팅 폴더')} detail={tr('폴더 추가, 편집, 순서 바꾸기')} onClick={() => showFoldersBox(accountUid)} />
        <NewChatTimerEntry accountUid={accountUid} />
        <div className="section-divider" />
        <div className="section-label">{tr('메시지 글자 크기 · {0}', [preferences.messageFontSize])}</div>
        <div className="settings-slider"><span>A</span><input type="range" min={13} max={20} step={1} value={preferences.messageFontSize} aria-label={tr('메시지 글자 크기')} onChange={event => update({ messageFontSize: Number(event.target.value) })} /><span className="large">A</span></div>
        <div className="section-divider" />
        <Toggle label={tr('Enter로 전송')} detail={preferences.enterToSend ? tr('Shift + Enter로 줄을 바꿉니다') : tr('⌘/Ctrl + Enter로 보냅니다')} checked={preferences.enterToSend} onChange={value => update({ enterToSend: value })} />
        <Toggle label={tr('맞춤법 검사')} checked={preferences.spellCheck} onChange={value => update({ spellCheck: value })} />
        {/* Review 12-02 19:0x (D13): tdesktop «Suggest emoji» (settings_chat.cpp:1480-1490), before «Suggest stickers by emoji» (:1517). */}
        <Toggle label={tr('이모지 제안')} detail={tr('입력하는 낱말에 맞는 이모지를 입력란 위에 보여 줍니다')} checked={preferences.suggestEmoji} onChange={value => update({ suggestEmoji: value })} />
        <Toggle label={tr('이모지로 스티커 제안')} checked={preferences.suggestStickersByEmoji} onChange={value => update({ suggestStickersByEmoji: value })} />
        {/* P2 gaps-5: tdesktop «Use large emoji» (settings_chat.cpp:1452-1458). */}
        {/* Review 12-02 19:0x (D13): tdesktop «Loop animated stickers» (settings_chat.cpp:1525-1531). */}
        <Toggle label={tr('스티커 반복 재생')} detail={tr('끄면 대화의 움직이는 스티커가 한 번만 재생돼요')} checked={preferences.loopAnimatedStickers} onChange={value => update({ loopAnimatedStickers: value })} />
        <Toggle label={tr('큰 이모지')} detail={tr('이모지만 쓴 메시지를 크게 보여 줍니다')} checked={preferences.largeEmoji} onChange={value => update({ largeEmoji: value })} />
        {/* D12 (contracts/quick-reaction.md): tdesktop's quick action on a double click — reply (default), react, none
            (history_view_quick_action.h) — and the account's quick reaction (messages.setDefaultReaction). */}
        <div className="section-divider" />
        <div className="section-label">{tr('메시지를 두 번 누르면')}</div>
        {([['reply', tr('답장')], ['react', tr('빠른 반응')], ['none', tr('아무것도 안 함')]] as const).map(([id, label]) => <label key={id} className="settings-radio">
          <input type="radio" name="double-click" checked={preferences.doubleClickAction === id} onChange={() => update({ doubleClickAction: id })} /><span>{label}</span></label>)}
        <QuickReactionEntry accountUid={accountUid} />
        <div className="section-divider" />
        <div className="section-label">{tr('프라이버시')}</div>
        <Toggle label={tr('입력 중 표시 보내기')} detail={tr('상대방에게 입력 중인 상태 알리기')} checked={preferences.sendTypingIndicator} onChange={value => update({ sendTypingIndicator: value })} />
      </>}
      {/* #1004 (contracts/1004-privacy-screen.md; the user, 12-26): Telegram's order (Telegram-iOS PrivacyAndSecurityController.swift:668-823) on the three apps —
          the account's safety, «개인정보», «내 데이터», leaving. The file and story rows are this app's own, beside what they belong to. */}
      {page === 'privacy' && <>
        <Entry icon={<ShieldOff size={20} />} label={tr('차단된 사용자')} detail={blockedRowDetail(blocked?.length ?? null)} onClick={() => showBlockedUsersBox(accountUid)} />
        <Entry icon={<Lock size={20} />} label={tr('앱 잠금')} detail={lockEnabled ? tr('켜짐') : tr('꺼짐')} onClick={() => showPasscodeSettings(lockEnabled)} />
        <TwoStepEntry accountUid={accountUid} render={(detail, open) => <Entry icon={<ShieldCheck size={20} />} label={tr('2단계 인증')} detail={detail} onClick={open} />} />
        <Entry icon={<KeyRound size={20} />} label={tr('복구 코드')} detail={tr('새 복구 코드를 만들어요')} onClick={() => { void changeBackupCode(accountUid) }} />
        <Entry icon={<MonitorSmartphone size={20} />} label={tr('활성 세션')} detail={tr('이 계정으로 로그인한 기기')} onClick={() => showSessionsBox(accountUid)} />
        {/* #174 D24: tdesktop «File open confirmations» (settings_privacy_security.cpp:1140-1160). */}
        <Entry icon={<FileText size={20} />} label={tr('파일 열기 확인')} detail={tr('확인 없이 열 파일 종류')} onClick={() => showFileConfirmationsBox()} />
        <NewChatTimerEntry accountUid={accountUid} />
        <p className="settings-note">{tr('새로 시작하는 대화의 메시지를 정한 시간이 지나면 지워요.')}</p>
        <div className="section-divider" />
        <div className="section-label">{tr('개인정보')}</div>
        <PrivacyRows accountUid={accountUid} />
        <Toggle label={tr('스토리 몰래 보기')} detail={tr('켜면 이 컴퓨터에서 스토리를 볼 때 열람 기록을 남기지 않습니다. 반응을 보내면 스토리를 올린 사람이 내가 본 것을 알 수 있습니다.')} checked={preferences.storyStealth} onChange={value => update({ storyStealth: value })} />
        <p className="settings-note">{tr('누가 내 정보를 보고, 나에게 연락하고, 나를 그룹에 넣을 수 있는지 정해요.')}</p>
        <div className="section-divider" />
        <div className="section-label">{tr('내 데이터')}</div>
        <Entry icon={<Download size={20} />} label={tr('내 데이터 다운로드')} detail={tr('내 데이터를 가져가세요')} onClick={() => showDataExportBox(accountUid)} />
        <AutoDeleteEntry accountUid={accountUid} />
        <div className="section-divider" />
        <Entry icon={<Trash2 size={20} />} label={tr('회원 탈퇴')} detail={tr('계정을 영구 삭제')} danger onClick={() => { void deleteAccount(accountUid, profile?.profile?.userId ?? '', close) }} />
      </>}
      {page === 'data' && <DataPage accountUid={accountUid} preferences={preferences} onPage={setPage} />}
      {(page === 'auto-photo' || page === 'auto-video' || page === 'auto-file') && <AutoDownloadPage kind={page.slice('auto-'.length) as AutoDownloadKind} preferences={preferences} />}
      {page === 'power' && <PowerSavingPage preferences={preferences} />}
      {page === 'language' && <LanguagePage />}
      {page === 'storage' && <StoragePage accountUid={accountUid} onOpenChat={chatId => { close(); controller.openChat(chatId) }} />}
      {page === 'about' && <div className="settings-about">
        <img src="/morse.png" alt="" /><strong>Morse Desktop</strong><span>{tr('버전 {0}', [appVersion])}</span>
        <UpdateStatus />
        <LicenseLine />
        <button type="button" className="intro-link" onClick={showNoticesBox}>{tr('오픈소스 라이선스')}</button>
      </div>}
    </div>
  </section>
}

// #1004: what is told of the Morse ID, and private mode, which keeps it out of search (the phones' card at the top and «공개 범위», in the row's own box).
function MorseIdBox({ accountUid, photoRule, close }: { accountUid: string; photoRule: boolean; close(): void }) {
  const isPrivate = privateMode.use(accountUid), userId = useDesktop(state => state?.selfProfile?.profile?.userId || state?.accounts.find(item => item.uid === accountUid)?.userId || '')
  useRead(accountUid, isPrivate === null, () => { void privateMode.load(accountUid) })
  return <Box title="Morse ID" width={400} className="settings-list-box" onClose={close} buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    {userId && <p className="box-text"><strong>@{userId}</strong></p>}
    <p className="box-text">{tr('Morse ID는 서로 추가한 친구와 내 링크를 연 사람에게 보여요')}</p>
    <p className="box-note">{photoRule ? tr('표시 이름은 검색·초대·대화방에서 다른 사람에게 보여요. 이름을 따로 정하지 않았다면 Morse ID가 이름으로 모두에게 보여요.\n\nMorse ID와 소개는 서로 연락처에 추가한 친구와 내 초대 링크를 연 사람에게만 보여요. 내 프로필 링크를 연 사람에게는 Morse ID도 보여요. 프로필 사진은 «프로필 사진» 설정을 따라요.\n\n비공개 모드를 켜면 Morse ID로 검색해도 나오지 않아요.')
      : tr('표시 이름은 검색·초대·대화방에서 다른 사람에게 보여요. 이름을 따로 정하지 않았다면 Morse ID가 이름으로 모두에게 보여요.\n\nMorse ID와 프로필 사진, 소개는 서로 연락처에 추가한 친구와 내 초대 링크를 연 사람에게만 보여요. 내 프로필 링크를 연 사람에게는 Morse ID도 보여요.\n\n비공개 모드를 켜면 Morse ID로 검색해도 나오지 않아요.')}</p>
    <div className="section-divider" />
    <Toggle label={tr('비공개 모드')} detail={tr('Morse ID 검색에 나오지 않아요')} checked={isPrivate ?? false} disabled={isPrivate === null} onChange={next => { void privateMode.pick(accountUid, next) }} />
  </Box>
}
const showMorseIdBox = (accountUid: string, photoRule: boolean): void => { controller.showLayer(close => <MorseIdBox accountUid={accountUid} photoRule={photoRule} close={close} />) }

// P2 gaps-5: the privacy rows with their chosen values (tdesktop PrivacyString, settings_privacy_security.cpp:124-145).
function PrivacyRows({ accountUid }: { accountUid: string }) {
  const lastSeenRule = usePrivacyRuleText(accountUid, 'lastSeen'), forwardsRule = usePrivacyRuleText(accountUid, 'forwards'), groupAddsRule = usePrivacyRuleText(accountUid, 'groupAdds')
  // #171: only while the server judges the rule (app_config/group_add_privacy) — an older server would not keep it.
  const [groupAdds, setGroupAdds] = useState(false)
  useEffect(() => {
    let alive = true
    void window.morse.groupAddPrivacyOn(accountUid).then(on => { if (alive) setGroupAdds(on) }, () => {})
    return () => { alive = false }
  }, [accountUid])
  // #170 B: no row while the server does not keep the picture rule; the rule is the «photo» key (review 12-03 15:3x ★1).
  const [photoOn, setPhotoOn] = useState(false), photoRuleText = usePrivacyRuleText(accountUid, 'photo')
  useEffect(() => {
    let alive = true
    void window.morse.profilePhotoPrivacyOn(accountUid).then(on => { if (alive) setPhotoOn(on) }, () => {})
    return () => { alive = false }
  }, [accountUid])
  const photoRule = photoOn ? photoRuleText ?? tr('내 프로필 사진을 볼 수 있는 사람') : null
  // #1004: always here — with the messages rule off (message_privacy) anyone may write, and the two switches of new chats are inside.
  const messageRule = useMessagePrivacyText(accountUid), isPrivate = privateMode.use(accountUid)
  useRead(accountUid, isPrivate === null, () => { void privateMode.load(accountUid) })
  return <>
    <Entry icon={<User size={20} />} label="Morse ID" detail={isPrivate ? tr('비공개 모드') : tr('서로 친구만')} onClick={() => showMorseIdBox(accountUid, photoOn)} />
    <Entry icon={<Clock3 size={20} />} label={tr('마지막 접속 시간')} detail={lastSeenRule ?? tr('내 마지막 접속 시간을 볼 수 있는 사람')} onClick={() => showPrivacyRuleBox(accountUid, 'lastSeen')} />
    {/* #170 B: tdesktop's «Profile Photo» row (settings_privacy_security.cpp:858-861). */}
    {photoRule && <Entry icon={<ImageIcon size={20} />} label={tr('프로필 사진')} detail={photoRule} onClick={() => showPrivacyRuleBox(accountUid, 'photo')} />}
    {/* B263 §4: tdesktop lists «Forwarded messages» among the privacy keys (lng_settings_forwards_privacy). */}
    <Entry icon={<Forward size={20} />} label={tr('전달된 메시지', [], 'privacy')} detail={forwardsRule ?? tr('내 메시지를 전달할 때 내 계정을 연결할 수 있는 사람')} onClick={() => showPrivacyRuleBox(accountUid, 'forwards')} />
    {/* #173: tdesktop's «Messages» row (settings_privacy_security.cpp:912). */}
    <Entry icon={<MessageSquare size={20} />} label={tr('메시지')} detail={messageRule ?? tr('나와 새 대화를 시작할 수 있는 사람')} onClick={() => showMessagePrivacyBox(accountUid)} />
    {/* #171: tdesktop's «Groups & Channels» row (settings_privacy_security.cpp:970-978, lng_settings_groups_invite). */}
    {groupAdds && <Entry icon={<UsersRound size={20} />} label={tr('그룹 초대')} detail={groupAddsRule ?? tr('나를 그룹에 추가할 수 있는 사람')} onClick={() => showPrivacyRuleBox(accountUid, 'groupAdds')} />}
  </>
}
// D12: the account's quick reaction — shown, and chosen from the reaction choices, shared by the account's devices. P2 gaps-19 ★3
// (reactions_settings_box.cpp:698-707, the reaction selector itself): the eight and the recent ones first, then every emoji, as the
// message's «반응 더 보기» lists them — the server takes any emoji as a reaction.
function QuickReactionEntry({ accountUid }: { accountUid: string }) {
  const quick = useQuickReaction(accountUid)
  return <Entry icon={<Heart size={20} />} label={tr('빠른 반응')} detail={quick} onClick={() => controller.showLayer(close => <QuickReactionBox accountUid={accountUid} close={close} />)} />
}
function QuickReactionBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const [busy, setBusy] = useState(false)
  useQuickReaction(accountUid)
  const chosen = chosenQuickReaction(accountUid)
  // Read once, so nothing moves under the pointer while it is open (as ReactionPanel).
  const [sections] = useState(() => expandedReactions([...reactionFallback, ...readRecentReactions(accountUid)], emojiList as string[]))
  const button = (emoji: string, key: string) => <button key={key} type="button" aria-label={emoji} aria-pressed={emoji === chosen} disabled={busy} onClick={() => { void pick(emoji) }}>{emoji}</button>
  async function pick(emoji: string | null): Promise<void> {
    if (busy) return
    setBusy(true)
    try { await trackWrite(chooseQuickReaction(accountUid, emoji)); close() }
    catch (reason) { controller.toast(errorText(reason, tr('빠른 반응을 저장하지 못했습니다.')), 'error'); setBusy(false) }
  }
  return <Box title={tr('빠른 반응')} width={360} onClose={close}>
    <p className="box-note">{tr('메시지를 두 번 누르거나 반응을 고를 때 맨 앞에 와요. 하나를 고르면 이 계정의 모든 기기에서 같아요.')}</p>
    {/* #925 (contract §7-3): the first value — the reaction left last on this device; an emoji below is always that one. */}
    <label className="settings-radio">
      <input type="radio" name="quick-reaction" checked={chosen === null} disabled={busy} onChange={() => { void pick(null) }} /><span>{tr('최근에 쓴 반응')}</span></label>
    <div className="reaction-panel entity-emoji" role="group" aria-label={tr('빠른 반응')}>
      <div className="entity-emoji-label">{tr('최근 반응')}</div>
      {sections.recent.map(emoji => button(emoji, `recent-${emoji}`))}
      <div className="entity-emoji-label">{tr('이모지')}</div>
      {sections.all.map(emoji => button(emoji, emoji))}
    </div>
  </Box>
}
// #161 stage 2: each type's bytes with its own «정리», the lines with nothing hidden, «모두 정리» last (the old single
// clear, asked first) — tdesktop's local storage box (settings_local_storage.cpp:1911-1918). A type is cleared at once:
// it is only what can be fetched again.
const cacheTypeNames = (): Record<MediaCacheType | 'profile', string> => ({ photo: tr('사진'), video: tr('영상'), voice: tr('음성 메시지'), file: tr('파일'),
  sticker: tr('스티커'), channel: tr('채널'), story: tr('스토리'), profile: tr('프로필 사진'), other: tr('기타') })
const changedFilesKept = (count: number): string => tr('캐시가 정리됐어요. 고친 파일 {0}개는 다운로드 폴더의 Morse 로 옮겼어요.', [count])
// #817: a type's «정리» and «모두 정리» both clear every account signed in here (main clear-cache · clear-cache-type).
const cacheOfAll = (): string => tr('로그인된 모든 계정의 캐시가 지워져요.')
function showCacheTypesBox(clearAll: () => void, changed: () => void): void {
  controller.showLayer(close => <CacheTypesBox close={close} clearAll={() => { close(); clearAll() }} changed={changed} />)
}
function CacheTypesBox({ close, clearAll, changed }: { close(): void; clearAll(): void; changed(): void }) {
  const [usage, setUsage] = useState<Partial<Record<MediaCacheType | 'profile', number>> | null>(null), [busy, setBusy] = useState<string | null>(null)
  const read = (): void => { void window.morse.cacheUsageTypes().then(setUsage).catch(() => setUsage({})) }
  useEffect(read, [])
  async function clearType(type: MediaCacheType | 'profile'): Promise<void> {
    if (busy) return
    setBusy(type)
    try { const kept = await window.morse.clearCacheType(type); if (kept > 0) controller.toast(changedFilesKept(kept)); changed(); read() }
    catch (reason) { controller.toast(errorText(reason, tr('캐시를 정리하지 못했습니다.')), 'error') }
    finally { setBusy(null) }
  }
  const names = cacheTypeNames()
  const rows = usage ? ([...mediaCacheTypes.filter(type => type !== 'other'), 'profile', 'other'] as const).filter(type => (usage[type] ?? 0) > 0) : []
  return <Box title={tr('캐시 정리')} width={400} onClose={close} buttons={<>
    <button className="button flat" onClick={close}>{tr('닫기')}</button>
    <button className="button flat danger" disabled={Boolean(busy)} onClick={clearAll}>{tr('모두 정리')}</button>
  </>}>
    {usage === null ? <div className="empty-state"><Spinner size={22} /></div> : !rows.length ? <p className="box-note">{tr('정리할 캐시가 없어요.')}</p>
      : rows.map(type => <div key={type} className="settings-row cache-type-row">
        <span className="settings-row-text"><span>{names[type]}</span><small>{bytes(usage[type] ?? 0)}</small></span>
        <button type="button" className="button secondary" disabled={Boolean(busy)} onClick={() => { void clearType(type) }}>{busy === type ? <Spinner size={14} /> : tr('정리')}</button>
      </div>)}
    {rows.length > 0 && <p className="box-note">{cacheOfAll()}</p>}
  </Box>
}
// D16 (tdesktop settings_advanced.cpp BuildDataStorageSection: «Download path», «Ask download path for every file»): where a
// save goes without asking — chosen only through main's folder picker — and whether a save asks. Not chosen, it follows
// the app's default (shared/download-path.ts askDownloadDefault).
function DownloadPathRows({ preferences }: { preferences: Preferences }) {
  const [folder, setFolder] = useState<{ path: string; custom: boolean } | null>(null)
  useEffect(() => { void window.morse.downloadFolder().then(setFolder).catch(() => setFolder(null)) }, [])
  const choose = (): void => { void window.morse.chooseDownloadFolder().then(setFolder).catch(reason => controller.toast(errorText(reason, tr('저장 위치를 바꾸지 못했습니다.')), 'error')) }
  const reset = (): void => { void window.morse.resetDownloadFolder().then(setFolder).catch(() => {}) }
  return <>
    <Entry icon={<FolderOpen size={20} />} label={tr('저장 위치')} detail={folder ? (folder.custom ? folder.path : tr('다운로드 폴더')) : ''} onClick={choose} />
    {folder?.custom && <button type="button" className="button flat settings-inline-action" onClick={reset}>{tr('다운로드 폴더로 되돌리기')}</button>}
    <Toggle label={tr('파일마다 저장 위치 묻기')} checked={downloadAsk(preferences.askDownloadPath)} onChange={value => update({ askDownloadPath: value })} />
  </>
}
// B179, tdesktop about_box.cpp:127-129 / lng_about_text2: one line — the licence and where the source is, each a link.
// Where the code came from is kept where the licence asks for it, in LEGAL and the notices (THIRD_PARTY_NOTICES.txt).
function LicenseLine() {
  const open = (url: string) => () => { void window.morse.openMessageLink(url).catch(() => controller.toast(tr('페이지를 열지 못했습니다.'), 'error')) }
  return <p className="settings-note">{linkedParts(tr('이 프로그램은 {0} 3판 이상으로 배포됩니다. 소스 코드는 {1}에 있습니다.'), [
    <button key="gpl" type="button" className="intro-legal-link" onClick={open(gplURL)}>GNU GPL</button>,
    <button key="source" type="button" className="intro-legal-link" onClick={open(releaseSourceURL)}>GitHub</button>])}</p>
}
// The notices of the open-source parts, shown only when asked for: the files sit inside the app's archive where no one
// can open them, and tdesktop does not spread them on its about box either.
function showNoticesBox(): void {
  controller.showLayer(close => <NoticesBox close={close} />)
}
function NoticesBox({ close }: { close(): void }) {
  const [text, setText] = useState<string | null>(null)
  useEffect(() => { void window.morse.thirdPartyNotices().then(setText).catch(() => setText('')) }, [])
  return <Box title={tr('오픈소스 라이선스')} width={560} onClose={close}>
    {text === null ? <div className="empty-state"><Spinner size={22} /></div>
      : text ? <pre className="settings-notices selectable">{text}</pre> : <p className="box-note">{tr('라이선스 고지를 불러오지 못했습니다.')}</p>}
  </Box>
}

// The main menu's «내 프로필» opens straight at the profile (tdesktop MainMenu My Profile).
export function showSettingsBox(accountUid: string, page: Page = 'main'): void {
  controller.showLayer(close => <SettingsBox accountUid={accountUid} initialPage={page} close={close} />)
}
