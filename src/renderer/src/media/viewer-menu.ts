import { tr } from '../../../shared/i18n'

// #481: the media viewer's right-click menu, as tdesktop's OverlayWidget::fillContextMenuActions fills it for a chat's media
// (media_view_overlay_widget.cpp:2249), in its order:
// - 메시지로 이동 for a message the server holds (:2323-2327) — the header's own «대화에서 보기»;
// - Finder/폴더에서 보기 for a file on disk, never a photo, not where saving is forbidden (:2358-2369) — the files tab's words
//   (history-widget.tsx showInFolderItem, e8fdbe04): a file the chat already has here, or a video or file the viewer has open;
// - 복사 / 프레임 복사 with no copy restriction, the content shown (:2416-2424);
// - 전달 where the message may be forwarded (:2461-2467);
// - 삭제 where the message may be deleted (:2541-2568) — the room's own delete;
// - 다른 이름으로 저장… with no copy restriction (:2569-2576).
// Left out: «0:09에서 공유» (no link to a moment of a video here), translation and sticker making (no such features), «모든 파일 보기».
export interface ViewerMenuState {
  confirmed: boolean; presentation: 'image' | 'video' | 'audio' | 'file' | null; ready: boolean
  copyProtected: boolean; forwardable: boolean; removable: boolean; fileHere: boolean
}
export type ViewerMenuItem = 'chat' | 'folder' | 'copy' | 'forward' | 'delete' | 'save'
export function viewerMenuItems(state: ViewerMenuState): ViewerMenuItem[] {
  const items: ViewerMenuItem[] = []
  if (state.confirmed) items.push('chat')
  if (!state.copyProtected && (state.fileHere || (state.ready && (state.presentation === 'video' || state.presentation === 'file')))) items.push('folder')
  if (!state.copyProtected && state.ready && (state.presentation === 'image' || state.presentation === 'video')) items.push('copy')
  if (state.forwardable) items.push('forward')
  if (state.removable) items.push('delete')
  if (!state.copyProtected && (state.ready || state.fileHere)) items.push('save')
  return items
}
export function viewerMenuLabel(item: ViewerMenuItem, presentation: ViewerMenuState['presentation']): string {
  switch (item) {
    case 'chat': return tr('대화에서 보기')
    case 'folder': return tr('폴더에서 보기')
    case 'copy': return presentation === 'video' ? tr('프레임 복사') : tr('복사')
    case 'forward': return tr('전달')
    case 'delete': return tr('삭제')
    case 'save': return tr('다른 이름으로 저장…')
  }
}
// The labels in order, for the tests.
export function viewerMenu(state: ViewerMenuState): string[] { return viewerMenuItems(state).map(item => viewerMenuLabel(item, state.presentation)) }
