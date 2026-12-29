// #1189: what the chosen chats' bar does. Every one ends with the rows it could not change, which stay chosen; what failed is said once, not a chat at a time.
import type { DialogSummary } from '../../../shared/model'
import { folderTakesKind, folderWith, type ChatFolder } from '../../../shared/chat-folders'
import type { ListRow } from '../../../shared/list-selection'
import { tr } from '../../../shared/i18n'
import { saveChatFolder } from '../app/chat-folders'
import { trackWrite } from '../app/drafts'
import { desktop } from '../app/store'
import { controller, ui } from '../app/ui'

async function eachChat(chats: readonly DialogSummary[], work: (dialog: DialogSummary) => Promise<unknown>): Promise<string[]> {
  const failed: string[] = []
  for (const dialog of chats) try { await work(dialog) } catch { failed.push(dialog.id) }
  return failed
}

// Kept on this device and sent on from here, as a row's own «보관» is.
export function archiveChats(accountUid: string, chats: readonly DialogSummary[], archived: boolean): Promise<string[]> {
  return eachChat(chats, dialog => window.morse.setChatFlags(accountUid, dialog.id, { archived }))
}

// The folder with all of them put in or taken out, saved once (contracts/1038 §2). One that holds them all already is not saved again.
export function chatsInFolder(folder: ChatFolder, chats: readonly DialogSummary[], put: boolean, context: { uid: string; contacts: ReadonlySet<string> | null }): ChatFolder {
  return chats.reduce((next, dialog) => folderWith(next, dialog.id, put, !put && folderTakesKind(dialog, folder, context)), folder)
}
export function holdsAll(folder: ChatFolder, chats: readonly DialogSummary[]): boolean { return chats.every(dialog => folder.chatIds.includes(dialog.id)) }
export async function putChatsInFolder(accountUid: string, folder: ChatFolder, chats: readonly DialogSummary[], put: boolean, context: { uid: string; contacts: ReadonlySet<string> | null }): Promise<string[]> {
  return await saveChatFolder(accountUid, chatsInFolder(folder, chats, put, context), false) ? [] : chats.map(dialog => dialog.id)
}
export async function pinChatsInFolder(accountUid: string, folder: ChatFolder, ids: readonly string[], pins: boolean): Promise<string[]> {
  const others = folder.pinnedChatIds.filter(id => !ids.includes(id))
  return await saveChatFolder(accountUid, { ...folder, pinnedChatIds: pins ? [...[...ids].reverse(), ...others] : others }, false) ? [] : [...ids]
}

// Asked before several are deleted: which rooms are left, as the list's own row says of one.
export function manyDeleteWords(rows: readonly ListRow[]): { text: string; confirm: string } {
  const groups = rows.filter(row => row.leaves === 'group').length, rooms = rows.filter(row => row.leaves === 'discussion').length
  const lines = [tr('고른 대화 {0}개를 삭제할까요?', [rows.length])]
  if (groups && rooms) lines.push(tr('고른 대화 가운데 그룹 {0}개와 채널 토론방 {1}개에서는 나가요. 다른 기기의 채팅 목록에서도 사라지고, 토론방은 새 댓글 알림도 오지 않아요.', [groups, rooms]))
  else if (groups) lines.push(tr('고른 대화 가운데 그룹 {0}개에서는 나가요. 다른 기기의 채팅 목록에서도 사라져요.', [groups]))
  else if (rooms) lines.push(tr('고른 대화 가운데 채널 토론방 {0}개에서는 나가요. 다른 기기의 채팅 목록에서도 사라지고 새 댓글 알림도 오지 않아요.', [rooms]))
  return { text: lines.join('\n'), confirm: groups || rooms ? tr('삭제하고 나가기') : tr('나에게만 삭제') }
}
// Each as its row's own deletion «for me» goes: a group and a discussion room are left, every other chat goes from this account's list.
export function removeChats(accountUid: string, chats: readonly DialogSummary[]): Promise<string[]> {
  if (chats.some(dialog => dialog.id === ui().chatId)) controller.closeChat(true)
  return eachChat(chats, async given => {
    const dialog = desktop.value?.dialogs?.find(item => item.id === given.id) ?? given
    if (dialog.discussion && dialog.channelId) {
      const target = await window.morse.resolveDiscussionDeparture(accountUid, await window.morse.discussionRowDeparture(accountUid, dialog.id))
      await trackWrite(window.morse.leaveGroup(accountUid, { id: crypto.randomUUID(), ...target }))
    } else if (dialog.kind === 'group') await trackWrite(window.morse.leaveGroup(accountUid, { id: crypto.randomUUID(), chatId: dialog.id, version: dialog.version,
      title: dialog.title, owner: dialog.createdBy === accountUid, participantCount: dialog.participantUids.length }))
    else await trackWrite(window.morse.deleteChat(accountUid, dialog.id, false))
  })
}
