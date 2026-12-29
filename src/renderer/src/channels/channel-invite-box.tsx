import { useEffect, useRef, useState } from 'react'
import { Copy, Link as LinkIcon, QrCode } from 'lucide-react'
import { tr } from '../../../shared/i18n'
import { copyText } from '../app/clipboard'
import { errorText } from '../app/format'
import { controller } from '../app/ui'
import { showLinkQrBox } from '../boxes/profile-share-box'
import { Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { JoinWay } from './join-way'

export interface InvitingChannel { id: string; name: string; photo: string | null; asks: boolean }
// #1214: a private channel has no address for anyone, so its owner had nothing to share here. A link of its own, as the phones make one: a new
// one each time. #1215: with channel_invite_approval on, how this one lets people in is chosen first, starting from the channel's own way; with it
// off there is nothing to choose, and the link is made at once. Not known is neither: such a link might let in who was to be asked about.
function ChannelInviteBox({ accountUid, channel, close }: { accountUid: string; channel: InvitingChannel; close(): void }) {
  const [choosing, setChoosing] = useState(false), [asks, setAsks] = useState(channel.asks)
  const [url, setUrl] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const live = useRef(true), begun = useRef(false)
  const make = async (): Promise<void> => {
    if (busy) return
    setBusy(true); setError('')
    try {
      if (!choosing && await window.morse.channelInviteApproval(accountUid)) { if (live.current) setChoosing(true); return }
      if (!live.current) return
      const made = await window.morse.makeChannelInvite(accountUid, { channelId: channel.id, asksOwner: choosing && asks })
      if (!live.current) return
      setUrl(made); controller.toast(copyText(made) ? tr('초대 링크를 만들고 복사했습니다.') : tr('초대 링크를 만들었습니다.'))
    } catch (reason) { if (live.current) setError(errorText(reason, tr('초대 링크를 만들지 못했습니다.'))) }
    finally { if (live.current) setBusy(false) }
  }
  useEffect(() => {
    live.current = true
    if (!begun.current) { begun.current = true; void make() }
    return () => { live.current = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return <Box title={tr('초대 링크 만들기')} width={400} onClose={close} className="invite-box" buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    {url ? <>
      {/* A link made says for good what it does: the choice is of the next one, so it is not left beside it. */}
      <p className="box-note">{choosing && asks ? tr('링크를 누르면 구독 요청이 와요. 내가 승인해야 구독돼요.') : tr('링크를 누른 사람은 바로 채널을 구독해요.')}</p>
      <div className="invite-link-card">
        <span className="selectable ellipsis">{url}</span>
        <button type="button" className="icon-button small" aria-label={tr('링크 복사')} title={tr('링크 복사')} onClick={() => controller.toast(copyText(url) ? tr('초대 링크를 복사했습니다.') : tr('초대 링크를 복사하지 못했습니다.'))}><Copy size={16} /></button>
        <button type="button" className="icon-button small" aria-label={tr('QR 코드')} title={tr('QR 코드')} onClick={() => showLinkQrBox(channel.name, url, channel.photo)}><QrCode size={16} /></button>
      </div>
    </> : !choosing && !error ? <div className="empty-state"><Spinner size={22} /></div> : <>
      {choosing && <JoinWay name="invite-join" link asks={asks} disabled={busy} onChange={setAsks} />}
      <button type="button" className="button primary block" disabled={busy} onClick={() => { void make() }}>{busy ? <Spinner size={14} /> : <LinkIcon size={16} />}{tr('링크 만들기')}</button>
    </>}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}
export function showChannelInviteBox(accountUid: string, channel: InvitingChannel): void {
  controller.showLayer(close => <ChannelInviteBox accountUid={accountUid} channel={channel} close={close} />)
}
