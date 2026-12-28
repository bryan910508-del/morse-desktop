// Backlog #118 (contracts/group-invite-link.md; server morse-group-invite.js): a group's invite links.
// - The owner's box (tdesktop boxes/peers/edit_peer_invite_links.cpp, ui/boxes/edit_invite_link.cpp EditInviteLinkBox): a
//   new link with its end, its number of uses and a name only the owner sees; the links, newest first, each copied or
//   revoked (revoking keeps whoever came in by it).
// - The box a link opens (api/api_chat_invite.cpp CheckChatInvite → ConfirmInviteBox → SubmitChatInvite): the group's
//   name, photo and members, then «들어가기»; a member already, or once joined, the room opens (:155-160).
import { useEffect, useState } from 'react'
import { Copy, Link2, QrCode, Users } from 'lucide-react'
import { groupInviteCustomUsage, groupInviteExpiries, groupInviteState, groupInviteTitleMax, groupInviteUsageMax, groupInviteUsageOptions, type GroupInviteLink, type GroupInvitePreview } from '../../../shared/group-invite'
import { tr } from '../../../shared/i18n'
import { controller } from '../app/ui'
import { dialogById, useDesktop } from '../app/store'
import { showLinkQrBox } from './profile-share-box'
import { copyText } from '../app/clipboard'
import { errorText, fullTime } from '../app/format'
import { Avatar } from '../ui/avatar'
import { Spinner } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'

const expiryLabel = (seconds: number): string => seconds === 3600 ? tr('1시간') : seconds === 86400 ? tr('1일') : seconds === 604800 ? tr('7일') : tr('기한 없음')
const usageLabel = (limit: number): string => limit ? tr('{0}명까지', [limit]) : tr('제한 없음')

function linkLine(link: GroupInviteLink, now: number): string {
  const state = groupInviteState(link, now)
  const joined = tr('{0}명 들어옴', [link.usedCount])
  if (state === 'revoked') return tr('{0} · 취소됨', [joined])
  if (state === 'expired') return tr('{0} · 만료됨', [joined])
  if (state === 'used-up') return tr('{0} · 횟수를 다 씀', [joined])
  const limit = link.usageLimit ? tr('{0}명까지', [link.usageLimit]) : tr('제한 없음')
  const ends = link.expiresAt === null ? tr('기한 없음') : tr('{0}까지', [fullTime(link.expiresAt)])
  return tr('{0} · {1} · {2}', [joined, limit, ends])
}

