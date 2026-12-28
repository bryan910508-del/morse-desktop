import { useEffect, useState } from 'react'
import { Forward } from 'lucide-react'
import type { ChannelSummary } from '../../../shared/channels'
import { tr } from '../../../shared/i18n'
import { showChannelPostForwardBox } from '../boxes/channel-forward-box'

// #993 (contracts/993-share-channel-post.md §1): the arrow beside a post's heart and comments, for whoever is in the channel, on every post of it.
// Asked with each channel (`channelId`), so that what is turned on or off is seen without starting the app again; off until main has answered.
export function useSharesPosts(accountUid: string, channelId?: string): boolean {
  const [shares, setShares] = useState(false)
  useEffect(() => {
    let live = true
    void window.morse.channelPostShareOn(accountUid).then(on => { if (live) setShares(on) }, () => { if (live) setShares(false) })
    return () => { live = false }
  }, [accountUid, channelId])
  return shares
}

type Sharing = Pick<ChannelSummary, 'id' | 'status' | 'owned' | 'subscriptionListed' | 'restricted' | 'version'>
// Null where the post is not this account's to share: the switches are off, the channel is not one it is in, or the operator closed it.
export function postShare(shares: boolean, accountUid: string, channel: Sharing | null | undefined, post: { id: string; revision: string }): (() => void) | null {
  if (!shares || channel?.status !== 'ready' || channel.restricted || !channel.version || !(channel.owned || channel.subscriptionListed)) return null
  const { id: channelId, version: channelVersion } = channel
  return () => showChannelPostForwardBox(accountUid, { requestId: crypto.randomUUID(), channelId, channelVersion, post: { id: post.id, revision: post.revision } })
}

export function PostShareButton({ onShare, className, size }: { onShare: (() => void) | null; className: string; size: number }) {
  return onShare && <button type="button" className={className} aria-label={tr('전달')} title={tr('전달')} onClick={onShare}><Forward size={size} /></button>
}
