import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { tr } from '../../../shared/i18n'

// #509: an attachment saved says so and takes the person to it, as tdesktop's «saved to … folder» line does when its folder is
// pressed (media_view_overlay_widget.cpp:3565 lng_mediaview_saved_to · :3140 showSaveMsgFile).
export function showSavedMedia(accountUid: string, requestId: string): void {
  void window.morse.showSavedMedia(accountUid, requestId).catch(reason => controller.toast(errorText(reason, tr('파일을 열지 못했습니다.')), 'error'))
}
export function savedToast(accountUid: string, requestId: string): void {
  controller.toast(tr('파일을 저장했습니다.'), 'default', { label: tr('폴더에서 보기'), run: () => showSavedMedia(accountUid, requestId) })
}
