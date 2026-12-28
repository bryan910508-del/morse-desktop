import type { DialogSummary } from '../../../shared/model'
import { desktop, useDesktop } from './store'
import { controller } from './ui'
import { waitFor } from './contacts'
import { Avatar } from '../ui/avatar'
import { searchFold } from '../../../shared/search'
import { tr } from '../../../shared/i18n'

// #1150 · #1151 (contracts/1150-self-row-contacts-pins.md): the messages kept for oneself are a 1:1 with oneself — this account's own picture and name
// and «나» beside it, wherever they are met: the chat list, the room, what is forwarded to, the contacts.
export const savedChatId = (accountUid: string): string => `memo_${accountUid}`

export interface OwnFace { name: string; url: string | null; bio: string }
export function useOwnFace(accountUid: string): OwnFace {
  const name = useDesktop(state => (state?.activeAccountUid === accountUid ? state.selfProfile?.profile?.displayName : '') || state?.accounts.find(item => item.uid === accountUid)?.displayName || '')
  const url = useDesktop(state => state?.activeAccountUid === accountUid && state.selfProfile?.photo.status === 'ready' ? state.selfProfile.photo.url : null)
  const bio = useDesktop(state => (state?.activeAccountUid === accountUid ? state.selfProfile?.profile?.bio : '') ?? '')
  return { name: name || tr('저장한 메시지'), url, bio }
}
export function SelfAvatar({ accountUid, size }: { accountUid: string; size: number }) {
  const own = useOwnFace(accountUid)
  return <Avatar name={own.name} url={own.url} size={size} />
}
// Read out as «저장한 메시지, 나»: the name alone is not told from another person of that name.
export function SelfName({ name, className = '' }: { name: string; className?: string }) {
  return <><span className="sr-only">{tr('저장한 메시지')}, {tr('나')}</span><span className={`ellipsis ${className}`.trimEnd()} aria-hidden="true">{name}</span><span className="self-badge" aria-hidden="true">{tr('나')}</span></>
}

export const savedNames = (name: string): string[] => [name, tr('저장한 메시지'), tr('나')]
export const savedMatches = (query: string, name: string): boolean => savedNames(name).some(item => searchFold(item).includes(searchFold(query)))

// With nothing in it, it is no row; what is being written or sent there is something.
export function savedRowShown(dialog: Pick<DialogSummary, 'preview' | 'draft' | 'sends' | 'topMessageId' | 'topCleared'>): boolean {
  return Boolean(dialog.preview || dialog.draft?.trim() || dialog.sends?.sending || dialog.sends?.failed || (dialog.topMessageId && !dialog.topCleared))
}
// As the list draws it: nothing there is unread, and nobody else writes there to be muted.
export function savedRow(dialog: DialogSummary, name: string): DialogSummary {
  return { ...dialog, title: name, unreadCount: 0, markedUnread: false, muted: false }
}

export async function openSavedChat(accountUid: string): Promise<void> {
  const chatId = savedChatId(accountUid), there = (): true | null => desktop.value?.dialogs.some(dialog => dialog.id === chatId) ? true : null
  if (!there()) {
    await window.morse.prepareMemoChat(accountUid)
    await waitFor(there, 15000, tr('저장한 메시지를 여는 데 시간이 걸리고 있습니다. 잠시 후 다시 눌러 주세요.'))
  }
  controller.openChat(chatId)
}
