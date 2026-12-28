import type { DialogSummary } from './model'
import { identifier, object } from './validation'
import { tr } from './i18n'

// Models.ChatFolder stored at users/{uid}/folders/{id}.
export interface ChatFolder {
  id: string
  name: string
  emoji: string
  chatIds: string[]
  excludeChatIds: string[]
  pinnedChatIds: string[]
  excludeMuted: boolean
  excludeRead: boolean
  excludeArchived: boolean
  includeContacts: boolean
  includeNonContacts: boolean
  includeGroups: boolean
  includeChannels: boolean
  order: number
}
export const maxFolderChats = 1000
export const maxFolders = 200
const listKeys = ['chatIds', 'excludeChatIds', 'pinnedChatIds'] as const
const flagKeys = ['excludeMuted', 'excludeRead', 'excludeArchived', 'includeContacts', 'includeNonContacts', 'includeGroups', 'includeChannels'] as const
const folderKeys: readonly string[] = ['id', 'name', 'emoji', 'order', ...listKeys, ...flagKeys]

function folderChatIds(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > maxFolderChats) throw new Error(tr('폴더에 넣을 채팅을 확인해 주세요.'))
  return [...new Set(raw.map(identifier))]
}
export function chatFolderInput(raw: unknown): ChatFolder {
  const value = object(raw)
  if (Object.keys(value).some(key => !folderKeys.includes(key))) throw new Error(tr('폴더 정보를 확인해 주세요.'))
  const name = typeof value.name === 'string' ? value.name.trim() : '', emoji = typeof value.emoji === 'string' ? value.emoji : ''
  if (!name || name.length > 512 || emoji.length > 32 || !Number.isInteger(value.order) || (value.order as number) < 0 || (value.order as number) > 10000) throw new Error(tr('폴더 이름을 확인해 주세요.'))
  const folder = { id: identifier(value.id), name, emoji, order: value.order as number } as ChatFolder
  for (const key of listKeys) folder[key] = folderChatIds(value[key])
  for (const key of flagKeys) {
    if (typeof value[key] !== 'boolean') throw new Error(tr('폴더 설정을 확인해 주세요.'))
    folder[key] = value[key] as boolean
  }
  return folder
}
export function chatFolderOrder(raw: unknown): string[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > maxFolders) throw new Error(tr('폴더 순서를 확인해 주세요.'))
  const ids = raw.map(identifier)
  if (new Set(ids).size !== ids.length) throw new Error(tr('폴더 순서를 확인해 주세요.'))
  return ids
}

const leadingEmoji = /^(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})*)*)/u
// FolderEditView.parseEmojiAndName: "💼 직장" -> emoji 💼, name 직장; an emoji alone keeps it as the name.
export function splitFolderName(input: string): { emoji: string; name: string } {
  const trimmed = input.trim(), emoji = leadingEmoji.exec(trimmed)?.[0] ?? ''
  if (!emoji) return { emoji: '', name: trimmed }
  const rest = trimmed.slice(emoji.length).trim()
  return { emoji, name: rest || emoji }
}
// FolderEditView.init: emoji and name shown as one field.
export function folderEditName(folder: ChatFolder): string {
  const name = folder.name.trim()
  return !folder.emoji || name.startsWith(folder.emoji) ? name : `${folder.emoji} ${name}`
}
// ChatListView.displayFolderName: the name without a repeated leading emoji.
export function folderPlainName(folder: ChatFolder): string {
  const name = folder.name.trim()
  return folder.emoji && name.startsWith(folder.emoji) ? name.slice(folder.emoji.length).trim() : name
}
export function folderTitle(folder: ChatFolder): string { return [folder.emoji, folderPlainName(folder)].filter(Boolean).join(' ') || tr('폴더') }

// MorseChatListFolderPredicate.contains
export function folderContains(dialog: DialogSummary, folder: ChatFolder, context: { uid: string; contacts: ReadonlySet<string> }, unread: number): boolean {
  if (folder.chatIds.includes(dialog.id)) return true
  if (folder.excludeChatIds.includes(dialog.id)) return false
  if (folder.excludeMuted && dialog.muted) return false
  if (folder.excludeRead && unread <= 0) return false
  if (folder.excludeArchived && dialog.archived) return false
  return folderTakesKind(dialog, folder, context)
}
// Whether the folder takes such a chat by itself, without the chat being put into it. contacts null: not read yet — it may take it as either.
export function folderTakesKind(dialog: DialogSummary, folder: ChatFolder, context: { uid: string; contacts: ReadonlySet<string> | null }): boolean {
  if (dialog.discussion) return folder.includeChannels
  if (dialog.kind === 'group') return folder.includeGroups
  // The room of one's own stands with the contacts (contracts/1150 §5-4); an official notice room, with nobody else in it either, does not.
  if (dialog.id === `memo_${context.uid}`) return folder.includeContacts
  if (!context.contacts) return folder.includeContacts || folder.includeNonContacts
  const partner = dialog.participantUids.find(uid => uid !== context.uid)
  return partner && context.contacts.has(partner) ? folder.includeContacts : folder.includeNonContacts
}

// #1037 (contracts/1038-list-selection-folder.md §2, as on the phones): the folder with a chat put in or taken out, never a toggle. Put in, it is no
// longer left out; taken out, one the folder would still take by its kind is left out — else it stood there as before — and leaves the folder's pins.
export function folderWith(folder: ChatFolder, chatId: string, put: boolean, byKind: boolean): ChatFolder {
  const others = (ids: string[]): string[] => ids.filter(id => id !== chatId)
  return put ? { ...folder, chatIds: folder.chatIds.includes(chatId) ? folder.chatIds : [...folder.chatIds, chatId], excludeChatIds: others(folder.excludeChatIds) }
    : { ...folder, chatIds: others(folder.chatIds), pinnedChatIds: others(folder.pinnedChatIds), excludeChatIds: byKind ? [...others(folder.excludeChatIds), chatId] : folder.excludeChatIds }
}

// #1079: one change to the folders, as it is kept until the server has it, and the list with it. A folder gone meanwhile stays gone.
export type FolderChange = { kind: 'save'; folder: ChatFolder; create: boolean } | { kind: 'delete'; folderId: string } | { kind: 'order'; folderIds: string[] }
export function withFolderChange(folders: ChatFolder[], change: FolderChange): ChatFolder[] {
  const next = change.kind === 'delete' ? folders.filter(item => item.id !== change.folderId)
    : change.kind === 'order' ? folders.map(item => { const at = change.folderIds.indexOf(item.id); return at < 0 ? item : { ...item, order: at } })
      : change.create ? [...folders.filter(item => item.id !== change.folder.id), change.folder] : folders.map(item => item.id === change.folder.id ? change.folder : item)
  return next.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}

// backlog #255 (contracts/secret-chat-local-only.md): a secret chat never goes into the account's server folders — its id
// (secret2_<session>) would tell the server the folder, its name and the pin, and outlive the session there.
export const secretChatIdPattern = /^secret2?_/
export function folderWithout(folder: ChatFolder, drop: (chatId: string) => boolean): ChatFolder {
  return { ...folder, chatIds: folder.chatIds.filter(id => !drop(id)), excludeChatIds: folder.excludeChatIds.filter(id => !drop(id)), pinnedChatIds: folder.pinnedChatIds.filter(id => !drop(id)) }
}
