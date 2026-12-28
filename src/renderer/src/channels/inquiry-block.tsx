// #626 (contracts/626-inquiry-block.md §4 · §11 ㉦ ㉧, the words the user chose 12-28): a channel's owner blocks a person who writes to the channel. It is the
// channel's own block: what they send to this channel comes no more and they are not told; posts, comments and the discussion stay open to them.
import { useEffect, useState } from 'react'
import { tr } from '../../../shared/i18n'
import type { InquiryBan } from '../../../shared/inquiry-bans'
import { blockedUidsNow, setBlocked, useBlockedUids } from '../app/blocked-users'
import { trackWrite } from '../app/drafts'
import { errorText } from '../app/format'
import { controller } from '../app/ui'
import { Spinner } from '../ui/controls'
import { Box, confirmBox } from '../ui/layers'
import { UserAvatar } from '../ui/user-avatar'

export interface InquiryPerson { channelId: string; uid: string; name: string }

export function useInquiryBlockOn(accountUid: string, asked: boolean): boolean {
  const [on, setOn] = useState(false)
  useEffect(() => {
    let alive = true
    setOn(false)
    if (asked) void window.morse.inquiryBlockOn(accountUid).then(next => { if (alive) setOn(next === true) }, () => {})
    return () => { alive = false }
  }, [accountUid, asked])
  return on
}
// Whether what this person writes to the channel does not come: blocked by the channel, or by this account in their 1:1 (the server asks both).
// Null while blocking from the channel is not offered: for everyone but its owner, and while the switch is off.
export function useInquiryBlocked(accountUid: string, thread: { role: string; peerUid: string; banned?: boolean } | null): boolean | null {
  const uids = useBlockedUids(accountUid)
  return thread?.role !== 'owner' || !thread.peerUid || thread.banned === undefined ? null : thread.banned || (uids?.includes(thread.peerUid) ?? false)
}
export async function blockInquiryPerson(accountUid: string, { channelId, uid, name }: InquiryPerson): Promise<void> {
  if (!await confirmBox({ title: tr('{0}님을 차단할까요?', [name]), text: tr('{0}님이 이 채널로 보내는 메시지가 더 이상 오지 않아요. 상대에게는 알리지 않아요.', [name]), confirm: tr('차단하기'), danger: true })) return
  try { await trackWrite(window.morse.setInquiryBan(accountUid, { channelId, uid, on: true })); controller.toast(tr('차단했습니다.')) }
  catch (reason) { controller.toast(errorText(reason, tr('사용자를 차단하지 못했습니다.')), 'error') }
}
// ㉦: with the person blocked in the 1:1 as well, their messages would still not come, so both are undone after one question; else nothing is asked.
// False: the person said no, or it was not done.
export async function unblockInquiryPerson(accountUid: string, { channelId, uid, name }: InquiryPerson): Promise<boolean> {
  const own = blockedUidsNow(accountUid)?.includes(uid) ?? false
  if (own && !await confirmBox({ title: tr('{0}님의 차단을 해제할까요?', [name]), text: tr('다시 메시지를 주고받을 수 있어요.'), confirm: tr('차단 해제') })) return false
  try {
    await trackWrite(window.morse.setInquiryBan(accountUid, { channelId, uid, on: false }))
    if (own) await setBlocked(accountUid, { uid, userId: '', displayName: name }, false)
    controller.toast(tr('차단을 해제했습니다.')); return true
  } catch (reason) { controller.toast(errorText(reason, tr('차단을 해제하지 못했습니다.')), 'error'); return false }
}
// In the field's place, as a 1:1's (history/compose.tsx).
export function InquiryUnblockBar({ accountUid, person }: { accountUid: string; person: InquiryPerson }) {
  const [busy, setBusy] = useState(false)
  return <button type="button" className="compose-unblock" disabled={busy} onClick={() => { setBusy(true); void unblockInquiryPerson(accountUid, person).finally(() => setBusy(false)) }}>{tr('차단 해제')}</button>
}

// Who the channel blocked, the last one first: a room deleted meanwhile leaves its person here to be let write again.
function InquiryBansBox({ accountUid, channelId, close }: { accountUid: string; channelId: string; close(): void }) {
  const [people, setPeople] = useState<InquiryBan[] | null>(null), [error, setError] = useState(''), [asked, setAsked] = useState(0), [busy, setBusy] = useState<readonly string[]>([])
  useEffect(() => {
    let alive = true
    setError('')
    void window.morse.inquiryBans(accountUid, channelId).then(rows => { if (alive) setPeople(rows) }, reason => { if (alive) setError(errorText(reason, tr('목록을 불러오지 못했습니다.'))) })
    return () => { alive = false }
  }, [accountUid, channelId, asked])
  async function unblock(uid: string, name: string): Promise<void> {
    if (busy.includes(uid)) return
    setBusy(all => [...all, uid])
    if (await unblockInquiryPerson(accountUid, { channelId, uid, name })) setPeople(all => all?.filter(each => each.uid !== uid) ?? null)
    setBusy(all => all.filter(each => each !== uid))
  }
  return <Box title={tr('차단한 사람')} width={400} onClose={close}>
    {error ? <div className="empty-state">{error}<button type="button" className="button secondary" onClick={() => setAsked(count => count + 1)}>{tr('다시 시도')}</button></div>
      : !people ? <div className="empty-state"><Spinner size={22} /></div>
      : !people.length ? <div className="empty-state">{tr('차단한 사람이 없어요')}</div>
      : <div className="peer-list tall">{people.map(person => {
        const name = person.name || tr('알 수 없는 사용자'), waiting = busy.includes(person.uid)
        return <div key={person.uid} className="peer-row">
          <UserAvatar uid={person.uid} name={name} size={42} />
          <span className="peer-row-text"><strong className="ellipsis">{name}</strong></span>
          <button type="button" className="button flat" aria-label={`${name}, ${tr('차단 해제')}`} disabled={waiting} onClick={() => { void unblock(person.uid, name) }}>{waiting ? <Spinner size={14} /> : tr('차단 해제')}</button>
        </div>
      })}</div>}
  </Box>
}
export function showInquiryBansBox(accountUid: string, channelId: string): void {
  controller.showLayer(close => <InquiryBansBox accountUid={accountUid} channelId={channelId} close={close} />)
}
