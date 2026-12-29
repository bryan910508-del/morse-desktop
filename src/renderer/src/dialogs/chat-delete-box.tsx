import type { DialogSummary } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { controller, ui } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Box, confirmBox } from '../ui/layers'
import { DeleteChoice } from '../ui/delete-choice'
import { useRecentlyDeletedOn } from './recently-deleted'

// Telegram's "Delete chat" asks a private room's owner which side to clear; the message pin box
// sets the pattern for a choice like this one.
// P2 gaps-22 #10 (delete_messages_box.cpp:115-150): `question` names whose chat it is, above the explanation.
export function ChatDeleteBox({ close, onChoose, title, question, text, selfLabel }: {
  close(): void; onChoose(forEveryone: boolean): void; title?: string; question?: string; text?: string | null; selfLabel?: string
}) {
  const choose = (forEveryone: boolean): void => { close(); onChoose(forEveryone) }
  return <Box title={title ?? tr('대화 삭제')} width={360} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
    {question && <p className="box-text"><strong>{question}</strong></p>}
    {text !== null && <p className="box-text">{text ?? tr('나에게만 지우면 내 모든 기기에서 기록이 지워지고, 새 메시지가 오면 그 메시지부터 다시 보여요. 모두에게서 지우면 상대방 목록과 기록에서도 사라져요. 어느 쪽이든 되돌릴 수 없어요.')}</p>}
    <DeleteChoice rows={[
      { label: selfLabel ?? tr('나에게만 삭제'), choose: () => choose(false) },
      { label: tr('모두에게 삭제'), detail: selfLabel ? tr('모든 멤버의 화면에서 삭제돼요') : tr('상대방 화면에서도 삭제돼요'), danger: true, choose: () => choose(true) }
    ]} />
  </Box>
}

// A 1:1's. #1182 §1 (user 12-28): while what is deleted is kept for seven days the box says neither that nor that it cannot be undone: the question and its buttons.
export function DirectDeleteBox({ accountUid, close, name, onChoose }: { accountUid: string; close(): void; name: string; onChoose(forEveryone: boolean): void }) {
  const kept = useRecentlyDeletedOn(accountUid)
  return <ChatDeleteBox close={close} question={tr('{0}님과의 대화를 삭제할까요?', [name])} onChoose={onChoose} text={kept ? null : undefined} />
}

// P2 gaps-18 ★4: the group's creator chooses «그룹 나가기» or «모두에게 삭제» — from the list row and from the group's info panel alike
// (edit_peer_info_box.cpp:1834-1841 canDeleteChannel). «모두에게» stays with the creator, as the server requires.
// Decide-73 R2 (edit_peer_info_box.cpp:3066-3082 lng_sure_delete_group; iOS GroupProfileView.swift:290-294): «모두에게 삭제» is asked
// once more before the group goes for everyone.
export function showGroupLeaveChoice(name: string, onChoose: (forEveryone: boolean) => void): void {
  controller.showLayer(close => <ChatDeleteBox close={close} title={tr('그룹에서 나가기')} selfLabel={tr('그룹 나가기')}
    question={tr('«{0}» 그룹에서 나갈까요?', [name])}
    text={tr('나가면 이 그룹의 새 메시지를 받지 않고 목록에서 사라져요. 모두에게서 지우면 멤버 모두의 목록과 기록에서 사라지고 되돌릴 수 없어요.')}
    onChoose={async forEveryone => {
      if (forEveryone && !await confirmBox({ title: tr('그룹 삭제'), text: tr('모든 멤버에게서 이 그룹이 삭제됩니다. 계속할까요?'), confirm: tr('그룹 삭제'), danger: true })) return
      onChoose(forEveryone)
    }} />)
}

// #793: what leaving a group does, said the same from the list and from the group's info: the room goes from this account's list, what it wrote stays
// with the others, and the owner's place passes on (updateMorseGroupMembers).
export function groupLeaveText(participantCount: number, owner: boolean): string {
  if (participantCount === 1) return tr('혼자 참여 중입니다. 나가면 아무도 남지 않아 멤버 추가로 다시 들어올 수 없습니다. 그룹과 메시지는 삭제되지 않습니다.')
  return tr('그룹이 목록에서 사라지고 새 메시지가 오지 않아요. 내가 보낸 메시지는 그룹에 남아요.') + (owner ? '\n' + tr('방장은 다른 멤버에게 넘어가요.') : '')
}

export async function runChatDelete(accountUid: string, dialog: DialogSummary, forEveryone: boolean): Promise<void> {
  // tdesktop DeleteMessagesBox::deleteAndClear: Core::App().closeChatFromWindows(peer), then deleteConversation.
  if (ui().chatId === dialog.id) controller.closeChat(true)
  try {
    const result = await trackWrite(window.morse.deleteChat(accountUid, dialog.id, forEveryone))
    controller.toast(result === 'unconfirmed' ? tr('삭제 결과를 확인하고 있습니다. 잠시 후 대화 목록을 확인해 주세요.')
      : forEveryone ? tr('대화를 삭제했습니다.') : tr('대화를 목록에서 지웠습니다.'))
  } catch (reason) { controller.toast(errorText(reason, tr('대화를 삭제하지 못했습니다.')), 'error') }
}
