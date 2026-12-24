import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { tr } from '../../../shared/i18n'

// #451 §4: the post leaves the first list at once, with five seconds to take it back; a post reported goes quietly (the report's own line is shown).
export function hidePost(accountUid: string, channelId: string, postId: string, quiet = false): void {
  const set = (hidden: boolean): void => { void window.morse.setChannelPostHidden(accountUid, channelId, postId, hidden)
    .catch(reason => controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error')) }
  set(true)
  if (!quiet) controller.toast(tr('게시물을 숨겼어요'), 'default', { label: tr('되돌리기'), run: () => set(false) })
}
