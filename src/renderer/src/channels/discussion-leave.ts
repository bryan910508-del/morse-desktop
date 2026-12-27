import type { ChannelDiscussionNavigation } from '../../../shared/channel-discussion-navigation'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { confirmBox } from '../ui/layers'
import { tr } from '../../../shared/i18n'

// Leaves only the discussion group; the channel subscription and ownership stay. Shared by the
// channel info panel and the chat list, where deleting a discussion room leaves it the way iOS does.
export async function leaveDiscussionRoom(accountUid: string, selection: ChannelDiscussionNavigation): Promise<void> {
  try {
    const target = await window.morse.resolveDiscussionDeparture(accountUid, selection)
    const work = await window.morse.discussionLeaveWork(accountUid, selection).catch(() => null)
    const waiting = work ? work.outgoing + work.actions : 0
    // B591: the same title and two texts as iOS and Android (contract ⑥) — the owner keeps the channel and comes back
    // by opening the room again; no line for an owner who is the room's only member. This device's own lines follow.
    const text = [
      target.owner ? tr('채팅 목록에서 사라지고 새 댓글 알림도 오지 않아요. 채널과 관리 권한은 그대로이고, 채널에서 토론방을 열면 다시 들어와요.')
        : tr('채팅 목록에서 사라지고, 새 댓글과 채널의 새 게시물 알림이 오지 않아요. 채널 구독은 그대로이고, 채널에서 토론방을 열면 다시 들어올 수 있어요.'),
      waiting ? tr('이 토론방에 보내지 않은 메시지 작업 {0}건이 남아 있습니다.', [waiting]) : '',
      work?.selectedAttachment ? tr('선택 중인 첨부가 있으면 먼저 보내거나 취소해야 합니다.') : ''
    ].filter(Boolean).join(' ')
    if (!await confirmBox({ title: tr('채널 토론방에서 나갈까요?'), text, confirm: tr('나가기', [], 'channel'), danger: true })) return
    const result = await trackWrite(window.morse.leaveGroup(accountUid, { id: crypto.randomUUID(), ...target }))
    controller.toast(result === 'done' ? tr('토론방에서 나갔습니다.') : tr('나가기 결과를 아직 확인하지 못했습니다. 잠시 후 대화 목록을 확인해 주세요.'))
  } catch (reason) { controller.toast(errorText(reason, tr('토론방에서 나가지 못했습니다.')), 'error') }
}
