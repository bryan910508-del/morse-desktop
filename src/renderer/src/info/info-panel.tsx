// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { usePagePlace } from '../app/page-place'
import { setBlocked, useBlockedUids } from '../app/blocked-users'
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react'
import { ArrowLeft, AtSign, Flag, History, Images, LayoutGrid, ShieldCheck, Camera, FileText, ImageOff, Link2, LogOut, MessageCircle, Pencil, Radio, Search, Star, Trash2, UserMinus, UserPlus, Users, X, ShieldOff, QrCode } from 'lucide-react'
import { showGroupInviteLinksBox } from '../boxes/group-invite-box'
import { useGroupInviteLinks } from '../boxes/group-invite-switch'
import { showNewMemberHistoryBox, useNewMemberHistorySwitch } from '../boxes/group-history-box'
import { showDiscussionBansBox } from '../boxes/discussion-bans-box'
import { takeOutFailed, takeOutQuestion, takeOutUnknown, takeOutWord, takesOut } from '../../../shared/discussion-bans'
import { newMemberHistoryName } from '../../../shared/group-history'
import { cropPhoto } from '../boxes/photo-crop-box'
import type { DialogSummary } from '../../../shared/model'
import type { ContactProfileSnapshot } from '../../../shared/contacts'
import type { ParticipantSummary } from '../../../shared/participants'
import { contactDetailsEdit, contactNameLimit, contactNoteLimit } from '../../../shared/contact-details'
import { groupAnnouncementLimit } from '../../../shared/group-announcement'
import { desktop, dialogById, useDesktop } from '../app/store'
import { controller, useUi } from '../app/ui'
import type { SharedMediaFilter } from '../../../shared/search'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { deleteContact, onContactProfileReleased } from '../app/contacts'
import { groupLeaveText, runChatDelete, showGroupLeaveChoice } from '../dialogs/chat-delete-box'
import { changeGroupPhoto } from '../app/photos'
import { showAddMembersBox, useGroupMembersMax } from '../boxes/group-boxes'
import { showTextEditBox } from '../boxes/text-edit-box'
import { Avatar, PeerAvatar } from '../ui/avatar'
import { showPhotoViewer } from '../ui/photo-viewer'
import { Spinner, TextField } from '../ui/controls'
import { SharedMedia } from './shared-media'
import { coverWhile, heldPicture, keptGroups, keptProfiles, panelKey } from './kept-panels'
import { ProfileActions, autoDeleteEntry, directDialog } from './profile-actions'
import { showForumBox } from './forum-box'
import { showMemberRightsBox } from './member-rights-box'
import { askBlock, blockedText } from '../boxes/block-box'
import { showReportBox } from '../boxes/report-box'
import { Box, confirmBox } from '../ui/layers'
import { showWordsBox, type BoxWords } from '../ui/words-box'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { DialogAvatar, UserAvatar } from '../ui/user-avatar'
import { OfficialMark, PeerRowName, officialLabel, officialOf } from '../ui/official-mark'
import { SecretLock } from '../ui/secret-lock'
import { useOfficialMarks, useRowsOnScreen } from '../app/official-marks'
import { useGroupOnline, useHiddenByMe, useMembersByPresence, usePresence } from '../app/presence'
import { showPrivacyRuleBox } from '../settings/security-boxes'
import { discussionOwner, groupStatusText } from '../../../shared/presence'
import { openPersonalChannel, PersonalChannelSection, usePersonalChannelCard } from './personal-channel'
import { tr } from '../../../shared/i18n'
import { clampChatTitle, maxChatTitle } from '../../../shared/chat-title'
import { SwipeBack, useSwipe } from '../history/use-swipe'
import { commonGroups, sameRooms } from '../../../shared/common-groups'
import { memberSearchShown, membersMatching } from './member-search'
import { AboutText, aboutMenu } from './about-text'
import { copyText } from '../app/clipboard'
import { profileShareURL, showProfileShareBox } from '../boxes/profile-share-box'
import { usePanelBack } from '../window/panel-back'

// P2 gaps-7 #4: the value may be linked text (a channel's description).
// onMenu: the row's right button (P2 gaps-12 #8 — the username row's copy · link · QR).
export function InfoRow({ icon, value, label, onClick, onMenu }: { icon: ReactNode; value: ReactNode; label: string; onClick?(): void; onMenu?(event: ReactMouseEvent<HTMLElement>): void }) {
  const content = <><span className="info-row-icon">{icon}</span><span className="info-row-text"><span className="selectable">{value}</span><small>{label}</small></span></>
  return onClick ? <button type="button" className="info-row" onClick={onClick} onContextMenu={onMenu}>{content}</button> : <div className="info-row" onContextMenu={onMenu}>{content}</div>
}

const noDialogs: DialogSummary[] = []
// #81 ⓒ: tdesktop's «N groups in common» (info_profile_values.cpp:633-638 CommonGroupsCountValue) opening the rooms
// (common_groups/info_common_groups_inner_widget.cpp: a row per room, its photo and name; a press opens it).
function CommonGroups({ groups }: { groups: DialogSummary[] }) {
  const [open, setOpen] = useState(false)
  return <div className="info-section">
    <ActionRow icon={<Users size={20} />} label={tr('공통 그룹 {0}개', [groups.length])} onClick={() => setOpen(value => !value)} />
    {open && <div className="common-groups">{groups.map(group => <button key={group.id} type="button" className="common-group-row" onClick={() => controller.openChat(group.id)}>
      <PeerAvatar id={group.id} name={group.title} image={group.avatar ?? null} surface="dialogs" size={36} />
      <span className="shared-media-text"><strong className="ellipsis">{group.title}</strong><small>{tr('멤버 {0}명', [group.participantUids.length])}</small></span>
    </button>)}</div>}
  </div>
}

export function ActionRow({ icon, label, detail, onClick, danger, disabled }: { icon: ReactNode; label: string; detail?: string; onClick(): void; danger?: boolean; disabled?: boolean }) {
  return <button type="button" className={`list-button${danger ? ' danger' : ''}`} disabled={disabled} onClick={onClick}>
    <span className="list-button-icon">{icon}</span><span className="list-button-text">{label}{detail && <small>{detail}</small>}</span>
  </button>
}

