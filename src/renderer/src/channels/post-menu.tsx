import { EyeOff, Flag, LogOut } from 'lucide-react'
import { tr } from '../../../shared/i18n'
import { trackWrite } from '../app/drafts'
import { errorText } from '../app/format'
import { desktop } from '../app/store'
import { controller, ui } from '../app/ui'
import { showReportBox } from '../boxes/report-box'
import { confirmBox } from '../ui/layers'
import type { MenuEntry } from '../ui/popup-menu'
import { leaveOutcome, pressed } from '../app/channel-outcome'
import { hidePost } from './hide-post'
import { channelPostMenuRows } from './post-menu-rows'

// «구독 취소» with its confirm box, from the channel's info and from a post's menu (#451); one name on the three apps (#1090).
export async function leaveChannel(accountUid: string, channelId: string, name: string): Promise<void> {
  // #798: leaving takes the account out of the discussion too, and coming back to a channel that is not public waits for its owner, or for an invite link
  // (joinNeedsApproval in the server's channelMembership). Said only of a channel known to be so.
  const channel = desktop.value?.channels?.items.find(entry => entry.id === channelId)
  const closed = channel?.type === 'private' || channel?.type === 'invite' || channel?.access?.joinPolicy.value === 'approval'
  if (!await confirmBox({ title: tr('{0} 채널 구독을 취소할까요?', [name]), text: tr('새 게시물이 오지 않고, 채널 토론방에서도 나가요.') + (closed ? '\n' + tr('다시 들어오려면 초대 링크나 채널 소유자의 승인이 필요해요.') : ''), confirm: tr('구독 취소'), danger: true })) return
  const unknown = pressed(accountUid, channelId)
  try {
    const result = await trackWrite(window.morse.leaveChannel(accountUid, channelId))
    if (result === 'done' || result === 'gone') { controller.toast(result === 'done' ? tr('구독을 취소했습니다.') : tr('이미 없어졌거나 나간 채널이에요.')); if (ui().channelId === channelId) controller.closeChat() }
    else { controller.toast(tr('구독 취소 결과를 확인하고 있습니다. 잠시 후 채널 목록을 확인해 주세요.')); void unknown(leaveOutcome(accountUid, channelId)) }
  } catch (reason) { controller.toast(errorText(reason, tr('구독을 취소하지 못했습니다.')), 'error') }
}

// #451 §3: the same rows wherever a post has its menu — the first list, the enlarged picture, the channel's screen, a channel's preview.
export function postSafetyItems(accountUid: string, channel: { id: string; name: string }, post: { id: string; own?: boolean }, firstList = false): MenuEntry[] {
  const item = desktop.value?.channels?.items.find(entry => entry.id === channel.id)
  const rows = channelPostMenuRows({ own: post.own === true, owned: item?.owned === true, subscribed: item?.status === 'ready' && !item.owned, firstList })
  return rows.map(row => row === 'hide' ? { label: tr('이 게시물 숨기기'), icon: <EyeOff size={18} />, onSelect: () => hidePost(accountUid, channel.id, post.id) }
    : row === 'unsubscribe' ? { label: tr('구독 취소'), icon: <LogOut size={18} />, onSelect: () => { void leaveChannel(accountUid, channel.id, channel.name) } }
      : { label: tr('신고'), icon: <Flag size={18} />, danger: true, onSelect: () => showReportBox(accountUid, { type: 'post', targetId: post.id, channelId: channel.id }, tr('신고')) })
}
