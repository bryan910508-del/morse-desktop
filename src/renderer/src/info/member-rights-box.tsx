// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useState } from 'react'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Spinner, Switch } from '../ui/controls'
import { Box } from '../ui/layers'
import type { MemberRights } from '../../../shared/group-member-rights'
import { tr } from '../../../shared/i18n'

// #100 ③ (contracts/group-member-rights.md §5): the creator's «멤버 권한» — tdesktop's group permissions box rows «Pin messages»
// · «Change group info» (boxes/peers/edit_peer_permissions_box.cpp:100 · :104), Telegram-Android's ChatUsersActivity :3665 · :3671.
function MemberRightsBox({ accountUid, request, initial, close }: { accountUid: string; request: { requestId: string; chatId: string; version: string }; initial: MemberRights; close(): void }) {
  const [pin, setPin] = useState(initial.pinMessages)
  const [info, setInfo] = useState(initial.changeInfo)
  const [busy, setBusy] = useState(false)
  const changed = pin !== initial.pinMessages || info !== initial.changeInfo
  async function save(): Promise<void> {
    setBusy(true)
    try {
      const result = await trackWrite(window.morse.saveMemberRights(accountUid, { id: crypto.randomUUID(), ...request, pinMessages: pin, changeInfo: info }))
      controller.toast(result.message, result.outcome === 'rejected' ? 'error' : 'default')
      if (result.outcome === 'rejected') { setBusy(false); return }
      close()
    } catch (reason) { controller.toast(errorText(reason, tr('멤버 권한을 저장하지 못했습니다.')), 'error'); setBusy(false) }
  }
  return <Box title={tr('멤버 권한')} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy || !changed} onClick={() => { void save() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    <label className="settings-toggle">
      <span className="settings-toggle-text"><span>{tr('메시지 고정')}</span></span>
      <Switch label={tr('메시지 고정')} checked={pin} disabled={busy} onChange={setPin} />
    </label>
    <label className="settings-toggle">
      <span className="settings-toggle-text"><span>{tr('그룹 정보 바꾸기')}</span></span>
      <Switch label={tr('그룹 정보 바꾸기')} checked={info} disabled={busy} onChange={setInfo} />
    </label>
    <p className="box-note">{tr('끄면 그룹을 만든 사람만 할 수 있어요')}</p>
  </Box>
}

export function showMemberRightsBox(accountUid: string, request: { requestId: string; chatId: string; version: string }, initial: MemberRights): void {
  controller.showLayer(close => <MemberRightsBox accountUid={accountUid} request={request} initial={initial} close={close} />)
}
