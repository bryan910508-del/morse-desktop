// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PeerRowName } from '../ui/official-mark'
import { useOfficialMarks } from '../app/official-marks'
import { CircleCheck, CircleX, Hand, KeyRound, Laptop, Monitor, Smartphone, X } from 'lucide-react'
import { privacyExceptionMax, privacyExceptionShown, privacyModes, samePrivacyRule, sessionQrLine, sessionTtlDayOptions, withPrivacyExceptions, type BlockedUser, type PrivacyException, type PrivacyKey, type PrivacyMode, type PrivacyRule, type SignInSession, type SignInSessions } from '../../../shared/account-tools'
import { controller } from '../app/ui'
import { errorText, fullTime, sessionActiveTime } from '../app/format'
import { trackWrite } from '../app/drafts'
import { loadBlockedUsers, setBlocked, useBlockedUsers } from '../app/blocked-users'
import { openContactChat } from '../app/contacts'
import { useGroupInviteLinks } from '../boxes/group-invite-switch'
import { shallowEqual, useDesktop } from '../app/store'
import { useRead } from '../app/line-back'
import { showBackupCode as showNewCode } from '../boxes/shown-codes'
import { ListButton, ReadFailed, Spinner, TextField } from '../ui/controls'
import { PeerPicker } from '../boxes/peer-picker'
import { Box, confirmBox, informBox } from '../ui/layers'
import { UserAvatar } from '../ui/user-avatar'
import { tr } from '../../../shared/i18n'
import { privacyRuleText, type AccountPrivacy } from '../../../shared/account-tools'
import { messagePrivacyChoices, type MessagePrivacy } from '../../../shared/account-tools'
import { serverDoes } from '../../../shared/server-parts'
import { Toggle } from './settings-box'
import { noBackupCodeText } from '../../../shared/backup-code-text'
import type { BackupCodeChange } from '../../../shared/model'
import type { DeleteAccountOutcome } from '../../../shared/two-step'

// One privacy rule's box, as tdesktop's EditPrivacyBox serves every key through its controller (edit_privacy_box.cpp,
// settings_privacy_controllers.cpp): the title, the question over the options and the note under them are the key's.
// P2 gaps 3 #7: the exceptions are edited here too, with iOS's words (PrivacyLastSeenSettingsView 8dffa83c :63-76).
const privacyWords: Record<PrivacyKey, { title: string; header: string; saved: string; warning?: string; always: string; never: string }> = {
  // PrivacyLastSeenSettingsView.
  // #78 (contracts/last-seen-reciprocity.md §4): a line under the options, where tdesktop puts its last seen warning
  // (LastSeenPrivacyController::warning, settings_privacy_controllers.cpp:649-651) — Morse's words, not Telegram's.
  lastSeen: { title: tr('마지막 접속 시간'), header: tr('내 마지막 접속 시간을 볼 수 있는 사람'), saved: tr('마지막 접속 공개 범위를 저장했습니다.'), warning: tr('마지막 접속을 숨기면 다른 사람의 마지막 접속도 볼 수 없어요.'), always: tr('항상 공유'), never: tr('절대 공유하지 않음') },
  // B263 §4, ForwardsPrivacyController (settings_privacy_controllers.cpp:977-988; lng_edit_privacy_forwards_title,
  // _header, _warning — the warning sits under the options whatever is chosen, edit_privacy_box.cpp:888).
  forwards: { title: tr('전달된 메시지', [], 'privacy'), header: tr('내 메시지를 전달할 때 내 계정을 연결할 수 있는 사람'), saved: tr('전달된 메시지 설정을 저장했습니다.'),
    warning: tr('여기서 허용한 사람이 내 메시지를 전달하면 내 계정으로 연결돼요. 다른 사람이 전달하면 내 이름만 보여요.'), always: tr('항상 허용'), never: tr('절대 허용 안 함') },
  // #171, GroupsInvitePrivacyController (settings_privacy_controllers.cpp:790-840; lng_edit_privacy_groups_title, _header):
  // whoever is not allowed cannot put this account into a group straight away — they may send it the group's link.
  groupAdds: { title: tr('그룹 초대'), header: tr('나를 그룹에 추가할 수 있는 사람'), saved: tr('그룹 초대 설정을 저장했습니다.'),
    // The link is told of only while a group's owner can make one (group_invite_links; groupAddsWithLinks below).
    warning: tr('허용하지 않은 사람은 나를 그룹에 추가할 수 없어요.'), always: tr('항상 허용'), never: tr('절대 허용 안 함') },
  // #170 B (tdesktop settings_privacy_security.cpp:858-861, lng_settings_profile_photo_privacy; review 12-03 15:3x ★1): the
  // rule with its exceptions, as Android · iOS (privacy_photo_strings · Translations-ko :828-834) — the row shows only while
  // the server keeps it (profile_photo_privacy).
  photo: { title: tr('프로필 사진'), header: tr('내 프로필 사진을 볼 수 있는 사람'), saved: tr('프로필 사진 공개 범위를 저장했습니다.'),
    warning: tr('«내 연락처»를 고르면 서로 연락처에 추가한 친구와 내 초대 링크를 연 사람에게 보여요. 허용하지 않은 사람에게는 사진 대신 이름 첫 글자가 보여요.'), always: tr('항상 허용'), never: tr('절대 허용 안 함') }
}
// P2 gaps-5: a privacy row shows the chosen value, as tdesktop's (PrivacyString, settings_privacy_security.cpp:124-145, the
// row :466-467), read when the row shows and again after its box saves.
const privacySaved = new EventTarget()
export function usePrivacyRuleText(accountUid: string, privacyKey: PrivacyKey): string | null {
  const [text, setText] = useState<string | null>(null)
  const read = (live: () => boolean): void => { void window.morse.privacyRule(accountUid, privacyKey).then(rule => { if (live()) setText(privacyRuleText(rule)) }, () => {}) }
  useRead(accountUid, text === null, read)
  useEffect(() => {
    let alive = true
    const saved = (): void => read(() => alive)
    privacySaved.addEventListener(privacyKey, saved)
    return () => { alive = false; privacySaved.removeEventListener(privacyKey, saved) }
  }, [accountUid, privacyKey])
  return text
}
// #87 (contracts/read-times.md §4): «읽은 시각 숨기기» under the last seen choice, where Telegram puts it (TA
// PrivacyControlActivity.java:1570-1571 · :2200, its note :2085). Saved at once through syncPrivacySettings, apart from
// the box's «저장»; hidden, no one sees this account's read times and it sees no one's.
function HideReadTime({ accountUid }: { accountUid: string }) {
  const [value, setValue] = useState<AccountPrivacy | null>(null), [busy, setBusy] = useState(false)
  useRead(accountUid, !value, live => { void window.morse.accountPrivacy(accountUid).then(next => { if (live()) setValue(next) }).catch(() => {}) })
  async function change(next: boolean): Promise<void> {
    if (!value || busy) return
    const current = value
    setBusy(true); setValue({ ...current, hideReadTime: next })
    try {
      const answer = await window.morse.setHideReadTime(accountUid, next)
      if (answer === 'unsupported') { setValue(current); controller.toast(tr('서버가 아직 이 설정을 받지 않아요. 나중에 다시 바꿔 주세요.')) }
    } catch (reason) { setValue(current); controller.toast(errorText(reason, tr('읽은 시각 설정을 저장하지 못했습니다.')), 'error') }
    finally { setBusy(false) }
  }
  return <Toggle label={tr('읽은 시각 숨기기')} detail={tr('숨기면 그룹에서 다른 사람이 내가 읽은 시각을 볼 수 없고, 나도 다른 사람의 읽은 시각을 볼 수 없어요.')}
    checked={value?.hideReadTime ?? false} disabled={!value || busy} onChange={next => { void change(next) }} />
}

