// #626 (contracts/626-inquiry-block.md §3 · §4): the people a channel takes no more messages from — channels/{channel}/inquiryBans/{person} {uid, at}, which its
// owner alone reads and writes. The person is not told; the channel, its posts and its discussion stay as they were for them.
import { identifier, object } from './validation'
import { tr } from './i18n'

export interface InquiryBan { uid: string; name: string }
export interface InquiryBanEdit { channelId: string; uid: string; on: boolean }
export function inquiryBanEdit(raw: unknown): InquiryBanEdit {
  const value = object(raw)
  if (Object.keys(value).some(key => key !== 'channelId' && key !== 'uid' && key !== 'on') || typeof value.on !== 'boolean') throw new Error(inquiryBanFailed(value.on !== false))
  return { channelId: identifier(value.channelId), uid: identifier(value.uid), on: value.on }
}
export const inquiryBanFailed = (on: boolean): string => on ? tr('사용자를 차단하지 못했습니다.') : tr('차단을 해제하지 못했습니다.')
