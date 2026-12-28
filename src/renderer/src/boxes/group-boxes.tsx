import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Camera, Link2, Timer } from 'lucide-react'
import type { DialogSummary } from '../../../shared/model'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Spinner, TextField } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'
import { discardWritten, showWordsBox, type BoxWords } from '../ui/words-box'
import { PeerPicker, useContactList } from './peer-picker'
import { AvatarScope } from '../ui/avatar'
import { ContactAvatar } from '../ui/user-avatar'
import { groupInviteLinkAllowed } from '../../../shared/group-add-privacy'
import { tr } from '../../../shared/i18n'
import { clampChatTitle, maxChatTitle } from '../../../shared/chat-title'
import { defaultMemberLimits, groupRoomLeft } from '../../../shared/member-limits'
import { newGroupAutoDeleteChoices } from '../../../shared/group-create'
import { autoDeleteOptions } from '../../../shared/chat-auto-delete'
import { uploadNewGroupPhoto } from '../app/photos'
import { cropPhoto } from './photo-crop-box'
import { pictureURL } from '../channels/channel-post-video'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { showGroupInviteLinksBox } from './group-invite-box'
import { groupInviteLinksOn, useGroupInviteLinks } from './group-invite-switch'

// Whom the server left out of a group. Those left out by their own rule (#171) are offered the link in place of being added, while links are on
// (#903); the others — blocked either way, Telegram's ChatInviteForbidden — and, with links off, all of them are only counted.
export async function tellLeftOut(accountUid: string, chatId: string, owner: boolean, missing: readonly string[], privacy: string[]): Promise<void> {
  const links = privacy.length > 0 && await groupInviteLinksOn(accountUid), told = missing.length - (links ? privacy.length : 0)
  if (told > 0) controller.toast(tr('{0}명은 이 그룹에 추가할 수 없었어요.', [told]))
  if (links) showGroupInviteLinkBox(accountUid, chatId, owner, privacy)
}

const toggle = (list: string[], uid: string): string[] => list.includes(uid) ? list.filter(item => item !== uid) : [...list, uid]

// B581: the group cap from app_config/limits, read when the box opens. Until it is read — or when it cannot be — the
// last value read or 100 stands, and the server's refusal is the last word.
export function useGroupMembersMax(accountUid: string): number {
  const [cap, setCap] = useState(defaultMemberLimits.groupMembersMax)
  useEffect(() => {
    let alive = true
    void window.morse.memberLimits(accountUid).then(limits => { if (alive) setCap(limits.groupMembersMax) }).catch(() => {})
    return () => { alive = false }
  }, [accountUid])
  return cap
}

