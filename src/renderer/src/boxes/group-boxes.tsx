import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Camera, Timer } from 'lucide-react'
import type { DialogSummary } from '../../../shared/model'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Spinner, TextField } from '../ui/controls'
import { Box } from '../ui/layers'
import { PeerPicker } from './peer-picker'
import { tr } from '../../../shared/i18n'
import { clampChatTitle, maxChatTitle } from '../../../shared/chat-title'
import { defaultMemberLimits, groupRoomLeft } from '../../../shared/member-limits'
import { newGroupAutoDeleteChoices } from '../../../shared/group-create'
import { autoDeleteOptions } from '../../../shared/chat-auto-delete'
import { uploadNewGroupPhoto } from '../app/photos'
import { cropPhoto } from './photo-crop-box'
import { pictureURL } from '../channels/channel-post-video'
import { popupMenu, pointFor } from '../ui/popup-menu'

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
function CreateGroupBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const [step, setStep] = useState<'members' | 'name'>('members')
  const [selected, setSelected] = useState<string[]>([])
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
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
      const { result, missing } = await trackWrite(window.morse.createGroup(accountUid, { chatId, name, participantUids: selected, ...(autoDelete !== undefined ? { autoDeleteSeconds: autoDelete } : {}) }))
      sent.current = true
      close()
      // Review 11-30 18:0x ③: 'done' (made, not yet listed) uploads the chosen photo too — ChatCreateDone always does (:100-104).
      if (photo && (result === 'listed' || result === 'done')) void uploadNewGroupPhoto(accountUid, chatId, photo, result === 'listed' ? 5000 : 60000)
      else if (photo) { photo.bytes.fill(0); void window.morse.releaseBackgroundPhoto(photo.id).catch(() => {}) }
      // B109: main answers 'listed' once the batch carrying the new group has gone to the window — it is opened at once.
      if (result === 'listed') controller.openChat(chatId)
      else if (result === 'done') controller.toast(tr('그룹을 만들었습니다. 잠시 후 대화 목록을 확인해 주세요.'))
      else controller.toast(tr('그룹 생성 결과를 아직 확인하지 못했습니다. 잠시 후 대화 목록을 확인해 주세요.'))
      // Review 11-30 19:3x ③: those the server left out (blocked either way) — Telegram's ChatInviteForbidden.
      if (missing.length) controller.toast(tr('{0}명은 이 그룹에 추가할 수 없었어요.', [missing.length]))
    } catch (reason) { setError(errorText(reason, tr('그룹을 만들지 못했습니다.'))); setBusy(false) }
  }
  if (step === 'members') return <Box title={<>{tr('새 그룹')}{' '}<small className="box-title-count">{selected.length} / {max}</small></>} width={400} buttons={<>
    <button className="button flat" onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={!selected.length} onClick={() => setStep('name')}>{tr('다음')}</button>
  </>}>
    <PeerPicker accountUid={accountUid} selected={selected} exclude={self} max={max} onToggle={uid => setSelected(list => toggle(list, uid))} />
  </Box>
  return <Box title={<span className="box-title-back"><button className="icon-button small" aria-label={tr('참여자 선택으로')} disabled={busy} onClick={() => setStep('members')}><ArrowLeft size={18} /></button>{tr('새 그룹')}</span>} width={400} buttons={<>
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
    <p className="box-note">{tr('참여자 {0}명과 함께 그룹을 만듭니다.', [selected.length])}</p>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showCreateGroupBox(accountUid: string): void {
  controller.showLayer(close => <CreateGroupBox accountUid={accountUid} close={close} />)
}

function AddMembersBox({ accountUid, dialog, close }: { accountUid: string; dialog: DialogSummary; close(): void }) {
  const [selected, setSelected] = useState<string[]>([])
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const exclude = useMemo(() => new Set(dialog.participantUids), [dialog.participantUids])
  // A group holds at most its cap (app_config/limits, 100 by default); one request adds 1–99 (groupMembersRequest).
  const max = groupRoomLeft(useGroupMembersMax(accountUid), dialog.participantUids.length)
  async function submit(): Promise<void> {
    if (busy || !selected.length) return
    setBusy(true); setError('')
    try {
      const { result, missing } = await trackWrite(window.morse.addGroupMembers(accountUid, { id: crypto.randomUUID(), chatId: dialog.id, version: dialog.version, title: dialog.title, addUids: selected }))
      close()
      if (result !== 'done' || missing.length < selected.length) controller.toast(result === 'done' ? tr('{0}명을 그룹에 추가했습니다.', [selected.length - missing.length]) : tr('참여자 추가 결과를 아직 확인하지 못했습니다. 잠시 후 참여자 목록을 확인해 주세요.'))
      if (missing.length) controller.toast(tr('{0}명은 이 그룹에 추가할 수 없었어요.', [missing.length]))
    } catch (reason) { setError(errorText(reason, tr('참여자를 추가하지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={<>{tr('참여자 추가')}{' '}<small className="box-title-count">{selected.length} / {max}</small></>} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !selected.length} onClick={() => { void submit() }}>{busy && <Spinner size={14} />}{tr('추가')}</button>
  </>}>
    <PeerPicker accountUid={accountUid} selected={selected} exclude={exclude} max={max} disabled={busy} onToggle={uid => setSelected(list => toggle(list, uid))} />
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showAddMembersBox(accountUid: string, dialog: DialogSummary): void {
  controller.showLayer(close => <AddMembersBox accountUid={accountUid} dialog={dialog} close={close} />)
}
