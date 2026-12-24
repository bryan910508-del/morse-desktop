import { tr } from './i18n'

// P2 gaps 11-27 #10: who is typing, in tdesktop's words (SendActionPainter, history_view_send_action.cpp:243-254) — the
// chat's header and its row in the list say the same: one person by name, two by both names, more by their count; a 1:1
// (or a group whose typists have no name yet) only that someone is typing.
export function typingLine(names: readonly string[] | undefined, group: boolean): string {
  if (!group || !names?.length) return tr('입력 중...')
  if (names.length === 1) return tr('{0}님이 입력 중...', [names[0]!])
  if (names.length === 2) return tr('{0}님과 {1}님이 입력 중...', [names[0]!, names[1]!])
  return tr('{0}명이 입력 중...', [names.length])
}
