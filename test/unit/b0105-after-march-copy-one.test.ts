// Carried from the line after March (tests of d88722e39).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Review 12-16 02:2x decisions on gaps-67 · 68 · 69 (reports/desktop/2026-12-16-p2-gaps-67/68/69.md), in its order.

// C2 (gaps-68): a channel post's menu knew neither the link under the pointer nor the words chosen — it always copied the whole
// text. tdesktop's menu (history_inner_widget.cpp:3532-3534 · :3549-3557 · :3654 · :3687-3690) copies the link under the pointer
// (no «텍스트 복사» then) or the part chosen, and names the post's own link «Copy Post Link» (lng_context_copy_post_link).

// C4 (gaps-68): the channel's header had no ⋮ menu and Ctrl/⌘+\ did nothing there. tdesktop's history menu for a channel
// (window_peer_menu.cpp:1937-1957 fillHistoryActions: info, discussion, report, leave) opens from the top bar's ⋮
// (history_view_top_bar_widget.cpp:160 · :397-403) and by the key (history_widget.cpp:2714-2718). One leave for the menu and the
// info panel (channel-leave.ts).

// E2 (gaps-68): a list search with no result said one line. tdesktop's SearchEmpty draws the «no results» icon, a bold
// «No results» and under it the query line (dialogs_inner_widget.cpp:192-214; the query cut at kQueryPreviewLimit). The words are
// the app's own — «검색 결과가 없어요» and the query line «‘{0}’에 맞는 대화가 없습니다.».

// B8 (gaps-69): the files box's send menu (silent, schedule, when online) opened only from «보내기»'s right button. tdesktop's box
// has the same menu on a ⋮ in its title row too (send_files_box.cpp:1265-1291 addMenuButton · :1081-1087).

// A3 (gaps-69): the window title's count, the tray, ⌘Q's warning and the start with Windows stood under «앱 아이콘 배지» in the
// notifications page. tdesktop puts them under «Window title bar» and «System integration» (settings_advanced.cpp:313-316 ·
// :472-476 · :1354-1356); the app's own «창» and «시스템» name the two. A5: the window title keeps «Morse (n)» — no chat or
// account name, for screen sharing and the taskbar's preview (review 12-16) — and its comment says what tdesktop does.

// D8 (gaps-67): a group notification put its sender in front of the words («이름: 본문»). tdesktop gives the sender a line of its
// own — the notification's subtitle (notifications_manager.cpp:1584-1590 notificationHeader; macOS UNNotificationContent.subtitle,
// notifications_manager_mac_un.mm:371). Electron's subtitle is macOS's only; Windows keeps the name in front.

// D11 (gaps-67): ⌘PgUp/PgDn · ⌥↑↓ · ⌘⌥Home/End went through the account's whole dialog list, not what the list shows — past the
// chosen folder and the search's results, onto Saved Messages and hidden discussion rooms, never onto an inquiry room's row.
// tdesktop's jumps walk the shown list or the search's results (dialogs_inner_widget.cpp:6245-6286 · :5926-6003
// chatListEntryBefore/After over _shownList / _filterResults). The list says the rows it draws (shown-rows.ts).

// T5 (gaps-68): a story reply locked the field (a spinner) and held the story until the server answered. tdesktop empties the
// field, takes the focus off it so the story plays on, and says it was sent (media_stories_reply.cpp:323-327 · :492-498
// finishSending → unfocusReply, lng_stories_reply_sent); a failed send gives the words back.

// B7 (gaps-69): a photo sent as a file showed only a file icon in the box. tdesktop's file preview draws the picture's thumbnail
// (ui/chat/attach/attach_single_file_preview.cpp:48-60). Here a file whose bytes are a picture has its look served as that
// picture (fileLook — its own type, sniffed), and the box draws it small beside the name. (A video's frame is not drawn yet.)

// D2 (gaps-67): sending straight from the forward box could not hide the sender's name or the captions — only the draft's options
// box could. tdesktop's send menu has «Hide sender's name» / «Hide captions» there too (window_peer_menu.cpp:3125-3132 ·
// :3704-3734; ui/chat/forward_options_box.cpp:25-63). The choice goes with the batch, the draft and the schedule alike.

// D7 (gaps-67): this account's own message the server sent at its set time is announced (F-RT-004) with its own name in a group
// and no sender in a 1:1. tdesktop's header for it is «You», in a 1:1 too (HistoryItem::notificationHeader,
// history_item.cpp:3284-3292 — out() && isFromScheduled() && not Saved Messages → lng_from_you); the app's «나».

// E3 (gaps-68): a list search mixed archived chats in among the others by time. tdesktop appends the main list's results, then the
// archive's, then the contacts with no chat (dialogs_inner_widget.cpp:4372-4379 append(chatsList) · folderLoaded(kId) ·
// contactsNoChatsList).

// X5 (gaps-69): one media message chosen and copied gave «[ 사진 ]» and its caption, and «선택한 메시지 복사» stood for a photo with
// none. tdesktop copies one message as its item text (history_inner_widget.cpp:4153-4159 → HistoryItemText → HistoryItemMainText,
// history_item_text.cpp:83-97): a photo, video, file or voice gives its caption only (MediaPhoto / MediaFile clipboardText,
// data_media_types.cpp:995-997 · :1377-1399) — nothing without one, and then nothing to copy. An album keeps its label (gaps-32).

test('D67-X5 one media message copies as its caption alone; none, nothing to copy', async () => {
  const { selectedMessagesText } = await import('../../src/shared/message-copy')
  const at = (seconds: number, id: string) => ({ seconds, nanoseconds: 0, id })
  const item = (id: string, kind: string, caption?: string) => ({ id, kind, text: '', caption, encrypted: false, system: false, position: at(1, id), name: '나' }) as never
  assert.equal(selectedMessagesText([item('p', 'image', ' 바다 ')], () => '나'), '바다')
  assert.equal(selectedMessagesText([item('p', 'image')], () => '나'), '', 'a photo with no caption: nothing')
  assert.equal(selectedMessagesText([item('f', 'file', '보고서')], () => '나'), '보고서')
  assert.equal(selectedMessagesText([item('v', 'voice')], () => '나'), '')
  const { selectionActions } = await import('../../src/shared/message-selection')
  assert.equal(selectionActions([{ ...(item('p', 'image') as object), version: 'v1' } as never]).copy, false, '«선택한 메시지 복사» not offered')
})
