import { controller } from './ui'
import { desktop } from './store'
import { errorText } from './format'
import { tr } from '../../../shared/i18n'

// #509: a file moved or deleted since it was saved says so.
export function showSavedFile(token: string): void {
  void window.morse.showSavedFile(token).then(shown => { if (!shown) controller.toast(tr('저장한 파일을 찾을 수 없습니다. 옮겼거나 지웠을 수 있습니다.'), 'error') }, reason => controller.toast(errorText(reason, tr('파일을 열지 못했습니다.')), 'error'))
}
// P2 gaps-21 ★13 (tdesktop showSaveMsgToast, media_view_overlay_widget.cpp:993-1003): a save's toast shows where the file went.
export function savedToast(token: string): void {
  controller.toast(tr('파일을 저장했습니다.'), 'default', { label: desktop.value?.platform === 'macOS' ? tr('Finder에서 보기') : tr('폴더에서 보기'), run: () => showSavedFile(token) })
}
