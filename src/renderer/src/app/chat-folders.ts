import { useSyncExternalStore } from 'react'
import { folderWith, withFolderChange, type ChatFolder, type FolderChange } from '../../../shared/chat-folders'
import { desktop } from './store'
import { trackWrite } from './drafts'
import { errorText } from './format'
import { controller } from './ui'
import { tr } from '../../../shared/i18n'

// Each account's folders by themselves: one still saving in an account left meanwhile says nothing of the one on screen.
// server: as last read there, put back when a change could not be saved and they cannot be read again either (contract 1038 §2).
interface Folders { shown: ChatFolder[]; server: ChatFolder[]; chain: Promise<unknown>; waiting: number }
const accounts = new Map<string, Folders>()
const listeners = new Set<() => void>()
const noFolders: ChatFolder[] = []

function of(accountUid: string): Folders {
  let own = accounts.get(accountUid)
  if (!own) { own = { shown: noFolders, server: noFolders, chain: Promise.resolve(), waiting: 0 }; accounts.set(accountUid, own) }
  return own
}
function publish(own: Folders, folders: ChatFolder[]): void {
  own.shown = [...folders].sort((a, b) => a.order - b.order)
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
function current(accountUid: string): ChatFolder[] { return accounts.get(accountUid)?.shown ?? noFolders }
export function useChatFolders(accountUid: string): ChatFolder[] {
  return useSyncExternalStore(subscribe, () => current(accountUid))
}

// users/{uid}/folders as last read. A read that lands while local changes are still saving is not shown yet.
export async function loadChatFolders(accountUid: string): Promise<ChatFolder[]> {
  receiveChatFolders(accountUid, await window.morse.chatFolders(accountUid))
  return current(accountUid)
}

// The folders as the server has them now, followed live. While a change made here is still being
// saved, the list keeps showing that change; the read after the saves settles it.
export function receiveChatFolders(accountUid: string, folders: ChatFolder[]): void {
  const own = of(accountUid)
  own.server = folders
  if (!own.waiting) publish(own, folders)
}

// The change shows at once and is kept on this device (main accounts/folder-changes.ts), which sends it when there is a line; then main's list, with what
// is still on its way in it, replaces the local one. One the device could not keep does not stay on screen.
const failures: Record<FolderChange['kind'], string> = { save: tr('폴더를 저장하지 못했습니다.'), delete: tr('폴더를 삭제하지 못했습니다.'), order: tr('폴더 순서를 저장하지 못했습니다.') }
function write(accountUid: string, change: FolderChange, work: () => Promise<unknown>): Promise<boolean> {
  const own = of(accountUid)
  publish(own, withFolderChange(own.shown, change))
  own.waiting++
  const job = own.chain.then(() => trackWrite(work())).then(() => { own.server = withFolderChange(own.server, change); return true },
    reason => { controller.toast(errorText(reason, failures[change.kind]), 'error'); return false })
  own.chain = job.finally(async () => { if (--own.waiting) return; publish(own, own.server); await loadChatFolders(accountUid).catch(() => {}) })
  return job
}
// The server said no to one sent since: main has taken it back.
desktop.on(event => {
  if (event.type !== 'folder-change-refused' || event.accountUid !== desktop.value?.activeAccountUid) return
  controller.toast(failures[event.change], 'error'); void loadChatFolders(event.accountUid).catch(() => {})
})
export function saveChatFolder(accountUid: string, folder: ChatFolder, create: boolean): Promise<boolean> {
  return write(accountUid, { kind: 'save', folder, create }, () => window.morse.saveChatFolder(accountUid, folder, create))
}
export function deleteChatFolder(accountUid: string, folderId: string): Promise<boolean> {
  return write(accountUid, { kind: 'delete', folderId }, () => window.morse.deleteChatFolder(accountUid, folderId))
}
export function reorderChatFolders(accountUid: string, folderIds: string[]): Promise<boolean> {
  return write(accountUid, { kind: 'order', folderIds }, () => window.morse.reorderChatFolders(accountUid, folderIds))
}
// #1037: put into the folder or taken out of it (shared/chat-folders.ts folderWith).
export function putChatInFolder(accountUid: string, folder: ChatFolder, chatId: string, put: boolean, byKind: boolean): Promise<boolean> {
  return saveChatFolder(accountUid, folderWith(folder, chatId, put, byKind), false)
}
// AppState.toggleChatPinnedInFolder: a newly pinned chat goes first.
export function toggleChatPinnedInFolder(accountUid: string, folder: ChatFolder, chatId: string): Promise<boolean> {
  const pinnedChatIds = folder.pinnedChatIds.includes(chatId) ? folder.pinnedChatIds.filter(id => id !== chatId) : [chatId, ...folder.pinnedChatIds]
  return saveChatFolder(accountUid, { ...folder, pinnedChatIds }, false)
}