// #173 (tdesktop settings_privacy_security.cpp:912 → boxes/edit_privacy_box.cpp EditMessagesPrivacyBox, the paid branch
// left out; contracts/message-privacy.md): who may start a 1:1 with me — two choices, no exceptions. The choice is there only
// while the server keeps the rule (message_privacy), saved through syncPrivacySettings messagesPrivacy; till then anyone may (#1004).
const messagePrivacyLabels: Record<MessagePrivacy, string> = { everybody: tr('모든 사람'), contacts: tr('내 연락처') }
export function useMessagePrivacyText(accountUid: string): string | null {
  const [text, setText] = useState<string | null>(null)
  const read = (live: () => boolean): void => {
    void window.morse.messagePrivacyOn(accountUid).then(async on => {
      const value = on ? await window.morse.messagePrivacy(accountUid) : 'everybody'
      if (live()) setText(value === 'everybody' ? tr('모두', [], 'privacy') : messagePrivacyLabels[value])
    }).catch(() => {})
  }
  useRead(accountUid, text === null, read)
  useEffect(() => {
    let alive = true
    const saved = (): void => read(() => alive)
    privacySaved.addEventListener('messages', saved)
    return () => { alive = false; privacySaved.removeEventListener('messages', saved) }
  }, [accountUid])
  return text
}
// #1004: the two switches of new chats, under who may start one. #172 (contracts/archive-unknown.md §4): tdesktop «New chats from unknown users»
// (settings_privacy_security.cpp:486-524); #113 (contracts/invite-mutual-contact.md §4): whether the people who come in by my invite links go into my contacts.
export function NewChatSwitches({ accountUid }: { accountUid: string }) {
  const [value, setValue] = useState<AccountPrivacy | null>(null), [busy, setBusy] = useState(false)
  useRead(accountUid, !value, live => { void window.morse.accountPrivacy(accountUid).then(next => { if (live()) setValue(next) }).catch(() => {}) })
  async function change(patch: Partial<AccountPrivacy>, ask: () => Promise<string>, failed: string): Promise<void> {
    if (!value || busy) return
    const current = value
    setBusy(true); setValue({ ...current, ...patch })
    try {
      const answer = await ask()
      if (answer === 'unsupported') { setValue(current); controller.toast(tr('서버가 아직 이 설정을 받지 않아요. 나중에 다시 바꿔 주세요.')) }
    } catch (reason) { setValue(current); controller.toast(errorText(reason, failed), 'error') }
    finally { setBusy(false) }
  }
  return <>
    <div className="section-label">{tr('연락처가 아닌 사람의 새 대화')}</div>
    <Toggle label={tr('보관하고 알림 끄기')} detail={tr('대화가 보관함으로 들어가고 알림이 울리지 않아요.')} checked={value?.archiveAndMuteNewNonContacts ?? false} disabled={!value || busy}
      onChange={next => { void change({ archiveAndMuteNewNonContacts: next }, () => window.morse.setArchiveUnknown(accountUid, next), tr('새 대화 설정을 저장하지 못했습니다.')) }} />
    {serverDoes.inviteAddBack && <><div className="section-label">{tr('내 초대 링크로 친구가 된 사람')}</div>
      <Toggle label={tr('연락처에 자동으로 추가')} detail={tr('그 사람이 나를 추가하면 내 연락처에도 들어와요.')} checked={value?.inviteAddBack ?? true} disabled={!value || busy}
        onChange={next => { void change({ inviteAddBack: next }, () => window.morse.setInviteAddBack(accountUid, next), tr('설정을 저장하지 못했습니다. 다시 시도해 주세요.')) }} /></>}
  </>
}
function MessagePrivacyBox({ accountUid, close }: { accountUid: string; close(): void }) {
  // `ruled`: whether the server keeps the rule; not known yet, nothing is said of it.
  const [ruled, setRuled] = useState<boolean | null>(null), [value, setValue] = useState<MessagePrivacy | null>(null), [draft, setDraft] = useState<MessagePrivacy | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  useRead(accountUid, ruled === null || (ruled && !value), live => {
    void window.morse.messagePrivacyOn(accountUid).then(async on => {
      if (live()) { setRuled(on); setError('') }
      if (!on) return
      const next = await window.morse.messagePrivacy(accountUid)
      if (live()) { setValue(next); setDraft(next) }
    }).catch(reason => { if (live()) setError(errorText(reason, tr('공개 범위를 불러오지 못했습니다.'))) })
  })
  async function save(): Promise<void> {
    if (!draft || busy) return
    setBusy(true); setError('')
    try { await trackWrite(window.morse.setMessagePrivacy(accountUid, draft)); privacySaved.dispatchEvent(new Event('messages')); controller.toast(tr('메시지 설정을 저장했습니다.')); close() }
    catch (reason) { setError(errorText(reason, tr('공개 범위를 저장하지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={tr('메시지')} width={400} className="settings-list-box" onClose={close} buttons={ruled ? <>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={!draft || busy || draft === value} onClick={() => { void save() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </> : <button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    {ruled && (!value || !draft ? !error && <div className="empty-state"><Spinner size={22} /></div> : <>
      <div className="section-label">{tr('나와 새 대화를 시작할 수 있는 사람')}</div>
      {messagePrivacyChoices.map(key => <label key={key} className="settings-radio">
        <input type="radio" name="privacy-messages" checked={draft === key} disabled={busy} onChange={() => setDraft(key)} /><span>{messagePrivacyLabels[key]}</span>
      </label>)}
      <p className="box-note">{tr('«내 연락처»를 고르면 연락처에 없는 사람은 나와 새 대화를 시작할 수 없어요. 이미 하던 대화는 그대로예요.')}</p>
    </>)}
    {error && <p className="box-error" role="alert">{error}</p>}
    <NewChatSwitches accountUid={accountUid} />
  </Box>
}
export function showMessagePrivacyBox(accountUid: string): void {
  controller.showLayer(close => <MessagePrivacyBox accountUid={accountUid} close={close} />)
}

const groupAddsWithLinks = tr('허용하지 않은 사람은 나를 그룹에 바로 추가할 수 없지만, 초대 링크는 보낼 수 있어요.')

function PrivacyRuleBox({ accountUid, privacyKey, close }: { accountUid: string; privacyKey: PrivacyKey; close(): void }) {
  const words = privacyWords[privacyKey], links = useGroupInviteLinks(accountUid, privacyKey === 'groupAdds'), warning = links ? groupAddsWithLinks : words.warning
  const [value, setValue] = useState<PrivacyRule | null>(null), [draft, setDraft] = useState<PrivacyRule | null>(null)
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  useEffect(() => {
    let alive = true
    void window.morse.privacyRule(accountUid, privacyKey).then(next => { if (alive) { setValue(next); setDraft(next) } })
      .catch(reason => { if (alive) setError(errorText(reason, tr('공개 범위를 불러오지 못했습니다.'))) })
    return () => { alive = false }
  }, [accountUid, privacyKey])
  async function save(): Promise<void> {
    if (!value || !draft || busy) return
    setBusy(true); setError('')
    try { await trackWrite(window.morse.setPrivacyRule(accountUid, privacyKey, draft)); controller.toast(words.saved); close() }
    catch (reason) { setError(errorText(reason, tr('공개 범위를 저장하지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={words.title} width={400} className="settings-list-box" buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={!draft || busy || samePrivacyRule(draft, value!)} onClick={() => { void save() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    {!value || !draft ? !error && <div className="empty-state"><Spinner size={22} /></div> : <>
      <div className="section-label">{words.header}</div>
      {(Object.keys(privacyModes) as PrivacyMode[]).map(key => <label key={key} className="settings-radio">
        <input type="radio" name={`privacy-${privacyKey}`} checked={draft.mode === key} disabled={busy} onChange={() => setDraft({ ...draft, mode: key })} /><span>{privacyModes[key]}</span>
      </label>)}
      {warning && <p className="box-note">{warning}</p>}
      {serverDoes.readTimes && privacyKey === 'lastSeen' && <HideReadTime accountUid={accountUid} />}
      {/* tdesktop EditPrivacyBox's two exception rows (edit_privacy_box.cpp:905-907); a list picked takes its people off the other (:668-680). */}
      <div className="section-label">{tr('예외')}</div>
      {(['always', 'never'] as PrivacyException[]).filter(which => privacyExceptionShown(draft.mode, which)).map(which => {
        const people = which === 'always' ? draft.alwaysShareWith : draft.neverShareWith
        return <ListButton key={which} icon={which === 'always' ? <CircleCheck size={20} /> : <CircleX size={20} />} label={words[which]} detail={people.length ? tr('{0}명', [people.length]) : tr('없음')} disabled={busy}
          onClick={() => controller.showLayer(closePicker => <PrivacyExceptionsBox accountUid={accountUid} title={words[which]} initial={people} close={closePicker}
            done={uids => setDraft(current => current && withPrivacyExceptions(current, which, uids))} />)} />
      })}
    </>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

// iOS PrivacyLastSeenExceptionPickerView (8dffa83c :199-285): the contacts to tick; a person chosen before who is not a
// contact stays chosen (a chip) until untouched. «완료» hands the list back; the rule's «저장» sends it.
function PrivacyExceptionsBox({ accountUid, title, initial, done, close }: { accountUid: string; title: string; initial: readonly string[]; done(uids: string[]): void; close(): void }) {
  const [selected, setSelected] = useState<string[]>(() => [...initial])
  return <Box title={<>{title}{' '}<small className="box-title-count">{selected.length} / {privacyExceptionMax}</small></>} width={400} buttons={<>
    <button className="button flat" onClick={close}>{tr('취소')}</button>
    <button className="button flat" onClick={() => { done(selected); close() }}>{tr('완료')}</button>
  </>}>
    <PeerPicker accountUid={accountUid} selected={selected} max={privacyExceptionMax} onToggle={uid => setSelected(list => list.includes(uid) ? list.filter(item => item !== uid) : [...list, uid])} />
  </Box>
}

function BlockedUsersBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const users = useBlockedUsers(accountUid)
  const marks = useOfficialMarks(accountUid, 'blocked', users?.map(user => user.uid) ?? [])
  // #634: an ID is shown between friends only (ContactsSession.showsId), here as everywhere; the list the server keeps has everybody's.
  const idShown = useDesktop(state => state?.activeAccountUid === accountUid ? (state.contacts?.items ?? []).filter(item => item.idShown).map(item => item.uid) : [], shallowEqual)
  const [error, setError] = useState(''), [busy, setBusy] = useState<string | null>(null)
  const read = (live: () => boolean): void => { setError(''); void loadBlockedUsers(accountUid).catch(reason => { if (live()) setError(errorText(reason, tr('차단 목록을 불러오지 못했습니다.'))) }) }
  useRead(accountUid, !users, read)
  async function unblock(user: BlockedUser): Promise<void> {
    setBusy(user.uid)
    try { await setBlocked(accountUid, { uid: user.uid, userId: user.userId, displayName: user.displayName }, false); controller.toast(tr('{0}님의 차단을 해제했습니다.', [user.displayName])) }
    catch (reason) { controller.toast(errorText(reason, tr('차단을 해제하지 못했습니다.')), 'error') }
    finally { setBusy(null) }
  }
  return <Box title={tr('차단된 사용자')} width={400} onClose={close}>
    {!users ? error ? <ReadFailed text={error} again={() => read(() => true)} /> : <div className="empty-state"><Spinner size={22} /></div>
      : !users.length ? <div className="empty-state">{tr('차단된 사용자가 없어요')}</div>
        : <div className="peer-list tall">{users.map(user => <div key={user.uid} className="peer-row">
          {/* backlog #190 (settings_privacy_controllers.cpp:382-388 rowClicked → showPeerHistory): the row opens the person's chat,
              whose field is then «차단 해제» (history_widget.cpp:4299-4300); a new 1:1 stays on this device until a message goes. */}
          <button type="button" className="peer-row-open" onClick={() => { close(); controller.closeAllLayers(); void openContactChat(accountUid, user.uid) }}>
            <UserAvatar uid={user.uid} name={user.displayName} size={42} />
            <span className="peer-row-text"><PeerRowName name={user.displayName} official={marks[user.uid]} /><small>{!marks[user.uid] && user.userId && idShown.includes(user.uid) ? `@${user.userId}` : ''}</small></span>
          </button>
          <button className="button flat" disabled={busy !== null} onClick={() => { void unblock(user) }}>{busy === user.uid ? <Spinner size={14} /> : tr('해제', [], 'unblock')}</button>
        </div>)}</div>}
  </Box>
}

// Telegram's active sessions (tdesktop settings_active_sessions.cpp SessionsContent::Inner::setupContent; A6 contract §4):
// this device; «terminate all other sessions» with its note, while there are others; the other sessions by last
// activity; «automatically terminate old sessions» with its period. A row is the device model, «app version» and the
// last activity (Row, api_authorizations.cpp); opening it shows the session (SessionInfoBox), where another device's
// session is ended, as its row's own close button also does. How a device signed in is not shown. An ended session leaves the list at once: the server deletes it
// and refuses its sign-in everywhere (A6 §3-1). Laid out in Morse's grouped settings style.
const platformIcon = (session: SignInSession): ReactNode => session.platform === 'macOS' ? <Laptop size={20} />
  : session.platform === 'Windows' ? <Monitor size={20} /> : session.platform === 'other' ? <KeyRound size={20} /> : <Smartphone size={20} />
const appLine = (session: SignInSession): string => session.appVersion ? `${session.appName} ${session.appVersion}` : session.appName
function ttlLabel(days: number): string {
  return days === 7 ? tr('1주') : days === 90 ? tr('3개월') : days === 183 ? tr('6개월') : tr('1년')
}
// Row: another device's row also has tdesktop's small close button at its right (element 2, sessionTerminate:
// smallCloseIcon in a 34px button, settings.style:353-359), which asks and ends that session; this device's has none.
function SessionRow({ session, onOpen, onTerminate }: { session: SignInSession; onOpen(): void; onTerminate?(): void }) {
  const last = session.lastSeenAt ?? session.createdAt
  return <div className="session-row-wrap">
    <button type="button" className="peer-row session-row" onClick={onOpen}>
      <span className="session-icon">{platformIcon(session)}</span>
      <span className="peer-row-text"><strong className="ellipsis">{session.deviceModel}</strong>
        <small className="ellipsis">{appLine(session)}</small>
        {session.qr && <small className="ellipsis">{sessionQrLine(session.qr)}</small>}
        {session.current ? <small className="online">{tr('온라인')}</small> : last !== null && <small>{sessionActiveTime(last)}</small>}</span>
    </button>
    {onTerminate && !session.current && <button type="button" className="icon-button small session-terminate" aria-label={tr('세션 종료')} title={tr('세션 종료')}
      onClick={onTerminate}><X size={16} /></button>}
  </div>
}
// SessionInfoBox: the device, its last activity, the app and system, when it signed in; «terminate» for another device.
function SessionInfoBox({ session, close, terminate }: { session: SignInSession; close(): void; terminate(): void }) {
  const last = session.lastSeenAt ?? session.createdAt
  return <Box width={380} className="settings-list-box session-info" buttons={<>
    {!session.current && <button className="button flat danger" onClick={() => { close(); terminate() }}>{tr('세션 종료')}</button>}
    <button className="button flat" onClick={close}>{tr('완료')}</button>
  </>}>
    <div className="session-info-head">
      <span className="session-icon large">{platformIcon(session)}</span>
      <strong>{session.deviceModel}</strong>
      <small>{session.current ? tr('온라인') : last !== null ? fullTime(last) : ''}</small>
    </div>
    <div className="section-label">{tr('세션 정보')}</div>
    <div className="session-info-row"><span>{tr('앱')}</span><strong>{appLine(session)}</strong></div>
    {session.systemVersion && <div className="session-info-row"><span>{tr('시스템')}</span><strong>{session.systemVersion}</strong></div>}
    {session.createdAt !== null && <div className="session-info-row"><span>{tr('로그인')}</span><strong>{fullTime(session.createdAt)}</strong></div>}
    {session.qr && <div className="session-info-row"><span>{tr('로그인 방식')}</span><strong>{sessionQrLine(session.qr)}</strong></div>}
    {session.ip && <div className="session-info-row"><span>{tr('IP 주소')}</span><strong className="selectable">{session.ip}</strong></div>}
  </Box>
}
// SelfDestructionBox (Type::Sessions): 1 week, 3, 6 or 12 months.
function SessionTtlBox({ accountUid, days, close, saved }: { accountUid: string; days: number; close(): void; saved(days: number): void }) {
  const [choice, setChoice] = useState(days), [busy, setBusy] = useState(false), [error, setError] = useState('')
  async function save(): Promise<void> {
    if (busy) return
    if (choice === days) { close(); return }
    setBusy(true); setError('')
    try { await trackWrite(window.morse.setSessionTtl(accountUid, choice)); saved(choice); close() }
    catch (reason) { setError(errorText(reason, tr('기간을 바꾸지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={tr('오래된 세션 자동 종료')} width={380} className="settings-list-box" buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy} onClick={() => { void save() }}>{busy ? <Spinner size={14} /> : tr('저장')}</button>
  </>}>
    <p className="box-note">{tr('이 기간 동안 쓰지 않은 세션은 자동으로 종료돼요.')}</p>
    {sessionTtlDayOptions.map(option => <label key={option} className="settings-radio">
      <input type="radio" name="session-ttl" checked={choice === option} disabled={busy} onChange={() => setChoice(option)} /><span>{ttlLabel(option)}</span>
    </label>)}
    {error && <p className="box-error">{error}</p>}
  </Box>
}
// P2 gaps-26 ★ (tdesktop settings_active_sessions.cpp:50 kShortPollTimeout · :811-822): read again while the box is open.
const sessionsPollMs = 60 * 1000
function SessionsBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const [value, setValue] = useState<SignInSessions | null>(null), [error, setError] = useState('')
  const [busy, setBusy] = useState(false), [reload, setReload] = useState(0)
  useEffect(() => {
    let alive = true
    setError('')
    void window.morse.signInSessions(accountUid).then(next => { if (alive) setValue(next) })
      .catch(reason => { if (alive) setError(errorText(reason, tr('세션 목록을 불러오지 못했습니다.'))) })
    return () => { alive = false }
  }, [accountUid, reload])
  // A new sign-in and «last active» times show without opening the box again; not while a session is being ended.
  const busyRef = useRef(busy); busyRef.current = busy
  useEffect(() => {
    const timer = setInterval(() => { if (!busyRef.current) setReload(value => value + 1) }, sessionsPollMs)
    return () => clearInterval(timer)
  }, [])
  const current = value?.sessions.find(session => session.current) ?? null
  const others = value?.sessions.filter(session => !session.current) ?? []
  // SessionsContent::terminateOne / terminateAll: asked once, then gone from the list.
  async function terminate(target: SignInSession | null): Promise<void> {
    if (busy) return
    if (!await confirmBox(target ? { title: tr('이 세션을 종료할까요?'), text: tr('그 기기에서 로그아웃돼요. 그 기기에만 있는 비밀 대화와 보내지 못한 메시지는 지워지고 되살릴 수 없어요.'), confirm: tr('세션 종료'), danger: true }
      : { title: tr('다른 모든 세션을 종료할까요?'), text: tr('다른 기기에서 모두 로그아웃돼요. 그 기기에만 있는 비밀 대화와 보내지 못한 메시지는 지워지고 되살릴 수 없어요.'), confirm: tr('세션 종료'), danger: true })) return
    setBusy(true)
    try {
      const { gone } = await trackWrite(window.morse.revokeSignInSessions(accountUid, target?.id ?? null))
      // B175: the server no longer had it — another device ended it first; the list is read again below.
      if (gone) controller.toast(tr('이미 끝난 세션이에요.'))
      setValue(state => state && { ...state, sessions: state.sessions.filter(session => session.current || (target !== null && session.id !== target.id)) })
      setReload(count => count + 1)
    } catch (reason) { controller.toast(errorText(reason, tr('세션을 종료하지 못했습니다.')), 'error') }
    finally { setBusy(false) }
  }
  const open = (session: SignInSession): void => { controller.showLayer(closeInfo => <SessionInfoBox session={session} close={closeInfo} terminate={() => { void terminate(session) }} />) }
  const chooseTtl = (): void => {
    if (!value) return
    controller.showLayer(closeTtl => <SessionTtlBox accountUid={accountUid} days={value.ttlDays} close={closeTtl} saved={days => setValue(state => state && { ...state, ttlDays: days })} />)
  }
  return <Box title={tr('활성 세션')} width={420} className="settings-list-box sessions-box" onClose={close}>
    {!value ? <div className="empty-state">{error || <Spinner size={22} />}</div> : <>
      <div className="section-label">{tr('이 기기')}</div>
      {current && <SessionRow session={current} onOpen={() => open(current)} />}
      {others.length > 0 ? <>
        <button type="button" className="list-button danger" disabled={busy} onClick={() => { void terminate(null) }}>
          <span className="list-button-icon"><Hand size={20} /></span><span className="list-button-text"><span>{tr('다른 모든 세션 종료')}</span></span>
        </button>
        <p className="settings-note">{tr('이 기기를 제외한 모든 기기에서 로그아웃합니다.')}</p>
        <div className="section-divider" />
        <div className="section-label">{tr('활성 세션')}</div>
        {others.map(session => <SessionRow key={session.id} session={session} onOpen={() => open(session)} onTerminate={busy ? undefined : () => { void terminate(session) }} />)}
        <div className="section-divider" />
        <div className="section-label">{tr('오래된 세션 자동 종료')}</div>
        <button type="button" className="list-button" onClick={chooseTtl}>
          <span className="list-button-text"><span>{tr('비활성 기간')}</span></span>
          <span className="list-button-value">{ttlLabel(value.ttlDays)}</span>
        </button>
      </> : <p className="settings-note">{tr('같은 계정으로 다른 휴대폰, 태블릿, 컴퓨터에서 로그인할 수 있어요. 비밀 대화를 뺀 대화와 연락처가 곧바로 동기화돼요.')}</p>}
    </>}
  </Box>
}

// P2 gaps-5: when the box closes its row reads the rule again (a saved change shows; a cancel reads the same value).
export function showPrivacyRuleBox(accountUid: string, privacyKey: PrivacyKey): void {
  controller.showLayer(close => <PrivacyRuleBox accountUid={accountUid} privacyKey={privacyKey} close={() => { close(); privacySaved.dispatchEvent(new Event(privacyKey)) }} />)
}
export function showBlockedUsersBox(accountUid: string): void { controller.showLayer(close => <BlockedUsersBox accountUid={accountUid} close={close} />) }
export function showSessionsBox(accountUid: string): void { controller.showLayer(close => <SessionsBox accountUid={accountUid} close={close} />) }

// iOS settings.backupCode: what the identity way says (A3 §9).
const needsIdentityNote = (): string => tr('이 기기에 복구 코드가 없어요. 이 계정에 연결된 Apple 또는 Google로 확인하면 새 코드를 만들 수 있어요.')
const identityAgainNote = (): string => tr('확인한 지 오래되어 아직 적용하지 못했어요. 다시 확인하면 위 코드를 마저 적용해요.')
const refusedIdentityNote = (): string => tr('이 기기에 저장된 코드가 이 계정의 코드와 맞지 않아요. 이 계정에 연결된 Apple 또는 Google로 확인하면 새 코드를 만들 수 있어요.')
// No code on this device: the current code typed in, or — when the account is linked to Apple or Google — that identity
// shown again in its place (iOS BackupCodeViewerSheet, contracts A3 §9). `refused`: the server refused the kept code, just now
// or within the day (contract 697): it stays on this device, and is not used.
// Review 11-21 22:3x: `mode` 'no-code' — the account has no code at all, so there is no code to type: only that way, with why.
function BackupCodeChangeBox({ accountUid, refused, mode: start = 'code', close }: { accountUid: string; refused: boolean; mode?: 'code' | 'no-code'; close(): void }) {
  const [value, setValue] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const [mode, setMode] = useState(start)
  const noCode = mode === 'no-code'
  const [identities, setIdentities] = useState<{ kinds: ('apple' | 'google')[]; needsProof: boolean; refused: boolean } | null>(null)
  const [confirming, setConfirming] = useState<'apple' | 'google' | null>(null)
  useEffect(() => {
    let alive = true
    void window.morse.backupCodeIdentities(accountUid).catch(() => ({ kinds: [], needsProof: false, refused: false })).then(next => { if (alive) setIdentities(next) })
    return () => { alive = false }
  }, [accountUid])
  const kinds = identities?.kinds ?? []
  const note = noCode ? noBackupCodeText() : !kinds.length ? tr('새 복구 코드를 만들면 이후에는 새 코드로 로그인해요.') : identities?.needsProof ? identityAgainNote() : refused || identities?.refused ? refusedIdentityNote() : needsIdentityNote()
  async function run(work: () => Promise<BackupCodeChange | null>, kind: 'apple' | 'google' | null = null): Promise<void> {
    if (busy) return
    setBusy(true); setConfirming(kind); setError('')
    try {
      const result = await trackWrite(work())
      if (!result) { setBusy(false); setConfirming(null); return }
      close()
      showNewCode(result)
    } catch (reason) {
      // The typed code met an account with none: the box turns to its identity way, the reason as its note.
      if (errorText(reason, '') === noBackupCodeText()) { setMode('no-code'); setValue(''); setError('') }
      else setError(errorText(reason, tr('복구 코드를 바꾸지 못했습니다. 다시 시도해 주세요.')))
      setBusy(false); setConfirming(null)
    }
  }
  return <Box title={tr('복구 코드 바꾸기')} width={420} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    {!noCode && <button className="button flat" disabled={busy || !value.trim()} onClick={() => { void run(() => window.morse.changeBackupCode(accountUid, value)) }}>{tr('저장')}</button>}
  </>}>
    {!noCode && <TextField label={tr('현재 복구 코드')} value={value} onChange={setValue} maxLength={64} autoFocus disabled={busy}
      onSubmit={() => { if (value.trim()) void run(() => window.morse.changeBackupCode(accountUid, value)) }} />}
    <p className="box-note">{note}</p>
    {kinds.length > 0 && <div className="backup-code-identities">
      {kinds.map(kind => <button key={kind} className="button secondary block" disabled={busy} onClick={() => { void run(() => window.morse.changeBackupCodeByProvider(accountUid, kind), kind) }}>
        {confirming === kind && <Spinner size={14} />}{kind === 'apple' ? tr('Apple로 확인하고 새 코드 만들기') : tr('Google로 확인하고 새 코드 만들기')}
      </button>)}
    </div>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

// AuthService.updateBackupCode: the current code is required; the new one is shown once.
export async function changeBackupCode(accountUid: string): Promise<void> {
  // A change made by Apple/Google that waits for the person goes on only that way.
  const identities = await window.morse.backupCodeIdentities(accountUid).catch(() => null)
  // iOS BackupCodeViewerSheet.generateNewCode: a code kept on this device (an Apple sign-up) is used without typing it.
  if (!identities?.needsProof && await window.morse.hasStoredBackupCode(accountUid).catch(() => false)) {
    if (!await confirmBox({ title: tr('복구 코드 바꾸기'), text: tr('새 복구 코드를 만들면 이후에는 새 코드로 로그인해요.'), confirm: tr('새 코드 만들기') })) return
    try {
      showNewCode(await trackWrite(window.morse.changeBackupCode(accountUid, null)))
    } catch (reason) {
      // The server refused the kept code, which is marked so and not used for a day (contract 697 §7): the other ways. One the
      // account never had (review 11-21 22:3x): the box opens on its Apple / Google way with why, no toast.
      const noCodeAnswer = errorText(reason, '') === noBackupCodeText()
      if (!noCodeAnswer) controller.toast(errorText(reason, tr('복구 코드를 바꾸지 못했습니다. 다시 시도해 주세요.')), 'error')
      if (!await window.morse.hasStoredBackupCode(accountUid).catch(() => true)) controller.showLayer(close => <BackupCodeChangeBox accountUid={accountUid} refused mode={noCodeAnswer ? 'no-code' : 'code'} close={close} />)
    }
    return
  }
  controller.showLayer(close => <BackupCodeChangeBox accountUid={accountUid} refused={false} close={close} />)
}

// B525 (contract B525-in-app-delete-2fa §9; Telegram-iOS DeleteAccountDataController.swift:413-434·:536-576): an account
// with a two-step password gives it before the last confirmation, checked at once (verifyMorsePassword) so a wrong or
// locked one stops here; the deletion proves it again (account-deletion.ts). No «Forgot?» here — Telegram's deletion has
// none — the hint only. The words are the two-step box's own.
function DeletionPasswordBox({ accountUid, hint, note, done }: { accountUid: string; hint: string; note: string; done(result: { password: string | null } | null): void }) {
  const [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(note)
  async function check(): Promise<void> {
    if (busy || !password) return
    setBusy(true); setError('')
    try {
      const outcome = await window.morse.updateTwoStep(accountUid, { action: 'verify', current: password })
      if (outcome.ok) { done({ password: outcome.settings.enabled ? password : null }); return }
      // Turned off meanwhile: the deletion goes without it.
      if (outcome.reason === 'password-off') { done({ password: null }); return }
      if (outcome.reason === 'password-wrong') setPassword('')
      setError(outcome.message)
    } catch (reason) { setError(errorText(reason, tr('2단계 인증을 처리하지 못했어요. 잠시 뒤에 다시 해 주세요.'))) }
    finally { setBusy(false) }
  }
  return <Box title={tr('회원 탈퇴')} width={400} onClose={() => done(null)} buttons={<>
    <button className="button flat" disabled={busy} onClick={() => done(null)}>{tr('취소')}</button>
    <button className="button flat danger" disabled={busy || !password} onClick={() => { void check() }}>{busy && <Spinner size={14} />}{tr('다음')}</button>
  </>}>
    <p className="box-note">{tr('계정을 삭제하려면 2단계 인증 비밀번호를 입력해 주세요.')}</p>
    <TextField type="password" label={tr('비밀번호')} value={password} maxLength={1024} autoFocus disabled={busy} invalid={Boolean(error)}
      onChange={value => { setPassword(value); setError('') }} onSubmit={() => { void check() }} />
    {hint && <p className="box-note">{tr('힌트: {0}', [hint])}</p>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}
// The password checked (null: the account has none by now), or null when the box was closed.
function askDeletionPassword(accountUid: string, hint: string, note: string): Promise<{ password: string | null } | null> {
  return new Promise(resolve => {
    let settled = false
    const settle = (result: { password: string | null } | null): void => { if (!settled) { settled = true; resolve(result) } }
    controller.showLayer(close => <DeletionPasswordBox accountUid={accountUid} hint={hint} note={note} done={result => { settle(result); close() }} />, { onClose: () => settle(null) })
  })
}

export async function deleteAccount(accountUid: string, userId: string, closeSettings: () => void): Promise<void> {
  if (!await confirmBox({ title: tr('회원 탈퇴'), text: tr('@{0} 계정을 삭제하면 프로필·연락처·저장한 메시지·채널 구독 목록과 내가 만든 채널이 영구 삭제돼요. 보낸 메시지는 상대 채팅방에 남고 이름·사진은 가려져요. 되돌릴 수 없어요.', [userId]), confirm: tr('다음'), danger: true })) return
  // Whether the account has a password, read as the two-step row reads it. Unreadable, the deletion goes without one and
  // the server answers password-needed when it has one.
  const state = await window.morse.twoStepSettings(accountUid).catch(() => null)
  let asking = state?.enabled === true, hint = state?.hint ?? '', note = '', password: string | null = null
  for (;;) {
    if (asking) {
      const given = await askDeletionPassword(accountUid, hint, note)
      if (!given) return
      password = given.password
    }
    if (!await confirmBox({ title: tr('이 계정을 영구 삭제할까요?'), text: tr('삭제하면 이 기기에서도 로그아웃됩니다.'), confirm: tr('영구 삭제'), danger: true })) return
    let outcome: DeleteAccountOutcome
    try { outcome = await trackWrite(window.morse.deleteAccount(accountUid, password)) }
    catch (reason) { controller.toast(errorText(reason, tr('계정을 삭제하지 못했습니다.')), 'error'); return }
    if (outcome.ok) { closeSettings(); controller.toast(tr('계정을 삭제했습니다.')); return }
    if (outcome.reason === 'unsure') { informBox({ title: tr('회원 탈퇴'), text: outcome.message }); return }
    // Asked for the password (turned on meanwhile), a wrong one or a lock: back to the password step with its words.
    asking = true; note = outcome.message
    if (outcome.reason === 'password-needed') hint = (await window.morse.twoStepSettings(accountUid).catch(() => null))?.hint ?? hint
  }
}
