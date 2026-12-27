// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useState } from 'react'
import { controller } from '../app/ui'
import { desktop, useDesktop } from '../app/store'
import { errorText } from '../app/format'
import { Spinner, Switch, TextField } from '../ui/controls'
import { Box } from '../ui/layers'
import type { Preferences } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { extensionList } from '../../../shared/validation'

// #174 D24: tdesktop's OpenFileConfirmationsBox (settings/sections/settings_privacy_security.cpp, above :1140-1160) — the
// kinds of file opened without asking, written apart by spaces, and the warning before a file that may reveal the address.
function FileConfirmationsBox({ close }: { close(): void }) {
  const preferences = useDesktop(state => state?.preferences ?? null)
  const [text, setText] = useState(() => (preferences?.noWarningExtensions ?? []).join(' '))
  const [ask, setAsk] = useState(preferences?.ipRevealWarning !== false)
  const [busy, setBusy] = useState(false)
  async function update(patch: Partial<Preferences>): Promise<void> {
    setBusy(true)
    try { desktop.replace(await window.morse.updatePreferences(patch)); close() }
    catch (reason) { controller.toast(errorText(reason, tr('설정을 저장하지 못했습니다.')), 'error'); setBusy(false) }
  }
  const kinds = extensionList(text), asked = ask
  return <Box title={tr('파일 열기 확인')} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={busy} onClick={() => { void update({ noWarningExtensions: kinds, ipRevealWarning: asked }) }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    <TextField label={tr('확인 없이 열 파일 종류')} value={text} onChange={setText} maxLength={10240} multiline rows={4} autoFocus disabled={busy} />
    <p className="box-note">{tr('이 종류의 파일은 따로 묻지 않고 열어요. 띄어 써서 나눠 적어요.')}</p>
    <label className="settings-toggle">
      <span className="settings-toggle-text"><span>{tr('IP 주소가 드러날 수 있는 파일은 묻기')}</span></span>
      <Switch label={tr('IP 주소가 드러날 수 있는 파일은 묻기')} checked={ask} disabled={busy} onChange={setAsk} />
    </label>
  </Box>
}

export function showFileConfirmationsBox(): void {
  controller.showLayer(close => <FileConfirmationsBox close={close} />)
}