// EditContactBox: the nickname and note of this account, kept on the server for all its devices (A11). The box closes
// once this device has them; the server copy follows, and a save the server refuses gives way to its name (B63).
function ContactDetailsBox({ accountUid, requestId, profile, words, close }: { accountUid: string; requestId: string; profile: ContactProfileSnapshot; words: BoxWords; close(): void }) {
  const [nickname, setNickname] = useState(profile.local.nickname), [note, setNote] = useState(profile.local.note)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const operation = useRef<{ key: string; id: string } | null>(null), [first] = useState(profile.local)
  words.state = busy ? 'busy' : nickname === first.nickname && note === first.note ? 'same' : 'changed'
  async function save(): Promise<void> {
    if (busy) return
    const key = JSON.stringify([nickname.trim(), note.trim()])
    if (operation.current?.key !== key) operation.current = { key, id: crypto.randomUUID() }
    let edit
    try { edit = contactDetailsEdit({ operationId: operation.current.id, expectedVersion: profile.local.version, nickname, note }) }
    catch (reason) { setError(errorText(reason, tr('입력한 내용을 확인해 주세요.'))); return }
    setBusy(true); setError('')
    try { await trackWrite(window.morse.saveContactDetails(accountUid, requestId, edit)); close() }
    catch { setError(tr('저장 결과를 확인하지 못했습니다. 연락처 정보를 다시 열어 확인해 주세요.')); setBusy(false) }
  }
  return <Box title={tr('연락처 편집')} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy} onClick={() => { void save() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    <TextField label={tr('이름')} value={nickname} onChange={setNickname} maxLength={contactNameLimit} placeholder={profile.originalName} autoFocus disabled={busy} onSubmit={() => { void save() }} />
    <TextField label={tr('메모')} value={note} onChange={setNote} maxLength={contactNoteLimit} multiline rows={5} counter disabled={busy} />
    <p className="box-note">{tr('이름과 메모는 내 계정의 모든 기기에 같게 저장되고 상대에게 보이지 않습니다. 이름을 비우면 상대가 설정한 이름을 표시합니다.')}</p>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

// B266: a person — a contact or anyone met (tdesktop Info::Profile for a user). What only a contact has follows
// `inContacts` (tdesktop IsContactValue); a person who is not one is offered «연락처에 추가» (makeAddAsContact).
// `room`: the chat this is the panel of (null before its first message); without it the person's chat is looked for.
// `channelBlock`: opened from a channel's inquiry room, whose block is the channel's (#626 §4-1) — it stands in this account's own block's place.
export interface ChannelBlock { barred: boolean; toggle(): void }
export function ContactProfile({ accountUid, uid, fromChat, room, hint = '', linkId, channelBlock = null }: { accountUid: string; uid: string; fromChat: boolean; room?: DialogSummary | null; hint?: string; linkId?: string; channelBlock?: ChannelBlock | null }) {
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const snapshot = useDesktop(state => state?.contacts?.profile ?? null)
  const inContacts = useDesktop(state => Boolean(state?.contacts?.items.some(item => item.uid === uid)))
  const shared = useDesktop(state => commonGroups(state?.dialogs ?? noDialogs, accountUid, uid), sameRooms)
  const listed = useDesktop(state => fromChat ? null : directDialog(state?.dialogs ?? noDialogs, accountUid, uid)), dialog = fromChat ? room ?? null : listed
  const presence = usePresence(uid, true)
  // #78 (contracts/last-seen-reciprocity.md §4): tdesktop TopBar::setupShowLastSeen (info_profile_top_bar.cpp:3214-3238) —
  // the person's status is rough because this account hides its own last seen; the button opens the last seen rule. The
  // server never gives «online» then (§3-1), as tdesktop shows it only while the person is not online. No Premium here.
  const lastSeenByMe = useHiddenByMe(uid)
  // B178 §2-2: a person who is not a contact (a group member opened from the list) has their mark read for the profile.
  const contactOfficial = useDesktop(state => state?.contacts?.items.find(item => item.uid === uid)?.official ?? null)
  const official = officialOf(contactOfficial, useOfficialMarks(accountUid, 'profile', inContacts ? [] : [uid]), uid)
  const personalUrl = useDesktop(state => state?.contacts?.items.find(item => item.uid === uid)?.personalPhotoURL ?? null)
  // The list row's picture of this person (the same address) while the profile's own read finishes.
  const listUrl = useDesktop(state => { const avatar = state?.contacts?.items.find(item => item.uid === uid)?.avatar; return avatar?.status === 'ready' ? avatar.url : null })
  const [photoBusy, setPhotoBusy] = useState(false), [adding, setAdding] = useState(false)
  // P2 gaps-83 B2 (window_peer_menu.cpp:963-968): the list main listens to, not one read.
  const blockedUids = useBlockedUids(accountUid)
  // #1195: what this column drew of the person last, until main has read them again.
  const keptKey = panelKey(accountUid, uid), [kept] = useState(() => keptProfiles.get(keptKey))
  const last = useRef<ContactProfileSnapshot | null>(kept?.profile ?? null), lastPhoto = useRef(kept?.photo ?? null)
  const own = snapshot?.requestId === requestId ? snapshot : null
  if (own?.status === 'ready') last.current = own
  useEffect(() => {
    void window.morse.openContactProfile(accountUid, uid, requestId, hint || undefined).catch(reason => controller.toast(errorText(reason, tr('프로필을 열지 못했습니다.')), 'error'))
    return () => { void window.morse.closeContactProfile(accountUid, requestId).catch(() => {}) }
  }, [accountUid, uid, requestId, hint])
  // Another action borrowed main's single profile selection; select this peer again.
  useEffect(() => onContactProfileReleased(() => { if (desktop.value?.contacts?.profile?.requestId !== requestId) setRequestId(crypto.randomUUID()) }), [requestId])
  const profile = own && own.status !== 'loading' ? own : last.current?.uid === uid ? last.current : null
  // The picture on its way again stays the one drawn (its address is the picture's own).
  if (own?.status === 'ready' && own.photo.status !== 'loading') lastPhoto.current = own.photo.status === 'ready' ? own.photo.url : null
  const ownPhoto = profile?.status !== 'ready' ? null : coverWhile(profile.photo.status === 'ready' ? profile.photo.url : null, profile.photoShown && (!own || own.status === 'loading' || own.photo.status === 'loading'), lastPhoto.current)
  useEffect(() => {
    if (own?.status === 'ready') keptProfiles.keep(keptKey, { profile: own, photo: lastPhoto.current, pictures: heldPicture(lastPhoto.current, keptProfiles.get(keptKey)?.pictures) })
    else if (own && own.status !== 'loading') keptProfiles.drop(keptKey)
  }, [own, keptKey])
  // The channel this person linked, shown where their bio is: to a mutual contact, never for a withdrawn account.
  const linkedChannel = profile?.status === 'ready' && profile.visibility === 'visible' && profile.personalChannelId ? profile.personalChannelId : null
  const channelCard = usePersonalChannelCard(accountUid, uid, linkedChannel)
  // Not read yet, or a person who is gone (a withdrawn account): what is the chat's own stays in reach, nothing that is about the person.
  const chatOnly = dialog && <ProfileActions accountUid={accountUid} dialog={dialog} more={[autoDeleteEntry(accountUid, dialog)]} />
  // #361: one who left keeps the screen's shape, as on the phones (Android ContactProfileView.kt:365-431): the grey picture and «탈퇴한 계정».
  if (profile?.gone || (!profile && dialog?.peerDeleted)) return <>
    <div className="info-cover"><Avatar name={tr('탈퇴한 계정')} size={88} kind="deleted" /><h2>{tr('탈퇴한 계정')}</h2></div>
    {chatOnly}
  </>
  if (!profile) return <><div className="empty-state"><Spinner size={22} /></div>{chatOnly}</>
  if (profile.status !== 'ready') return <><div className="empty-state">{profile.message || tr('프로필을 확인할 수 없습니다.')}</div>{chatOnly}</>
  const live = own?.status === 'ready' ? own : null
  const editContact = (): void => { if (live) showWordsBox((close, words) => <ContactDetailsBox accountUid={accountUid} requestId={requestId} profile={live} words={words} close={close} />) }
  // backlog #190: a person this account blocked opens too, as tdesktop's profile and blocked list do (showPeerHistory) — the
  // field is then «차단 해제» (history_widget.cpp:4299-4300), so nothing is sent while blocked.
  async function startChat(): Promise<void> {
    if (fromChat) { controller.setRight(null); controller.focusComposer(); return }
    try { controller.openChat(await window.morse.startContactChat(accountUid, requestId)); controller.closePerson(false) }
    catch (reason) { controller.toast(errorText(reason, tr('대화를 열지 못했습니다.')), 'error') }
  }
  async function addContact(target: ContactProfileSnapshot): Promise<void> {
    if (adding) return
    setAdding(true)
    try {
      const result = await trackWrite(window.morse.addProfileContact(accountUid, requestId))
      controller.toast(result.outcome === 'added' ? tr('{0}님을 연락처에 추가했습니다.', [target.displayName]) : result.outcome === 'exists' ? tr('이미 연락처에 있습니다.') : result.message, result.outcome === 'rejected' ? 'error' : 'default')
    } catch (reason) { controller.toast(errorText(reason, tr('연락처에 추가하지 못했습니다.')), 'error') }
    finally { setAdding(false) }
  }
  // #1011 §2: opened by a profile link, the ID is in the address and is shown whatever the server says of the person (one who blocked this account
  // looks no different, #906); the picture, the bio and the last seen keep their own rules. An official account has no @id line.
  const ownId = profile.visibility === 'visible' ? profile.userId : '', linkOnly = !ownId && !official && linkId ? linkId : '', shownId = ownId || linkOnly
  async function copyId(): Promise<void> {
    // #1011: the ID of the address that opened this person is known here already; main gives out only a mutual contact's.
    if (linkOnly) { controller.toast(copyText(`@${linkOnly}`) ? tr('Morse ID를 복사했습니다.') : tr('Morse ID를 복사하지 못했습니다.')); return }
    try { await window.morse.copyContactId(accountUid, requestId); controller.toast(tr('Morse ID를 복사했습니다.')) }
    catch (reason) { controller.toast(errorText(reason, tr('Morse ID를 복사하지 못했습니다.')), 'error') }
  }
  // P2 gaps-86 C4 (lng_sure_delete_contact; iOS contact.deleteFormat): one question, the contacts list's, wherever it starts.
  async function remove(target: ContactProfileSnapshot): Promise<void> {
    if (!await confirmBox({ title: tr('연락처 삭제'), text: tr('{0}님을 연락처에서 삭제할까요? 대화 기록은 유지됩니다.', [target.displayName]), confirm: tr('삭제'), danger: true })) return
    await deleteContact(accountUid, requestId, target.contactVersion, target.displayName)
  }
  // Contacts::PersonalPhoto: a photo shown only on this device for this contact.
  async function setPersonalPhoto(target: ContactProfileSnapshot): Promise<void> {
    if (photoBusy || target.personalPhoto.status !== 'ready') return
    setPhotoBusy(true)
    const binding = { requestId, contactVersion: target.contactVersion, expectedVersion: target.personalPhoto.version }
    let picked: { id: string; bytes: Uint8Array } | null = null, bytes: Uint8Array | null = null
    try {
      picked = await window.morse.pickContactPhoto(accountUid, binding)
      if (!picked) return
      bytes = await cropPhoto(picked.bytes, 'square', tr('개인 사진'))
      if (!bytes) return
      await trackWrite(window.morse.saveContactPhoto(accountUid, { ...binding, operationId: crypto.randomUUID(), photoId: picked.id }, bytes))
      controller.toast(tr('이 기기에서만 보이는 사진으로 바꿨습니다.'))
    } catch (reason) { controller.toast(errorText(reason, tr('개인 사진을 저장하지 못했습니다.')), 'error') }
    finally {
      bytes?.fill(0); picked?.bytes.fill(0)
      if (picked) void window.morse.releaseBackgroundPhoto(picked.id).catch(() => {})
      setPhotoBusy(false)
    }
  }
  async function clearPersonalPhoto(target: ContactProfileSnapshot): Promise<void> {
    if (photoBusy || target.personalPhoto.status !== 'ready') return
    if (!await confirmBox({ title: tr('개인 사진 삭제'), text: tr('이 기기에서 설정한 사진을 지우고 상대가 올린 사진을 표시할까요?'), confirm: tr('삭제'), danger: true })) return
    setPhotoBusy(true)
    try {
      await trackWrite(window.morse.saveContactPhoto(accountUid, { requestId, contactVersion: target.contactVersion, expectedVersion: target.personalPhoto.version, operationId: crypto.randomUUID(), photoId: null }))
      controller.toast(tr('개인 사진을 지웠습니다.'))
    } catch (reason) { controller.toast(errorText(reason, tr('개인 사진을 지우지 못했습니다.')), 'error') }
    finally { setPhotoBusy(false) }
  }
  const blocked = blockedUids?.includes(uid) ?? false
  async function toggleBlock(target: ContactProfileSnapshot): Promise<void> {
    const choice = blocked ? null : await askBlock(accountUid, target.displayName)
    if (!blocked && !choice) return
    try { const { limited } = await setBlocked(accountUid, { uid, userId: target.userId, displayName: target.displayName }, !blocked, choice === 'wider'); controller.toast(blocked ? tr('차단을 해제했습니다.') : blockedText(limited)) }
    catch (reason) { controller.toast(errorText(reason, tr('차단 상태를 바꾸지 못했습니다.')), 'error') }
  }
  const personal = live?.personalPhoto.status === 'ready' ? live.personalPhoto : null
  // «더보기», in the phones' order (iOS ProfileView.profileMoreMenuRows): each asks as its row did.
  const more: MenuEntry[] = [
    inContacts && { label: tr('연락처 편집'), icon: <Pencil size={18} />, disabled: !live || live.local.status !== 'ready', onSelect: () => {
      if (live) showWordsBox((close, words) => <ContactDetailsBox accountUid={accountUid} requestId={requestId} profile={live} words={words} close={close} />)
    } },
    inContacts && { label: personal?.photoId ? tr('개인 사진 바꾸기') : tr('개인 사진 설정'), icon: <Camera size={18} />, disabled: !live || !personal || photoBusy, onSelect: () => { if (live) void setPersonalPhoto(live) } },
    inContacts && Boolean(personal?.photoId) && { label: tr('개인 사진 삭제'), icon: <ImageOff size={18} />, disabled: photoBusy, onSelect: () => { if (live) void clearPersonalPhoto(live) } },
    autoDeleteEntry(accountUid, dialog),
    channelBlock ? { label: channelBlock.barred ? tr('차단 해제') : tr('차단'), icon: <ShieldOff size={18} />, danger: !channelBlock.barred, onSelect: channelBlock.toggle }
      : { label: blocked ? tr('차단 해제') : tr('사용자 차단'), icon: <ShieldOff size={18} />, danger: !blocked, disabled: blockedUids === null, onSelect: () => { void toggleBlock(profile) } },
    // iOS ProfileView «사용자 신고» (UserReportView).
    { label: tr('사용자 신고'), icon: <Flag size={18} />, danger: true, onSelect: () => showReportBox(accountUid, { type: 'user', targetId: uid }, shownId ? tr('@{0} 신고', [shownId]) : tr('사용자 신고', [], 'title'), blocked || channelBlock ? null : { uid, userId: profile.userId, displayName: profile.displayName }) },
    inContacts && { label: tr('연락처 삭제'), icon: <Trash2 size={18} />, danger: true, disabled: !live, onSelect: () => { if (live) void remove(live) } }
  ]
  // The picture this profile shows, and the one its cover opens.
  const coverUrl = personalUrl ?? ownPhoto ?? (profile.photoShown && profile.photo.status !== 'none' ? listUrl : null)
  return <>
    <div className="info-cover">
      <Avatar name={profile.displayName} url={coverUrl} size={88} onOpen={() => { if (coverUrl) showPhotoViewer(coverUrl, profile.displayName, { accountUid, peerUid: uid }) }} />
      <h2 className="selectable">{profile.displayName}{official && <OfficialMark kind={official} />}</h2>
      {presence && <span className={presence.online ? 'online' : undefined}>{presence.text}</span>}
      {lastSeenByMe && <button type="button" className="button flat info-last-seen" onClick={() => showPrivacyRuleBox(accountUid, 'lastSeen')}>{tr('내 마지막 접속 보이기')}</button>}
      {profile.originalName && profile.originalName !== profile.displayName && <span>{tr('원래 이름 {0}', [profile.originalName])}</span>}
    </div>
    <ProfileActions accountUid={accountUid} dialog={dialog} chat={{ disabled: !fromChat && !live, open: () => { void startChat() } }} more={more} />
    {/* DetailsFiller::buildSections puts the personal channel first, above the username and bio. */}
    {channelCard && <div className="info-section">
      <PersonalChannelSection accountUid={accountUid} card={channelCard} onOpen={() => { void openPersonalChannel(accountUid, channelCard.channelId) }} />
    </div>}
    <div className="info-section">
      {shownId && <InfoRow icon={<AtSign size={20} />} value={`@${shownId}`} label={tr('Morse ID · 눌러서 복사')} onClick={() => { void copyId() }} onMenu={event => { event.preventDefault(); popupMenu.open(pointFor(event, event.currentTarget), [
        // P2 gaps-12 #8 (info_profile_actions.cpp:1663-1673 · :1748-1761): the id, its link and its QR code, as one's own in Settings.
        { label: tr('Morse ID 복사'), icon: <AtSign size={18} />, onSelect: () => { void copyId() } },
        { label: tr('링크 복사'), icon: <Link2 size={18} />, onSelect: () => controller.toast(copyText(profileShareURL(shownId)) ? tr('복사 완료') : tr('복사하지 못했습니다.')) },
        { label: tr('QR 코드'), icon: <QrCode size={18} />, onSelect: () => showProfileShareBox(profile.displayName, shownId, coverUrl, false) }]) }} />}
      {/* B153 §4: to anyone but a mutual contact an ordinary account's @id line is there, masked (iOS UnknownProfileView,
          Android ContactProfileView «@••••••»); an official account has none. */}
      {profile.visibility === 'hidden' && !official && !linkOnly && <InfoRow icon={<AtSign size={20} />} value="@••••••" label={tr('Morse ID')} />}
      {profile.visibility === 'visible' && profile.bio && <InfoRow icon={<FileText size={20} />} value={<AboutText accountUid={accountUid} text={profile.bio} />} label={tr('소개')} onMenu={aboutMenu(profile.bio)} />}
      {profile.local.status === 'ready' && profile.local.note && <InfoRow icon={<Pencil size={20} />} value={profile.local.note} label={tr('메모')} onClick={inContacts && live?.local.status === 'ready' ? editContact : undefined} />}
      {/* B153: an official account offers nothing more to a contact — no note (Telegram has none). */}
      {profile.visibility === 'hidden' && !official && <p className="info-note">{linkOnly ? tr('서로 연락처에 추가하면 소개와 사진이 표시됩니다.') : tr('서로 연락처에 추가하면 Morse ID, 소개와 사진이 표시됩니다.')}</p>}
    </div>
    {/* #81 ⓒ: tdesktop puts the groups in common after the details (info_profile_inner_widget.cpp:317). Shown once the
        person's public profile was read (review 11-28 10:5x ②): a withdrawn account is 'unavailable' (contacts.ts
        accountDeleted) and never gets here, and a profile not read (visibility 'unknown') — which a withdrawn one could
        be — shows no groups either. */}
    {shared.length > 0 && profile.visibility !== 'unknown' && <CommonGroups groups={shared} />}
    {/* tdesktop makeAddAsContact (info_profile_actions.cpp:2340-2361): CanAddContactValue = not a contact. */}
    {!inContacts && <div className="info-section">
      <ActionRow icon={adding ? <Spinner size={20} /> : <UserPlus size={20} />} label={tr('연락처에 추가')} disabled={!live || adding} onClick={() => { if (live) void addContact(live) }} />
    </div>}
  </>
}

function GroupInfo({ accountUid, dialog }: { accountUid: string; dialog: DialogSummary }) {
  const [requestId] = useState(() => crypto.randomUUID())
  const snapshot = useDesktop(state => state?.participants ?? null)
  const live = snapshot?.requestId === requestId && snapshot.chatId === dialog.id ? snapshot : null
  // #1195: what this column drew of the group last, until main has read it again; nothing in it is pressed until then.
  const keptKey = panelKey(accountUid, dialog.id), [kept] = useState(() => keptGroups.get(keptKey))
  const last = useRef(kept?.group ?? null), ready = live?.status === 'ready'
  if (ready) last.current = live; else if (live && live.status !== 'loading') last.current = null
  const current = live && live.status !== 'loading' ? live : last.current ?? live, waiting = current !== live
  const [photoBusy, setPhotoBusy] = useState(false)
  // B581: the group cap (app_config/limits, 100 by default), read before any early return as hooks must be.
  const groupCap = useGroupMembersMax(accountUid)
  // #74 ②: «멤버 N명, M명 온라인» as the chat's header says it (tdesktop info_profile_status_label.cpp ChatStatusText).
  const online = useGroupOnline(accountUid, dialog.participantUids, discussionOwner(dialog), dialog.id)
  useEffect(() => {
    void window.morse.openParticipants(accountUid, dialog.id, requestId).catch(reason => controller.toast(errorText(reason, tr('멤버를 불러오지 못했습니다.')), 'error'))
    return () => { void window.morse.closeParticipants(accountUid, requestId).catch(() => {}) }
  }, [accountUid, dialog.id, requestId])
  const photo = ready ? live.groupPhoto : null, lastCover = useRef(kept?.cover ?? null)
  if (ready && (!photo?.hasPhoto || photo.status === 'ready' || photo.status === 'error')) lastCover.current = photo?.hasPhoto && photo.status === 'ready' ? photo.url : null
  useEffect(() => {
    if (live?.status === 'ready') keptGroups.keep(keptKey, { group: live, cover: lastCover.current, pictures: heldPicture(lastCover.current, keptGroups.get(keptKey)?.pictures) })
    else if (live && live.status !== 'loading') keptGroups.drop(keptKey)
  }, [live, keptKey])
  useEffect(() => {
    if (!ready || !photo?.hasPhoto || photo.status !== 'idle') return
    void window.morse.loadGroupPhoto(accountUid, { requestId, chatId: dialog.id, version: live.version }).catch(() => {})
  }, [ready, photo?.hasPhoto, photo?.status, live?.version])
  // B178 §2-5: the members' official marks, read only for the rows on screen (a group may hold thousands).
  // #445b: a discussion's owner is drawn as the channel, so the person's mark and last seen are neither asked (the row carries no uid) nor shown.
  const channelOwner = discussionOwner(dialog)
  const memberList = useRef<HTMLDivElement>(null)
  const memberRows = current?.status === 'ready' ? current.members : null
  const marks = useOfficialMarks(accountUid, 'members', useRowsOnScreen(memberList, memberRows))
  // #74 ①: online first, the viewer on top (contracts/group-presence-next.md §3; no owner pinned, review 11-29 14:3x).
  const sorted = useMembersByPresence(accountUid, memberRows, discussionOwner(dialog))
  // P2 gaps-7 ★2: from 20 members a search over this list, by name (member-search.ts).
  const [memberQuery, setMemberQuery] = useState('')
  // Decide-70 M4 (edit_participants_box.cpp:2278-2298): a member being removed leaves the list at once; a row stays hidden while
  // the server still lists it, and is forgotten once the list has dropped it.
  const [removing, setRemoving] = useState<ReadonlySet<string>>(() => new Set())
  useEffect(() => {
    setRemoving(previous => {
      if (!previous.size) return previous
      const kept = new Set([...previous].filter(uid => memberRows?.some(member => member.uid === uid)))
      return kept.size === previous.size ? previous : kept
    })
  }, [memberRows])
  // #100 ③: the creator's «멤버 권한» row in a plain private group, only while the server takes memberRights (group_member_rights).
  const [rightsOn, setRightsOn] = useState(false)
  const rightsRoom = current?.status === 'ready' && current.memberRights !== null && !dialog.publicGroup &&
    current.members.some(member => member.self && member.owner && !member.withdrawn)
  useEffect(() => {
    if (!rightsRoom) { setRightsOn(false); return }
    let alive = true
    void window.morse.groupMemberRightsOn(accountUid).then(on => { if (alive) setRightsOn(on) }).catch(() => {})
    return () => { alive = false }
  }, [accountUid, rightsRoom])
  const ownGroup = current?.status === 'ready' && !current.discussion && current.members.some(member => member.self && member.owner)
  const linksOn = useGroupInviteLinks(accountUid, ownGroup), [historyOn, historyGone] = useNewMemberHistorySwitch(accountUid, ownGroup)
  const chatOnly = <ProfileActions accountUid={accountUid} dialog={dialog} more={[autoDeleteEntry(accountUid, dialog)]} />
  if (!current || current.status === 'loading') return <><div className="empty-state"><Spinner size={22} /></div>{chatOnly}</>
  if (current.status !== 'ready') return <><div className="empty-state">{current.message || tr('그룹 정보를 확인할 수 없습니다.')}</div>{chatOnly}</>
  const members = current.members, version = current.version
  const roomPhoto = dialog.avatar?.status === 'ready' ? dialog.avatar.url : null
  const cover = coverWhile(photo?.status === 'ready' ? photo.url : null, true, lastCover.current) ?? (current.discussion ? roomPhoto : null)
  const self = members.find(member => member.self && !member.withdrawn)
  const owner = Boolean(self?.owner), plain = !current.discussion
  // B581: the «멤버 추가» row shows while the group is under its cap.
  const capacity = Math.max(0, groupCap - dialog.participantUids.length)
  const editName = (): void => showTextEditBox({ title: tr('그룹 이름'), label: tr('이름'), initial: current.groupName ?? dialog.title, maxLength: maxChatTitle, clamp: clampChatTitle,
    save: name => window.morse.saveGroupName(accountUid, { id: crypto.randomUUID(), requestId, chatId: dialog.id, version, name }) })
  const editAnnouncement = (): void => showTextEditBox({ title: tr('그룹 소개'), label: tr('소개'), initial: current.groupAnnouncement ?? '', maxLength: groupAnnouncementLimit, multiline: true,
    save: text => window.morse.saveGroupAnnouncement(accountUid, { id: crypto.randomUUID(), requestId, chatId: dialog.id, version, text }) })
  const changePhoto = async (): Promise<void> => {
    setPhotoBusy(true)
    try { await changeGroupPhoto(accountUid, { chatId: dialog.id, version: dialog.version, title: dialog.title }) }
    catch (reason) { controller.toast(errorText(reason, tr('그룹 사진을 바꾸지 못했습니다.')), 'error') }
    finally { setPhotoBusy(false) }
  }
  const clearPhoto = async (): Promise<void> => {
    if (!await confirmBox({ title: tr('그룹 사진 삭제'), text: tr('모든 멤버에게서 그룹 사진을 삭제합니다.'), confirm: tr('삭제'), danger: true })) return
    try {
      const result = await trackWrite(window.morse.clearGroupPhoto(accountUid, { id: crypto.randomUUID(), requestId, chatId: dialog.id, version }))
      if (result.outcome !== 'saved') controller.toast(result.message, result.outcome === 'rejected' ? 'error' : 'default')
    } catch (reason) { controller.toast(errorText(reason, tr('그룹 사진을 삭제하지 못했습니다.')), 'error') }
  }
  // P2 gaps-18 ★4 (edit_peer_info_box.cpp:1834-1841): the creator is asked the list's choice — leave, or delete it for everyone.
  const leave = async (): Promise<void> => {
    if (dialog.createdBy === accountUid) { showGroupLeaveChoice(dialog.title, forEveryone => { void (forEveryone ? runChatDelete(accountUid, dialog, true) : leaveGroup()) }); return }
    await leaveGroup()
  }
  const leaveGroup = async (): Promise<void> => {
    const participantCount = dialog.participantUids.length
    const text = groupLeaveText(participantCount, owner)
    if (!await confirmBox({ title: tr('{0}에서 나가기', [dialog.title]), text, confirm: tr('나가기'), danger: true })) return
    try {
      const result = await trackWrite(window.morse.leaveGroup(accountUid, { id: crypto.randomUUID(), chatId: dialog.id, version: dialog.version, title: dialog.title, owner, participantCount }))
      if (result === 'done') controller.closeChat(true)
      else controller.toast(tr('나가기 결과를 아직 확인하지 못했습니다. 잠시 후 대화 목록을 확인해 주세요.'))
    } catch (reason) { controller.toast(errorText(reason, tr('그룹에서 나가지 못했습니다.')), 'error') }
  }
  const removeMember = async (member: ParticipantSummary): Promise<void> => {
    if (!await confirmBox({ ...takeOutQuestion(member.displayName, current.discussion), confirm: takeOutWord(current.discussion), danger: true })) return
    // Decide-70 M4: the row goes before the answer and nothing is said when it is done; a refusal, or an answer not known,
    // brings it back.
    const back = (): void => setRemoving(previous => { const next = new Set(previous); next.delete(member.uid); return next })
    setRemoving(previous => new Set(previous).add(member.uid))
    try {
      const result = await trackWrite(current.discussion && dialog.channelId ? window.morse.takeOutOfDiscussion(accountUid, { channelId: dialog.channelId, uid: member.uid }) : window.morse.removeGroupMember(accountUid,
        { id: crypto.randomUUID(), chatId: dialog.id, version: dialog.version, title: dialog.title, removeUid: member.uid, displayName: member.displayName }))
      if (result !== 'done') { back(); controller.toast(takeOutUnknown(current.discussion)) }
    } catch (reason) { back(); controller.toast(errorText(reason, takeOutFailed(current.discussion)), 'error') }
  }
  const shown = sorted.filter(member => !removing.has(member.uid))
  const removable = (member: ParticipantSummary): boolean => takesOut({ discussion: current.discussion, owner, managesPeople: dialog.managesPeople, createdBy: dialog.createdBy }, member)
  // P2 gaps-7 ★1 (tdesktop ParticipantsBoxController::rowClicked, Role::Profile → showPeerInfo, edit_participants_box.cpp
  // :1911-1945; rowContextMenu :1993-2058): a row with a profile opens it, the right button the menu below; a row with none
  // (withdrawn, a discussion room's copy, me) keeps the menu on a press.
  const profileOf = (member: ParticipantSummary): boolean => !member.withdrawn && !current.discussion && member.uid !== accountUid && !member.self
  const openMember = (member: ParticipantSummary, point: { x: number; y: number }): void => {
    if (member.self) return
    // #445b: a discussion room's owner is the channel there — it opens the channel, and is not written to as a person.
    if (current.discussion && member.uid === dialog.createdBy && dialog.channelId) { controller.openChannelInfo(dialog.channelId); return }
    popupMenu.open(point, [
      // B266 — tdesktop ParticipantsBoxController::rowClicked, Role::Profile → showPeerInfo (edit_participants_box.cpp:1943):
      // any member, contact or not; not in a channel's discussion room (its people are the room's copies only).
      !member.withdrawn && !current.discussion && member.uid !== accountUid ? { label: tr('프로필 보기'), icon: <Users size={18} />, onSelect: () => controller.openPersonInfo(member.uid, member.displayName) } : null,
      // B49: a member, contact or not, can be written to — the pair's 1:1, listed or not, else a new one (Telegram's
      // profile «Message» opens any peer).
      !member.withdrawn ? { label: tr('메시지 보내기'), icon: <MessageCircle size={18} />, onSelect: () => {
        void window.morse.startMemberChat(accountUid, dialog.id, member.uid).then(chatId => controller.openChat(chatId))
          .catch(reason => controller.toast(errorText(reason, tr('대화를 열지 못했습니다.')), 'error'))
      } } : null,
      !member.withdrawn && member.canAddContact ? { label: tr('연락처에 추가'), icon: <UserPlus size={18} />, onSelect: () => {
        void trackWrite(window.morse.addParticipantContact(accountUid, { id: crypto.randomUUID(), requestId, chatId: dialog.id, uid: member.uid, version }))
          .then(result => controller.toast(result.outcome === 'added' ? tr('{0}님을 연락처에 추가했습니다.', [member.displayName]) : result.outcome === 'exists' ? tr('이미 연락처에 있습니다.') : result.message, result.outcome === 'rejected' ? 'error' : 'default'))
          .catch(reason => controller.toast(errorText(reason, tr('연락처에 추가하지 못했습니다.')), 'error'))
      } } : null,
      removable(member) ? 'separator' : null,
      removable(member) ? { label: current.discussion ? takeOutWord(true) : tr('그룹에서 내보내기'), icon: current.discussion ? <ShieldOff size={18} /> : <UserMinus size={18} />, danger: true, onSelect: () => { void removeMember(member) } } : null
    ])
  }
  // «더보기», in the order of iOS GroupProfileView.regularGroupMoreMenuRows after the room's own words and picture. A discussion room has only what its chat has.
  const more: MenuEntry[] = [
    current.groupName !== null && current.canChangeGroupName && { label: tr('그룹 이름 변경'), icon: <Pencil size={18} />, onSelect: editName },
    current.canEditGroupAnnouncement && { label: tr('그룹 소개 편집'), icon: <FileText size={18} />, onSelect: editAnnouncement },
    owner && plain && { label: tr('그룹 사진 변경'), icon: <Camera size={18} />, disabled: photoBusy, onSelect: () => { void changePhoto() } },
    photo?.canClear && { label: tr('그룹 사진 삭제'), icon: <ImageOff size={18} />, danger: true, onSelect: () => { void clearPhoto() } },
    // iOS GroupProfileView «카테고리»: everyone sees the topics; only the creator changes them.
    plain && (owner || dialog.forum) && { label: tr('카테고리'), icon: <LayoutGrid size={18} />, onSelect: () => showForumBox(accountUid, dialog.id, owner) },
    rightsOn && rightsRoom && current.memberRights && { label: tr('멤버 권한'), icon: <ShieldCheck size={18} />,
      onSelect: () => showMemberRightsBox(accountUid, { requestId, chatId: dialog.id, version }, current.memberRights!) },
    // #761: the people taken out of a channel's discussion room, for whoever may take people out of it.
    Boolean(dialog.managesPeople && dialog.channelId) && { label: tr('차단한 사람'), icon: <ShieldOff size={18} />, onSelect: () => showDiscussionBansBox(accountUid, dialog.channelId!) },
    autoDeleteEntry(accountUid, dialog),
    // iOS GroupProfileView report (ChannelReportView .group).
    // P2 gaps-28 ★ (tdesktop window_peer_menu.cpp:1100-1106): the group's owner does not report their own group.
    plain && self && !owner && { label: tr('그룹 신고'), icon: <Flag size={18} />, danger: true, onSelect: () => showReportBox(accountUid, { type: 'group', targetId: dialog.id }, tr('신고')) },
    plain && self && { label: tr('그룹 나가기'), icon: <LogOut size={18} />, danger: true, onSelect: () => { void leave() } }
  ]
  const invite = plain && self && capacity > 0 ? () => showAddMembersBox(accountUid, dialog) : undefined
  return <div className="info-kept" inert={waiting}>
    <div className="info-cover">
      {/* A channel's discussion room has no picture of its own to load — the room only keeps the address
          the server copied into it when it was made. The chat list row already falls back to the channel's
          own picture (DiscussionAvatars), so this shows the same one rather than nothing. */}
      <Avatar name={current.groupName ?? dialog.title} url={cover} size={88}
        onOpen={() => { if (cover) showPhotoViewer(cover, current.groupName ?? dialog.title) }} />
      <h2 className="selectable">{current.groupName ?? dialog.title}</h2>
      <span>{tr('{0} · {1}', [current.discussion ? tr('채널 토론방') : tr('그룹', [], 'kind'), groupStatusText(members.length, online)])}</span>
    </div>
    <ProfileActions accountUid={accountUid} dialog={dialog} invite={invite} more={more} />
    {/* iOS GroupProfileView's channel menu «보기» (openChannelDetail): a discussion room leads back to its channel. */}
    {!plain && dialog.channelId && <div className="info-section">
      <ActionRow icon={<Radio size={20} />} label={tr('채널 보기')} onClick={() => controller.openChannel(dialog.channelId!)} />
    </div>}
    {plain && (current.groupAnnouncement !== null || current.canEditGroupAnnouncement) && <div className="info-section">
      {current.groupAnnouncement?.trim() ? <InfoRow icon={<FileText size={20} />} value={<AboutText accountUid={accountUid} text={current.groupAnnouncement} />} label={tr('소개')} onMenu={aboutMenu(current.groupAnnouncement)} /> : <p className="info-note">{tr('등록된 소개가 없습니다.')}</p>}
    </div>}
    <div className="section-label">{tr('멤버 {0}명', [members.length])}</div>
    {invite && <ActionRow icon={<UserPlus size={20} />} label={tr('멤버 추가')} onClick={invite} />}
    {/* #118: the owner's invite links (tdesktop's «Invite links» in the group's settings; server: the owner only). */}
    {owner && plain && linksOn && <ActionRow icon={<Link2 size={20} />} label={tr('초대 링크')} onClick={() => showGroupInviteLinksBox(accountUid, dialog.id)} />}
    {/* #477: what new members see of the messages from before they came (Telegram's «Chat history for new members»; server: the owner only). */}
    {owner && plain && historyOn && <ActionRow icon={<History size={20} />} label={tr('새 멤버의 지난 대화')} detail={newMemberHistoryName(dialog.newMemberHistory)} onClick={() => showNewMemberHistoryBox(accountUid, dialog.id, historyGone)} />}
    {memberSearchShown(members.length) && <label className="search-field info-member-search"><Search size={16} />
      <input value={memberQuery} maxLength={100} placeholder={tr('멤버 검색')} aria-label={tr('멤버 검색')} onChange={event => setMemberQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Escape' && memberQuery) { event.preventDefault(); event.stopPropagation(); setMemberQuery('') } }} /></label>}
    {/* Review 12-25: a press opens the profile, so the owner's «내보내기» («차단» in a discussion) is seen at the end of the row under the mouse (tdesktop's
        «Remove», edit_participants_box.cpp rowRightActionClicked); it asks first, as in the menu. */}
    <div className="info-members" ref={memberList}>{membersMatching(shown, memberQuery).map(member => <div key={member.uid} className="member-line"><button type="button" data-uid={member.uid === channelOwner ? undefined : member.uid} className="member-row"
      disabled={member.self || (!removable(member) && member.withdrawn)}
      onClick={event => { if (profileOf(member)) controller.openPersonInfo(member.uid, member.displayName); else openMember(member, pointFor(event, event.currentTarget)) }}
      onContextMenu={event => { event.preventDefault(); openMember(member, pointFor(event, event.currentTarget)) }}>
      <UserAvatar uid={member.uid} name={member.displayName} size={40} kind={member.withdrawn ? 'deleted' : undefined} roomOnly={current.discussion} />
      <span className="member-row-text"><PeerRowName name={member.displayName} official={member.withdrawn || member.uid === channelOwner ? null : marks[member.uid]} />{member.uid === channelOwner && !member.self ? null : member.withdrawn ? <small>{tr('탈퇴한 계정')}</small> : member.self ? <small>{tr('나')}</small> : <MemberStatus uid={member.uid} />}</span>
      {member.owner && <span className="member-badge">{tr('방장')}</span>}
    </button>
      {removable(member) && <button type="button" className="member-remove" onClick={() => { void removeMember(member) }}>{takeOutWord(current.discussion)}</button>}</div>)}</div>
    {/* P2 gaps-66 I1 (edit_participants_box.cpp:1512): a search with no match says so. */}
    {memberQuery.trim() && !membersMatching(shown, memberQuery).length && <p className="info-members-empty">{tr('검색 결과가 없습니다.')}</p>}
  </div>
}

// #74 ① (tdesktop boxes/peer_list_box.cpp:717-737 PeerListRow::refreshStatus): a member row's last seen under the name,
// «온라인» in the active colour. It is the copy the server hid for this viewer (presenceRedacted), asked only for the rows
// on screen (show-people 'members'); «최근에 접속함» (hidden) is never drawn as online (shared/presence.ts countsOnline).
function MemberStatus({ uid }: { uid: string }) {
  const presence = usePresence(uid)
  return presence ? <small className={`ellipsis${presence.online ? ' online' : ''}`}>{presence.text}</small> : <small />
}

export function InfoPanel({ accountUid, chatId }: { accountUid: string; chatId: string }) {
  const dialog = useDesktop(state => dialogById(state, chatId))
  const pending = useDesktop(state => state?.pendingDirects.find(item => item.chatId === chatId) ?? null)
  const [media, setMedia] = useState(false), [mediaFilter, setMediaFilter] = useState<SharedMediaFilter>('media'), [mediaAsk, setMediaAsk] = useState(0)
  // #481: «모든 사진 보기» / «모든 파일 보기» from the viewer opens this panel on its shared media, on that tab.
  const ask = useUi(state => state.sharedMediaAsk)
  const peerUid = dialog?.kind === 'direct' ? dialog.participantUids.find(uid => uid !== accountUid) ?? null : !dialog ? pending?.peerUid ?? null : null
  // B178 §2-2: the chat's mark, or — before its first message — its peer's.
  const peerOfficial = dialog ? dialog.official : pending?.official
  // P2 gaps-17 ★2 (history_view_top_bar_widget.cpp:851-866 sharedMediaInfo): Saved Messages' info is its shared media, titled so.
  const saved = chatId === `memo_${accountUid}`, showMedia = media || saved
  const place = usePagePlace(showMedia ? `media:${mediaFilter}:${mediaAsk}` : 'info', chatId ?? '')
  const heading = saved ? tr('저장한 메시지') : media ? tr('공유된 미디어') : dialog?.kind === 'group' ? tr('그룹 정보') : tr('정보')
  // B58 (Telegram info_content_widget.cpp:596-614): fingers right over the panel go back a step, or close it.
  const panel = useRef<HTMLElement>(null)
  const steps = useRef({ media, saved }); steps.current = { media, saved }
  const swipeFrame = useSwipe(panel, {
    enabled: () => true,
    resolve: direction => direction === 'right-to-left' ? 'back' : null,
    finish: () => { if (steps.current.media && !steps.current.saved) setMedia(false); else controller.setRight(null) }
  })
  useEffect(() => { setMedia(false); setMediaFilter('media') }, [chatId])
  useEffect(() => {
    if (ask && ask.chatId === chatId) { setMedia(true); setMediaFilter(ask.filter); setMediaAsk(ask.n); controller.takeSharedMediaAsk(ask.n) }
  }, [ask, chatId])
  // P2 gaps-66 I2 (info_wrap_widget.cpp:1087-1106): Esc on the shared media page goes back to the info, as the swipe does.
  usePanelBack(() => { if (steps.current.media && !steps.current.saved) { setMedia(false); return true } return false })
  // B266: the person of a 1:1, contact or not, is the same person's profile (tdesktop's info panel for a user) — the
  // official notice account excepted, which is no person to add, block or report (B113).
  const person = peerUid && !dialog?.service && (dialog?.kind === 'direct' || (!dialog && pending)) ? peerUid : null
  return <section ref={panel} className="side-panel" aria-label={heading}>
    <SwipeBack frames={swipeFrame} />
    <header className="top-bar">
      {media && !saved && <button className="icon-button" aria-label={tr('뒤로')} onClick={() => setMedia(false)}><ArrowLeft size={20} /></button>}
      <strong className="side-title">{heading}</strong>
      <button className="icon-button" aria-label={tr('정보 닫기')} onClick={() => controller.setRight(null)}><X size={20} /></button>
    </header>
    <div className="side-panel-body" ref={place.ref} onScroll={place.onScroll}>
      {showMedia && dialog ? <SharedMedia key={`${mediaFilter}:${mediaAsk}`} accountUid={accountUid} chatId={dialog.id} initialFilter={mediaFilter} /> : <>
      {dialog?.kind === 'group' ? <GroupInfo key={dialog.id} accountUid={accountUid} dialog={dialog} />
          : person ? <ContactProfile key={person} accountUid={accountUid} uid={person} fromChat room={dialog ?? null} hint={dialog?.title ?? pending?.displayName ?? ''} />
            : <div className="info-cover">
              {!dialog && pending ? <PeerAvatar id={pending.chatId} name={pending.displayName} image={pending.avatar ?? null} surface="dialogs" size={88} />
                : dialog?.service ? <PeerAvatar id={dialog.id} name={dialog.title} image={dialog.avatar ?? null} surface="dialogs" size={88} />
                // B153: the picture the chat list shows for this chat (its rule — an official account's to anyone).
                : dialog?.kind === 'direct' ? <DialogAvatar chatId={dialog.id} name={dialog.title} size={88} />
                  : <Avatar name={dialog?.title ?? pending?.displayName ?? '?'} size={88} kind={dialog?.kind === 'secret' ? 'secret' : undefined} />}
              <h2 className={`selectable${dialog?.kind === 'secret' ? ' secret' : ''}`}>{dialog?.title ?? pending?.displayName ?? ''}{dialog?.kind === 'secret' && <SecretLock />}{peerOfficial && <OfficialMark kind={peerOfficial} />}</h2>
              <span>{dialog?.kind === 'secret' ? tr('비밀 대화') : dialog?.service ? tr('서비스 알림') : peerOfficial ? officialLabel(peerOfficial) : tr('연락처에 없는 사용자')}</span>
            </div>}
      {/* The notice chat, and a 1:1 whose other person is not known: the chat's own; a secret chat is read on the phone. */}
      {dialog && dialog.kind !== 'group' && dialog.kind !== 'secret' && !person && <ProfileActions accountUid={accountUid} dialog={dialog} more={[autoDeleteEntry(accountUid, dialog)]} />}
      {/* Telegram's Shared Media entry; a secret room keeps nothing to list here. */}
      {dialog && dialog.kind !== 'secret' && <div className="info-section">
        <ActionRow icon={<Images size={20} />} label={tr('공유된 미디어 · 파일 · 링크')} onClick={() => { setMediaFilter('media'); setMedia(true) }} />
      </div>}
      </>}
    </div>
  </section>
}
