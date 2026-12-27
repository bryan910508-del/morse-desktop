// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useDesktop } from '../app/store'
import { updateReady, type AppUpdateSnapshot } from '../../../shared/app-updates'
import { confirmBox } from '../ui/layers'
import { tr } from '../../../shared/i18n'

export const useUpdateReady = (): boolean => useDesktop(snapshot => updateReady(snapshot?.appUpdate))
// Core::checkReadyUpdate + Core::Restart: the normal quit, which ends by installing the downloaded version.
export const installUpdate = (): void => { void window.morse.installAppUpdate().catch(() => {}) }

// The updater's state in words, wherever it is shown (Settings, the version turned away, the sign-in screen).
export function updateWords(update: AppUpdateSnapshot | null | undefined): string {
  if (!update?.available) return ''
  return update.status === 'checking' ? tr('업데이트 확인 중…') : update.status === 'latest' ? tr('최신 버전입니다')
    : update.status === 'downloading' ? tr('업데이트 내려받는 중… {0}%', [Math.round(update.progress * 100)])
    : update.status === 'ready' ? tr('새 버전 {0} 준비됨', [update.version ?? '']) : update.status !== 'error' ? ''
    : update.failed === 'download' ? tr('업데이트를 내려받지 못했어요. 연결과 남은 저장 공간을 확인한 뒤 다시 눌러 주세요.') : tr('업데이트 확인에 실패했습니다')
}
// #865: the app closed to install an update and came back the same.
export async function tellUpdateNotInstalled(): Promise<void> {
  if (!await window.morse.takeUpdateNotInstalled().catch(() => false)) return
  if (await confirmBox({ title: tr('Morse 업데이트'), text: tr('업데이트를 설치하지 못했어요. 다시 업데이트하거나 내려받기 페이지에서 새 버전을 받아 주세요.'), confirm: tr('내려받기 페이지 열기'), cancel: tr('닫기') })) void window.morse.openUpdatePage().catch(() => {})
}

// B456, Dialogs::Widget «Update Telegram» (dialogs_widget.cpp:2624-2659, put at the bottom :4645). tdesktop's left column
// is always the chat list, so its bar stays in view whatever the window shows beside it. Morse's left column is the chats,
// the channels or the notes, so the bar belongs to the column and stands under each of them.
export function UpdateBar() {
  const ready = useUpdateReady()
  return ready ? <button type="button" className="dialogs-update" onClick={installUpdate}>{tr('Morse 업데이트')}</button> : null
}