function GroupInviteLinksBox({ accountUid, chatId, close }: { accountUid: string; chatId: string; close(): void }) {
  // P2 gaps-15 ★4: the group's name and photo for a link's QR box.
  const group = useDesktop(state => dialogById(state, chatId))
  const [links, setLinks] = useState<GroupInviteLink[] | null>(null), [error, setError] = useState('')
  // P2 gaps-64 = gaps-49 3-2 (edit_invite_link.cpp:143 · :460-470): a new link starts with no end.
  const [expires, setExpires] = useState(0), [usage, setUsage] = useState(0), [customUsage, setCustomUsage] = useState(false), [title, setTitle] = useState(''), [busy, setBusy] = useState(false)
  async function load(): Promise<void> {
    try { setLinks(await window.morse.listGroupInvites(accountUid, chatId)); setError('') }
    catch (reason) { setError(errorText(reason, tr('초대 링크를 불러오지 못했어요.'))) }
  }
  useEffect(() => { void load() }, [accountUid, chatId]) // eslint-disable-line react-hooks/exhaustive-deps
  async function create(): Promise<void> {
    if (busy) return
    setBusy(true); setError('')
    try {
      const made = await window.morse.createGroupInvite(accountUid, { chatId, expiresInSeconds: expires, usageLimit: usage, title: title.trim() })
      setTitle('')
      controller.toast(copyText(made.url) ? tr('초대 링크를 만들고 복사했습니다.') : tr('초대 링크를 만들었습니다.'), 'default')
      await load()
    } catch (reason) { setError(errorText(reason, tr('초대 링크를 만들지 못했습니다.'))) }
    finally { setBusy(false) }
  }
  async function revoke(link: GroupInviteLink): Promise<void> {
    if (!await confirmBox({ title: tr('링크 취소'), text: tr('이 링크로는 더 들어올 수 없어요. 이미 들어온 사람은 그대로예요.'), confirm: tr('링크 취소'), danger: true })) return
    try { await window.morse.revokeGroupInvite(accountUid, link.token); await load() }
    catch (reason) { setError(errorText(reason, tr('링크를 취소하지 못했어요.'))) }
  }
  const now = Date.now()
  const live = links?.filter(link => groupInviteState(link, now) === 'live') ?? [], ended = links?.filter(link => groupInviteState(link, now) !== 'live') ?? []
  const row = (link: GroupInviteLink) => <div key={link.token} className="group-invite-row">
    <Link2 size={18} />
    <span className="group-invite-text"><strong className="ellipsis selectable">{link.title || link.url}</strong><small>{linkLine(link, now)}</small></span>
    {groupInviteState(link, now) === 'live' && <span className="group-invite-actions">
      <button type="button" className="button secondary group-invite-copy" onClick={() => controller.toast(copyText(link.url) ? tr('초대 링크를 복사했습니다.') : tr('초대 링크를 복사하지 못했습니다.'), 'default')}><Copy size={16} />{tr('복사')}</button>
      {/* P2 gaps-15 ★4 (edit_peer_invite_links.cpp:591-596): the link as a QR code, beside its copy. */}
      <button type="button" className="button secondary" aria-label={tr('QR 코드')} title={tr('QR 코드')} onClick={() => showLinkQrBox(group?.title ?? '', link.url, group?.avatar?.status === 'ready' ? group.avatar.url : null, 'group')}><QrCode size={16} /></button>
      <button type="button" className="button secondary danger" onClick={() => { void revoke(link) }}>{tr('링크 취소')}</button>
    </span>}
  </div>
  return <Box title={tr('초대 링크')} width={460} onClose={close} className="group-invite-box">
    <p className="box-note">{tr('링크를 받은 사람은 그룹 이름과 사진, 멤버 수를 먼저 보고 들어올 수 있어요.')}</p>
    <div className="section-label">{tr('새 링크')}</div>
    <div className="group-invite-form">
      <input value={title} maxLength={groupInviteTitleMax} placeholder={tr('이름 (나에게만 보여요)')} aria-label={tr('링크 이름')} onChange={event => setTitle(event.target.value)} />
      <label>{tr('유효 기간')}<select value={expires} onChange={event => setExpires(Number(event.target.value))}>{groupInviteExpiries.map(seconds => <option key={seconds} value={seconds}>{expiryLabel(seconds)}</option>)}</select></label>
      {/* P2 gaps-15 #11 (edit_invite_link.cpp:318-327): the list ends with «직접 입력», a number from 1 to the server's most. */}
      <label>{tr('들어올 수 있는 사람 수')}<select value={customUsage ? -1 : usage} onChange={event => { const value = Number(event.target.value); setCustomUsage(value === -1); setUsage(value === -1 ? Math.max(1, usage) : value) }}>
        {groupInviteUsageOptions.map(limit => <option key={limit} value={limit}>{usageLabel(limit)}</option>)}<option value={-1}>{tr('직접 입력')}</option></select></label>
      {customUsage && <input type="number" min={1} max={groupInviteUsageMax} step={1} value={usage} aria-label={tr('들어올 수 있는 사람 수')} onChange={event => setUsage(groupInviteCustomUsage(event.target.value))} />}
      <button type="button" className="button primary" disabled={busy} onClick={() => { void create() }}>{busy ? <Spinner size={14} /> : <Link2 size={16} />}{tr('링크 만들기')}</button>
    </div>
    {links === null && !error ? <Spinner size={20} /> : <>
      {live.length > 0 && <><div className="section-label">{tr('쓸 수 있는 링크')}</div>{live.map(row)}</>}
      {ended.length > 0 && <><div className="section-label">{tr('끝난 링크')}</div>{ended.map(row)}</>}
      {links?.length === 0 && <p className="box-note">{tr('아직 만든 링크가 없어요.')}</p>}
    </>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showGroupInviteLinksBox(accountUid: string, chatId: string): void {
  controller.showLayer(close => <GroupInviteLinksBox accountUid={accountUid} chatId={chatId} close={close} />)
}

function GroupInviteJoinBox({ accountUid, token, close }: { accountUid: string; token: string; close(): void }) {
  const [preview, setPreview] = useState<GroupInvitePreview | null>(null), [error, setError] = useState(''), [joining, setJoining] = useState(false)
  useEffect(() => {
    let live = true
    // P2 gaps-73 L3 (api_chat_invite.cpp:728-734): a group this account is in opens at once.
    void window.morse.checkGroupInvite(accountUid, token).then(value => {
      if (!live) return
      if (value.alreadyMember && value.chatId) { close(); controller.openChat(value.chatId); return }
      setPreview(value)
    }, reason => { if (live) setError(errorText(reason, tr('초대 링크를 열지 못했습니다.'))) })
    return () => { live = false }
  }, [accountUid, token])
  async function join(): Promise<void> {
    if (joining || !preview) return
    if (preview.alreadyMember && preview.chatId) { close(); controller.openChat(preview.chatId); return }
    setJoining(true); setError('')
    try { const joined = await window.morse.joinGroupInvite(accountUid, token); close(); controller.openChat(joined.chatId) }
    catch (reason) { setError(errorText(reason, tr('그룹에 들어가지 못했어요.'))) }
    finally { setJoining(false) }
  }
  return <Box title={tr('그룹 초대')} width={360} onClose={close} className="group-invite-join"
    buttons={<>
      <button type="button" className="button secondary" onClick={close}>{tr('닫기')}</button>
      {preview && <button type="button" className="button primary" disabled={joining} onClick={() => { void join() }}>{joining ? <Spinner size={14} /> : null}{preview.alreadyMember ? tr('그룹 열기') : tr('들어가기')}</button>}
    </>}>
    {!preview && !error && <Spinner size={22} />}
    {preview && <div className="group-invite-preview">
      <Avatar name={preview.name || tr('그룹')} url={preview.photoURL} size={72} />
      <strong className="selectable">{preview.name || tr('이름 없는 그룹')}</strong>
      <span><Users size={14} />{tr('멤버 {0}명', [preview.memberCount])}</span>
      {preview.alreadyMember && <p className="box-note">{tr('이미 이 그룹에 있어요.')}</p>}
    </div>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showGroupInviteJoinBox(accountUid: string, token: string): void {
  controller.showLayer(close => <GroupInviteJoinBox accountUid={accountUid} token={token} close={close} />)
}