// Telegram "New Group": choose members, then name the group.
function CreateGroupBox({ accountUid, words, close }: { accountUid: string; words: BoxWords; close(): void }) {
  const [step, setStep] = useState<'members' | 'name'>('members')
  const [selected, setSelected] = useState<string[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  words.state = busy ? 'busy' : name.trim() ? 'changed' : 'same'
  // gaps-4 #13: tdesktop's GroupInfoBox — a photo (uploaded once the group is made, add_contact_box.cpp:100-104) and an
  // auto-delete period (sent with the create, :740-744; the account's default until one is chosen, :716-720).
  const [chatId] = useState(() => crypto.randomUUID())
  const [photo, setPhoto] = useState<{ id: string; bytes: Uint8Array; url: string } | null>(null)
  const [autoDelete, setAutoDelete] = useState<number | undefined>(undefined)
  const kept = useRef(photo); kept.current = photo
  const sent = useRef(false)
  useEffect(() => () => { const held = kept.current; if (held) { if (!sent.current) { held.bytes.fill(0); void window.morse.releaseBackgroundPhoto(held.id).catch(() => {}) } } }, [])
  async function pickPhoto(): Promise<void> {
    const picked = await window.morse.pickNewGroupPhoto(accountUid, chatId).catch(reason => { setError(errorText(reason, tr('사진을 고르지 못했습니다.'))); return null })
    if (!picked) return
    const bytes = await cropPhoto(picked.bytes, 'square', tr('그룹 사진'))
    picked.bytes.fill(0)
    if (!bytes) { void window.morse.releaseBackgroundPhoto(picked.id).catch(() => {}); return }
    // #609: as a data: address; a blob: one is not drawn by the page, and the new group's photo stood broken in this box.
    const url = await pictureURL(new Blob([bytes as BlobPart], { type: 'image/jpeg' }))
    setPhoto(previous => {
      if (previous) { previous.bytes.fill(0); if (previous.id !== picked.id) void window.morse.releaseBackgroundPhoto(previous.id).catch(() => {}) }
      return { id: picked.id, bytes, url }
    })
  }
  const openAutoDelete = (point: { x: number; y: number }): void => popupMenu.open(point, [
    { label: tr('계정 기본값'), onSelect: () => setAutoDelete(undefined) },
    ...newGroupAutoDeleteChoices.map(seconds => ({ label: autoDeleteOptions.find(option => option.seconds === seconds)?.label ?? '', onSelect: () => setAutoDelete(seconds) }))
  ])
  const self = useMemo(() => new Set([accountUid]), [accountUid])
  // The creator counts toward the cap.
  const max = groupRoomLeft(useGroupMembersMax(accountUid), 1)
  async function create(): Promise<void> {
    if (busy || !name.trim() || !selected.length) return
    setBusy(true); setError('')
    try {
      const { result, missing, privacy } = await trackWrite(window.morse.createGroup(accountUid, { chatId, name, participantUids: selected, ...(autoDelete !== undefined ? { autoDeleteSeconds: autoDelete } : {}) }))
      sent.current = true
      close()
      // Review 11-30 18:0x ③: 'done' (made, not yet listed) uploads the chosen photo too — ChatCreateDone always does (:100-104).
      if (photo && (result === 'listed' || result === 'done')) void uploadNewGroupPhoto(accountUid, chatId, photo, result === 'listed' ? 5000 : 60000)
      else if (photo) { photo.bytes.fill(0); void window.morse.releaseBackgroundPhoto(photo.id).catch(() => {}) }
      // B109: main answers 'listed' once the batch carrying the new group has gone to the window — it is opened at once.
      if (result === 'listed') controller.openChat(chatId)
      else if (result === 'done') controller.toast(tr('그룹을 만들었습니다. 잠시 후 대화 목록을 확인해 주세요.'))
      else controller.toast(tr('그룹 생성 결과를 아직 확인하지 못했습니다. 잠시 후 대화 목록을 확인해 주세요.'))
      // The creator owns the group.
      await tellLeftOut(accountUid, chatId, true, missing, privacy)
    } catch (reason) { setError(errorText(reason, tr('그룹을 만들지 못했습니다.'))); setBusy(false) }
  }
  if (step === 'members') return <Box title={<>{tr('새 그룹')}{' '}<small className="box-title-count">{selected.length} / {max}</small></>} width={400} buttons={<>
    <button className="button flat" onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={!selected.length} onClick={() => setStep('name')}>{tr('다음')}</button>
  </>}>
    <PeerPicker accountUid={accountUid} selected={selected} exclude={self} max={max} onToggle={uid => setSelected(list => toggle(list, uid))} />
  </Box>
  return <Box title={<span className="box-title-back"><button className="icon-button small" aria-label={tr('멤버 선택으로')} disabled={busy} onClick={() => setStep('members')}><ArrowLeft size={18} /></button>{tr('새 그룹')}</span>} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !name.trim()} onClick={() => { void create() }}>{busy && <Spinner size={14} />}{tr('만들기')}</button>
  </>}>
    <TextField label={tr('그룹 이름')} value={name} onChange={value => setName(clampChatTitle(value))} maxLength={maxChatTitle} counter autoFocus disabled={busy} onSubmit={() => { void create() }} />
    <div className="new-group-extras">
      <button type="button" className="new-group-photo" disabled={busy} aria-label={tr('그룹 사진')} title={tr('그룹 사진')} onClick={() => { void pickPhoto() }}>
        {photo ? <img src={photo.url} alt="" /> : <Camera size={22} />}</button>
      <button type="button" className="button flat" disabled={busy} onClick={event => openAutoDelete(pointFor(event, event.currentTarget))}>
        <Timer size={16} />{autoDelete === undefined ? tr('자동 삭제: 계정 기본값') : tr('자동 삭제: {0}', [autoDeleteOptions.find(option => option.seconds === autoDelete)?.label ?? ''])}</button>
    </div>
    <p className="box-note">{tr('멤버 {0}명과 함께 그룹을 만듭니다.', [selected.length])}</p>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showCreateGroupBox(accountUid: string): void {
  showWordsBox((close, words) => <CreateGroupBox accountUid={accountUid} words={words} close={close} />, discardWritten)
}

function addMembersQuestion(names: string[], group: string): string {
  return names.length === 1 && names[0] ? tr('{0}님을 «{1}» 그룹에 추가할까요?', [names[0], group]) : tr('{0}명을 «{1}» 그룹에 추가할까요?', [names.length, group])
}

