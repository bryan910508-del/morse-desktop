// #477 (contracts/group-invite-link.md §10-8; the picture the user chose, reports/review/2026-12-21-group-history-setting.png): what a group's new members see of
// the messages from before they came — hidden or shown, one of two, applied at once, with whom it reaches under them.
import { useEffect, useState } from 'react'
import { tr } from '../../../shared/i18n'
import { newMemberHistoryName, newMemberHistoryOf, type NewMemberHistory } from '../../../shared/group-history'
import { errorText } from '../app/format'
import { dialogById, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { Box } from '../ui/layers'

// Whether the owner sees the row (group_new_member_history), and what takes it away when the server says the setting is not theirs to make there.
// Not read is not on: the server refuses the choice while it is off.
export function useNewMemberHistorySwitch(accountUid: string, wanted: boolean): [on: boolean, gone: () => void] {
  const [on, setOn] = useState(false)
  useEffect(() => {
    if (!wanted) { setOn(false); return }
    let alive = true
    void window.morse.newMemberHistoryOn(accountUid).catch(() => false).then(next => { if (alive) setOn(next) })
    return () => { alive = false }
  }, [accountUid, wanted])
  return [on, () => setOn(false)]
}

function NewMemberHistoryBox({ accountUid, chatId, gone, close }: { accountUid: string; chatId: string; gone(): void; close(): void }) {
  const live = newMemberHistoryOf(useDesktop(state => dialogById(state, chatId)?.newMemberHistory))
  // The mark moves when the server has answered, not at the press; its answer comes before the room's own document says it.
  const [answered, setAnswered] = useState<NewMemberHistory | null>(null), [busy, setBusy] = useState(false)
  useEffect(() => { setAnswered(null) }, [live])
  const shown = answered ?? live
  async function choose(value: NewMemberHistory): Promise<void> {
    if (busy || value === shown) return
    setBusy(true)
    try {
      const result = await window.morse.setNewMemberHistory(accountUid, { chatId, value })
      if (result.outcome === 'saved') setAnswered(value)
      else { if (result.message) controller.toast(result.message, 'error'); if (result.outcome === 'closed') { gone(); close() } }
    } catch (reason) { controller.toast(errorText(reason, tr('바꾸지 못했어요. 연결을 확인해 주세요.')), 'error') }
    finally { setBusy(false) }
  }
  const notes: Record<NewMemberHistory, string> = { joined: tr('들어온 순간부터의 대화만 볼 수 있어요.'), all: tr('처음 대화부터 모두 볼 수 있어요.') }
  return <Box title={tr('새 멤버의 지난 대화')} width={380} className="settings-list-box" onClose={close} buttons={<button className="button flat" onClick={close}>{tr('완료')}</button>}>
    {(['joined', 'all'] as const).map(value => <label key={value} className="settings-radio"><input type="radio" name="new-member-history" disabled={busy} checked={shown === value}
      onChange={() => { void choose(value) }} /><span>{newMemberHistoryName(value)}<small>{notes[value]}</small></span></label>)}
    <p className="box-note">{shown === 'joined' ? tr('링크로 들어온 사람과 직접 추가한 사람 모두에게 적용돼요. 바꾼 뒤에 들어오는 사람부터 적용돼요.') : tr('지금 멤버에게도 처음 메시지부터 보여요.')}</p>
  </Box>
}
export function showNewMemberHistoryBox(accountUid: string, chatId: string, gone: () => void): void {
  controller.showLayer(close => <NewMemberHistoryBox accountUid={accountUid} chatId={chatId} gone={gone} close={close} />)
}
