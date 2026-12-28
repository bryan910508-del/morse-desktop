import { tr } from '../../../shared/i18n'
import type { ChannelStanding } from '../../../shared/channel-membership-info'
import { desktop } from './store'
import { controller, ui } from './ui'
import { follow, type Ending, type UnknownRequest } from './unknown-outcome'

// #840: joining, leaving and deleting a channel, and deleting an inquiry, keep no record of their own: one whose answer never came is looked for here,
// for as long as the app runs. The next one pressed about the same thing takes its place — what the server shows then is that one's doing.
const latest = new Map<string, symbol>()
export function pressed(accountUid: string, id: string): (request: UnknownRequest, wait?: (ms: number) => Promise<void>) => Promise<void> {
  const key = `${accountUid}\n${id}`, mark = Symbol(id)
  latest.set(key, mark)
  const current = (): boolean => latest.get(key) === mark
  return (request, wait) => follow(accountUid, `${key}\n${crypto.randomUUID()}`, {
    look: async () => { if (!current()) return 'closed'; const ending = await request.look(); return current() ? ending : 'closed' },
    ended: async ending => { if (current()) latest.delete(key); await request.ended(ending) } }, wait)
}
const standing = (accountUid: string, channelId: string): Promise<ChannelStanding | null> => window.morse.channelStanding(accountUid, channelId)
const failed = (text: string): void => controller.toast(text, 'error')

// atOnce: no approval stands between this press and the channel, so a request seen waiting is an older one and tells nothing (channel-membership.ts join).
export function joinOutcome(accountUid: string, channelId: string, atOnce: boolean): UnknownRequest {
  let waiting = false
  return { look: async () => { const now = await standing(accountUid, channelId); waiting = now === 'pending'
    return now === 'joined' ? 'done' : now === 'pending' ? (atOnce ? null : 'done') : now ? 'not' : null },
    ended: async ending => { if (ending === 'not') failed(tr('채널을 구독하지 못했어요. 연결을 확인하고 다시 시도해 주세요.'))
      else controller.toast(waiting ? tr('구독 요청을 보냈어요. 채널 소유자 승인 후 입장됩니다.') : tr('채널을 구독했습니다.')) } }
}
export function leaveOutcome(accountUid: string, channelId: string): UnknownRequest {
  return { look: async () => { const now = await standing(accountUid, channelId); return now === 'joined' ? 'not' : now ? 'done' : null },
    ended: async ending => { if (ending === 'not') { failed(tr('구독을 취소하지 못했습니다. 잠시 후 다시 시도해 주세요.')); return }
      controller.toast(tr('구독을 취소했습니다.')); if (ui().channelId === channelId) controller.closeChat(true) } }
}
export function deleteOutcome(accountUid: string, channelId: string, after: () => void): UnknownRequest {
  return { look: async () => { const now = await standing(accountUid, channelId); return now === 'gone' ? 'done' : now ? 'not' : null },
    ended: async ending => { if (ending === 'not') failed(tr('채널을 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.')); else { controller.toast(tr('채널을 삭제했습니다.')); after() } } }
}
// The server is asked for a room the lists do not show; one they still show is there — not deleted, unless this device is still at it. #867: one that stays for a
// message sent after the deletion was pressed is told of by that message, not here.
export function inquiryDeleteOutcome(accountUid: string, inquiryId: string, after: () => void): UnknownRequest {
  return { look: async (): Promise<Ending | 'closed' | null> => {
    const answer = await window.morse.goneInquiries(accountUid, [inquiryId])
    if (answer.stayed?.includes(inquiryId)) return 'closed'
    return answer.gone.includes(inquiryId) ? 'done' : answer.answered && !answer.waiting?.includes(inquiryId) && desktop.value?.inquiryRows?.some(row => row.inquiryId === inquiryId) ? 'not' : null
  }, ended: async ending => { if (ending === 'not') failed(tr('문의를 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.')); else { after(); controller.toast(tr('문의를 삭제했습니다.')) } } }
}