function AddMembersBox({ accountUid, dialog, close }: { accountUid: string; dialog: DialogSummary; close(): void }) {
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const members = useMemo(() => new Set(dialog.participantUids), [dialog.participantUids])
  const contactList = useContactList()
  // A group holds at most its cap (app_config/limits, 100 by default); one request adds 1–99 (groupMembersRequest).
  const max = groupRoomLeft(useGroupMembersMax(accountUid), dialog.participantUids.length)
  const linkOwner = groupInviteLinkAllowed(dialog, accountUid), linksOn = useGroupInviteLinks(accountUid, linkOwner)
  async function submit(): Promise<void> {
    if (busy || !selected.length) return
    // P2 gaps-10 #12 (add_participants_box.cpp:978-1014): asked first, naming the person or how many, and the group.
    const names = selected.map(uid => contactList.items.find(item => item.uid === uid)?.displayName ?? '')
    if (!await confirmBox({ title: tr('멤버 추가'), text: addMembersQuestion(names, dialog.title), confirm: tr('추가') })) return
    setBusy(true); setError('')
    try {
      const { result, missing, privacy } = await trackWrite(window.morse.addGroupMembers(accountUid, { id: crypto.randomUUID(), chatId: dialog.id, version: dialog.version, title: dialog.title, addUids: selected }))
      close()
      if (result !== 'done' || missing.length < selected.length) controller.toast(result === 'done' ? tr('{0}명을 그룹에 추가했습니다.', [selected.length - missing.length]) : tr('멤버 추가 결과를 아직 확인하지 못했습니다. 잠시 후 멤버 목록을 확인해 주세요.'))
      await tellLeftOut(accountUid, dialog.id, linkOwner, missing, privacy)
    } catch (reason) { setError(errorText(reason, tr('멤버를 추가하지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={<>{tr('멤버 추가')}{' '}<small className="box-title-count">{selected.length} / {max}</small></>} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !selected.length} onClick={() => { void submit() }}>{busy && <Spinner size={14} />}{tr('추가')}</button>
  </>}>
    {/* P2 gaps-10 #11 (add_participants_box.cpp:913-946): the group's links, where this account may share them. */}
    {linkOwner && linksOn && <button type="button" className="peer-row invite-link-row" disabled={busy} onClick={() => { close(); showGroupInviteLinksBox(accountUid, dialog.id) }}>
      <span className="invite-link-icon"><Link2 size={20} /></span><span className="peer-row-text"><strong>{tr('링크로 초대')}</strong></span></button>}
    <PeerPicker accountUid={accountUid} selected={selected} members={members} max={max} disabled={busy} onToggle={uid => setSelected(list => toggle(list, uid))} />
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showAddMembersBox(accountUid: string, dialog: DialogSummary): void {
  controller.showLayer(close => <AddMembersBox accountUid={accountUid} dialog={dialog} close={close} />)
}

// #171 (contracts/group-add-privacy.md §4): tdesktop's ChatInviteForbidden box (boxes/peers/add_participants_box.cpp:1121-,
// its send :692-735) — the people a create or an add left out by their own rule, named, and «초대 링크 보내기» sending each
// the group's link in a 1:1 (main: the owner's link that neither ends nor runs out, else a new one). Not the owner: no
// button, «초대 링크는 방장만 보낼 수 있어요.» (lng_via_link_cant, :461-470). The blocked are not here (a toast counts them).
function GroupInviteLinkBox({ accountUid, chatId, owner, people, close }: { accountUid: string; chatId: string; owner: boolean; people: string[]; close(): void }) {
  const contacts = useContactList()
  const byId = useMemo(() => new Map(contacts.items.map(item => [item.uid, item])), [contacts.items])
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  // One operation for the box: pressed again after a failure, the queue knows what it already holds (share-text-known).
  const operation = useRef(crypto.randomUUID()), messageIds = useRef(people.map(() => crypto.randomUUID()))
  async function send(): Promise<void> {
    if (busy) return
    setBusy(true); setError('')
    try {
      const { sent } = await trackWrite(window.morse.sendGroupInviteLinks(accountUid, { id: operation.current, chatId, people: people.map((uid, index) => ({ uid, messageId: messageIds.current[index]! })) }))
      close()
      controller.toast(tr('{0}명에게 초대 링크를 보냈어요.', [sent]))
    } catch (reason) { setError(errorText(reason, tr('초대 링크를 보내지 못했어요.'))); setBusy(false) }
  }
  return <Box title={tr('초대 링크 보내기')} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{owner ? tr('건너뛰기') : tr('닫기')}</button>
    {owner && <button className="button flat" disabled={busy} onClick={() => { void send() }}>{busy && <Spinner size={14} />}{tr('초대 링크 보내기')}</button>}
  </>}>
    <p className="box-note">{tr('{0}명은 설정 때문에 그룹에 바로 추가할 수 없어요. 초대 링크를 받으면 직접 들어올 수 있어요.', [people.length])}</p>
    <AvatarScope accountUid={accountUid} enabled surface="contacts">
      <div className="peer-list">{people.map(uid => {
        const contact = byId.get(uid)
        return <div key={uid} className="peer-row">
          {contact && <ContactAvatar contact={contact} />}
          <span className="peer-row-text"><span className="ellipsis">{contact?.displayName ?? tr('선택한 사용자')}</span></span>
        </div>
      })}</div>
    </AvatarScope>
    {!owner && <p className="box-note">{tr('초대 링크는 방장만 보낼 수 있어요.')}</p>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showGroupInviteLinkBox(accountUid: string, chatId: string, owner: boolean, people: string[]): void {
  controller.showLayer(close => <GroupInviteLinkBox accountUid={accountUid} chatId={chatId} owner={owner} people={people} close={close} />)
}
