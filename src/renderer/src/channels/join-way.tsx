import { useEffect, useState } from 'react'
import { tr } from '../../../shared/i18n'

// #1215 (contracts/1215-channel-manage.md §1): how people join a channel — at once, or once its owner says yes. The same two where a channel is made,
// where it is changed and for one invite link, and only with channel_invite_approval on: null until that is known, or while it cannot be read.
export function useJoinWays(accountUid: string): boolean | null {
  const [on, setOn] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    setOn(null)
    void window.morse.channelInviteApproval(accountUid).then(value => { if (live) setOn(value === true) }, () => {})
    return () => { live = false }
  }, [accountUid])
  return on
}
export function JoinWay({ name, asks, link = false, disabled, onChange }: { name: string; asks: boolean; link?: boolean; disabled: boolean; onChange(asks: boolean): void }) {
  const ways: [boolean, string, string][] = [
    [false, tr('바로 구독'), link ? tr('링크를 누른 사람은 바로 채널을 구독해요.') : tr('누르면 바로 채널을 구독해요.')],
    [true, tr('승인 후 구독'), link ? tr('링크를 누르면 구독 요청이 와요. 내가 승인해야 구독돼요.') : tr('구독 요청이 와요. 내가 승인해야 구독돼요.')]]
  return <>{ways.map(([value, label, detail]) => <label key={label} className="settings-radio">
    <input type="radio" name={name} checked={asks === value} disabled={disabled} onChange={() => onChange(value)} /><span>{label}<small>{detail}</small></span>
  </label>)}</>
}
