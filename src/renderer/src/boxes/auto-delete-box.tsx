import { useState } from 'react'
import { Check, Timer, TimerOff } from 'lucide-react'
import type { DialogSummary } from '../../../shared/model'
import { autoDeleteOptions } from '../../../shared/chat-auto-delete'
import { autoDeleteDefault } from '../app/account-settings'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { useRead } from '../app/line-back'
import { trackWrite } from '../app/drafts'
import { Box } from '../ui/layers'
import { tr } from '../../../shared/i18n'

function DurationList({ value, onChange }: { value: number | null; onChange(seconds: number): void }) {
  return <div className="auto-delete-options" role="radiogroup">{autoDeleteOptions.map(option => <button key={option.seconds} type="button" role="radio"
    aria-checked={value === option.seconds} className="auto-delete-option" onClick={() => onChange(option.seconds)}>
    <span className={`auto-delete-icon${option.seconds ? ' on' : ''}`}>{option.seconds ? <Timer size={16} /> : <TimerOff size={16} />}</span>
    <span className="auto-delete-text"><span>{option.label}</span><small>{option.detail}</small></span>
    {value === option.seconds && <Check size={18} className="auto-delete-check" />}
  </button>)}</div>
}
// P2 gaps-22 #12 (ShowAutoDeleteToast, menu_ttl_validator.cpp:30-46): what a chat's auto-delete now is — after a save, and from the
// field's timer for one who may not change it (compose.tsx).
export function autoDeleteToast(seconds: number): void {
  const short = autoDeleteOptions.find(option => option.seconds === seconds)?.short
  controller.toast(short ? tr('이 대화의 새 메시지는 {0} 뒤 자동으로 삭제돼요.', [short]) : tr('자동 삭제를 껐어요.'))
}
// ChatRoomAutoDeleteSheet: one chat's policy. The server trigger tells the other participants.
function ChatAutoDeleteBox({ accountUid, dialog, close }: { accountUid: string; dialog: DialogSummary; close(): void }) {
  const [seconds, setSeconds] = useState(dialog.autoDeleteSeconds ?? 0)
  function save(): void {
    close()
    void trackWrite(window.morse.setChatAutoDelete(accountUid, dialog.id, seconds)).then(result => {
      if (result === 'unconfirmed') controller.toast(tr('자동 삭제 설정 결과를 확인하지 못했습니다. 잠시 후 대화 정보를 확인해 주세요.'), 'error')
      else autoDeleteToast(seconds)
    }, reason => controller.toast(errorText(reason, tr('자동 삭제 설정을 저장할 수 없어요. 연결을 확인해 주세요.')), 'error'))
  }
  return <Box title={tr('이 대화의 자동 삭제')} width={400} onClose={close} className="auto-delete-box" buttons={<>
    <button className="button flat" onClick={close}>{tr('취소')}</button>
    <button className="button flat" onClick={save}>{tr('저장')}</button>
  </>}>
    <p className="box-note">{tr('저장하면 모두에게 같은 알림이 표시돼요.')}</p>
    <DurationList value={seconds} onChange={setSeconds} />
  </Box>
}

// The same sheet for a 1:1 inquiry room: the policy lives on the room document, as a chat's does on the chat.
function InquiryAutoDeleteBox({ accountUid, request, initial, close }: {
  accountUid: string; request: { requestId: string; inquiryId: string }; initial: { seconds: number }; close(): void
}) {
  const [seconds, setSeconds] = useState(initial.seconds)
  function save(): void {
    close()
    // P2 gaps-74 A2 (menu_ttl_validator.cpp:79-83 ShowAutoDeleteToast): what the room's period is now, as a chat's save says.
    void trackWrite(window.morse.setInquiryAutoDelete(accountUid, { ...request, seconds }))
      .then(() => autoDeleteToast(seconds), reason => controller.toast(errorText(reason, tr('자동 삭제 설정을 저장할 수 없어요. 연결을 확인해 주세요.')), 'error'))
  }
  return <Box title={tr('이 문의의 자동 삭제')} width={400} onClose={close} className="auto-delete-box" buttons={<>
    <button className="button flat" onClick={close}>{tr('취소')}</button>
    <button className="button flat" onClick={save}>{tr('저장')}</button>
  </>}>
    <p className="box-note">{tr('저장하면 모두에게 같은 알림이 표시돼요.')}</p>
    <DurationList value={seconds} onChange={setSeconds} />
  </Box>
}

// AutoDeleteSettingsView: the account's default for new chats, shared by its devices. Until it is known (or with no connection) no choice is marked, as
// in «자동 회원 탈퇴»: a layer that draws nothing is a window gone dark.
function AutoDeleteDefaultsBox({ accountUid, close }: { accountUid: string; close(): void }) {
  const seconds = autoDeleteDefault.use(accountUid)
  useRead(accountUid, seconds === null, () => { void autoDeleteDefault.load(accountUid) })
  return <Box title={tr('자동 삭제 메시지')} width={400} onClose={close} className="auto-delete-box" buttons={<button className="button flat" onClick={close}>{tr('닫기')}</button>}>
    <div className="section-label">{tr('새 채팅 기본값')}</div>
    <DurationList value={seconds} onChange={value => { void autoDeleteDefault.pick(accountUid, value) }} />
    <p className="box-note">{tr('이 설정은 새로 만드는 채팅에만 적용돼요. 이 계정의 다른 기기에도 함께 적용돼요.')}</p>
  </Box>
}

export function showChatAutoDeleteBox(accountUid: string, dialog: DialogSummary): void {
  controller.showLayer(close => <ChatAutoDeleteBox accountUid={accountUid} dialog={dialog} close={close} />)
}
export function showInquiryAutoDeleteBox(accountUid: string, request: { requestId: string; inquiryId: string }, initial: { seconds: number }): void {
  controller.showLayer(close => <InquiryAutoDeleteBox accountUid={accountUid} request={request} initial={initial} close={close} />)
}
export function showAutoDeleteDefaultsBox(accountUid: string): void {
  controller.showLayer(close => <AutoDeleteDefaultsBox accountUid={accountUid} close={close} />)
}
