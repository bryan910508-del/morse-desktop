import type { DialogSummary } from '../../../shared/model'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Box, confirmBox } from '../ui/layers'
import { DeleteChoice } from '../ui/delete-choice'
import { tr } from '../../../shared/i18n'
import { useRecentlyDeletedBothOn } from './recently-deleted'
import { canChangeAutoDelete } from '../../../shared/chat-auto-delete'
import { showChatAutoDeleteBox } from '../boxes/auto-delete-box'

// B327 «대화 기록 삭제»: Telegram's «Clear history» (ClearHistoryHandler, window/window_peer_menu.cpp:862-880), whose box
// clears it for me unless «also for everyone» is ticked (boxes/delete_messages_box.cpp:157-163). Here the two are the
// box's two buttons, as «대화 삭제» has them. For me: every device of this account (clearMorseHistoryForMe), and the
// row stays without its messages. For everyone: clearMorseChatHistory, as before. The official notice chat has only its
// own clear, for this account (B154 §2-2).
// Which rooms offer it. Not a channel's discussion (contract B327b §2-5, review 12-25): a channel has no «나에게만», and the phones have no such row.
export const clearsHistory = (dialog: Pick<DialogSummary, 'id' | 'kind' | 'discussion'>): boolean => dialog.kind !== 'secret' && !dialog.discussion
export function showClearHistoryBox(accountUid: string, dialog: DialogSummary): void {
  // #1150: nobody else is in the room of one's own, so there is one way: the server empties it for every device of the account, as iOS (executePendingClear).
  if (dialog.id === `memo_${accountUid}`) { void clearSaved(accountUid, dialog); return }
  if (dialog.service) { void clearForEveryone(accountUid, dialog, true); return }
  // #301 (March gaps-34 #9): in a group only its creator may clear it for everyone — the server refuses the rest (clearMorseChatHistory,
  // reports/server/2026-12-14-group-clear-history-perm.md), iOS · Android show it to the creator only, and tdesktop offers it
  // only when it can be done (canRevokeFullHistory, delete_messages_box.cpp:348-349).
  const forEveryone = dialog.kind !== 'group' || dialog.createdBy === accountUid
  // P2 gaps-22 ★9 (DeleteMessagesBox, delete_messages_box.cpp:246-262): one who may change it is offered auto-delete instead.
  const autoDelete = dialog.kind !== 'secret' && canChangeAutoDelete(dialog, accountUid)
  // P2 gaps-22 #10 (delete_messages_box.cpp:115-150): the box asks with whose chat it is.
  const question = dialog.kind === 'group' ? tr('«{0}»의 메시지를 모두 지울까요?', [dialog.title]) : tr('{0}님과의 대화 기록을 모두 지울까요?', [dialog.title])
  controller.showLayer(close => {
    const choose = (everyone: boolean): void => { close(); void (everyone ? clearForEveryone(accountUid, dialog, false) : clearForMe(accountUid, dialog.id)) }
    return <Box title={tr('대화 기록 삭제')} width={360} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
      <p className="box-text"><strong>{question}</strong></p>
      <p className="box-text"><ClearWords accountUid={accountUid} direct={dialog.kind === 'direct'} forEveryone={forEveryone} /></p>
      <DeleteChoice rows={[
        { label: tr('나에게만 삭제'), choose: () => choose(false) },
        forEveryone && { label: tr('모두에게 삭제'), detail: dialog.kind === 'direct' ? tr('상대방 화면에서도 삭제돼요') : tr('모든 멤버의 화면에서 삭제돼요'), danger: true, choose: () => choose(true) }
      ]} />
      {autoDelete && <button type="button" className="link-button box-link" onClick={() => { close(); showChatAutoDeleteBox(accountUid, dialog) }}>{dialog.autoDeleteSeconds ? tr('자동 삭제 설정 바꾸기') : tr('자동 삭제 켜기')}</button>}
    </Box>
  })
}

// #1182 §6: a 1:1's cleared history can be had back for seven days while that is on: the box does not say it cannot.
export function ClearWords({ accountUid, direct, forEveryone }: { accountUid: string; direct: boolean; forEveryone: boolean }) {
  const kept = useRecentlyDeletedBothOn(accountUid) && direct
  if (!forEveryone) return <>{tr('내 모든 기기에서 이 대화의 기록이 지워지고, 대화는 목록에 남아요. 되돌릴 수 없어요.')}</>
  return <>{kept ? tr('나에게만 지우면 내 모든 기기에서 이 대화의 기록이 지워지고, 대화는 목록에 남아요. 모두에게서 지우면 대화하는 모두의 기록에서 지워져요.') : tr('나에게만 지우면 내 모든 기기에서 이 대화의 기록이 지워지고, 대화는 목록에 남아요. 모두에게서 지우면 대화하는 모두의 기록에서 지워져요. 어느 쪽이든 되돌릴 수 없어요.')}</>
}
export function SavedWords({ accountUid }: { accountUid: string }) {
  return <>{useRecentlyDeletedBothOn(accountUid) ? tr('저장한 메시지를 모두 지울까요? 다른 기기에서도 사라져요.') : tr('저장한 메시지를 모두 지울까요? 다른 기기에서도 사라져요. 되돌릴 수 없어요.')}</>
}

async function clearForMe(accountUid: string, chatId: string): Promise<void> {
  try {
    await trackWrite(window.morse.clearChatHistoryForMe(accountUid, chatId))
    controller.toast(tr('대화 기록을 삭제했습니다.'))
  } catch (reason) { controller.toast(errorText(reason, tr('대화 기록을 삭제하지 못했습니다.')), 'error') }
}

async function clearSaved(accountUid: string, dialog: Pick<DialogSummary, 'id' | 'service'>): Promise<void> {
  if (await confirmBox({ title: tr('대화 기록 삭제'), text: <SavedWords accountUid={accountUid} />, confirm: tr('모두 삭제'), danger: true })) await clearForEveryone(accountUid, dialog, false)
}

async function clearForEveryone(accountUid: string, dialog: Pick<DialogSummary, 'id' | 'service'>, service: boolean): Promise<void> {
  if (service && !await confirmBox({ title: tr('대화 기록 삭제'), text: tr('이 대화의 알림을 모두 지웁니다. 새 알림이 오면 대화가 다시 보여요.'), confirm: tr('모두 삭제'), danger: true })) return
  try {
    const result = await trackWrite(window.morse.clearChatHistory(accountUid, dialog.id))
    controller.toast(result === 'done' ? tr('대화 기록을 삭제했습니다.') : tr('삭제 결과를 확인하고 있습니다. 잠시 후 대화를 확인해 주세요.'))
  } catch (reason) { controller.toast(errorText(reason, tr('대화 기록을 삭제하지 못했습니다.')), 'error') }
}
