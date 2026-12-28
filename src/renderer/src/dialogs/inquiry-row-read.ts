import { ownedChannelDiscussion, type InquiryRow } from '../../../shared/channel-inquiries'
import type { DialogSummary } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { trackWrite } from '../app/drafts'
import { errorText } from '../app/format'
import { controller } from '../app/ui'
import { dialogFlags, setUnread } from './dialog-overrides'

export async function readInquiryRow(accountUid: string, rowId: string): Promise<void> {
  try { await trackWrite(window.morse.readInquiryRow(accountUid, rowId)) }
  catch (reason) { controller.toast(errorText(reason, tr('읽음 요청과 연결 상태를 확인해 주세요.')), 'error') }
}

// #876: my own channel's row counts its discussion room with its inquiries (foldOwnedDiscussions), so reading the row reads that
// room too — else the number stays after «읽음으로 표시». `rows` are the inquiry rows before the fold: what of the count is theirs.
export async function readShownInquiryRow(accountUid: string, row: InquiryRow, rows: readonly InquiryRow[], dialogs: readonly DialogSummary[]): Promise<void> {
  const room = row.kind === 'ownerFolder' ? dialogs.find(dialog => !dialog.archived && ownedChannelDiscussion(dialog, accountUid) === row.channelId) : undefined
  const flags = room && dialogFlags(accountUid, room)
  await Promise.all([
    room && flags && (flags.unread > 0 || flags.marked) ? setUnread(accountUid, room, false) : undefined,
    (rows.find(item => item.id === row.id)?.unread ?? 0) > 0 ? readInquiryRow(accountUid, row.id) : undefined
  ])
}
