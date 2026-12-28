// Backlog #118 (contracts/group-invite-link.md; server morse-group-invite.js, 4f6462e1): a group's invite links. The owner
// makes them (tdesktop ui/boxes/edit_invite_link.cpp EditInviteLinkBox: an end, a number of uses, a name), lists, copies
// and revokes them; anyone signed in opens one — the group shown first (api/api_chat_invite.cpp CheckChatInvite →
// ConfirmInviteBox), then joined (SubmitChatInvite). What goes over IPC and what the server answers is checked here.
import { tr } from './i18n'
import { isMorseWebHost, morseWebHosts } from './text-links'

export interface GroupInviteLink { token: string; url: string; title: string; createdAt: number | null; expiresAt: number | null; usageLimit: number; usedCount: number; revoked: boolean }
export interface GroupInvitePreview { name: string; photoURL: string | null; memberCount: number; alreadyMember: boolean; chatId: string | null }
// `historyFrom` (#477, contracts/group-invite-link.md §10-3): nothing up to the end of this millisecond is shown; not there when the group shows its past.
export interface GroupInviteJoin { chatId: string; joined: boolean; historyFrom?: number }
export interface GroupInviteRequest { chatId: string; expiresInSeconds: number; usageLimit: number; title: string }

// The ends the server takes (EXPIRES): an hour, a day, a week, none (tdesktop offers its own list and a custom date).
export const groupInviteExpiries: readonly number[] = [3600, 86400, 604800, 0]
// The numbers of uses offered: any, or a limit (tdesktop's usage options with «no limit» first, edit_invite_link.cpp:320-322).
export const groupInviteUsageOptions: readonly number[] = [0, 1, 10, 50, 100]
export const groupInviteUsageMax = 100000
// P2 gaps-15 #11 (tdesktop «custom», edit_invite_link.cpp:318-327): a typed number of uses — whole people, from 1 to the server's most.
export function groupInviteCustomUsage(raw: string): number {
  const value = Math.trunc(Number(raw))
  return Number.isFinite(value) ? Math.min(groupInviteUsageMax, Math.max(1, value)) : 1
}
// The name only the owner sees (tdesktop kMaxLabelLength, edit_invite_link.cpp:33; the server's TITLE_MAX).
export const groupInviteTitleMax = 32
const tokenPattern = /^[A-Za-z0-9]{22}$/
const chatIdPattern = /^[A-Za-z0-9_-]{1,160}$/

// The token from a link as pasted or pressed: https://…/g/{token}, morse:// or talky://g/{token}, or the token alone.
export function groupInviteToken(raw: string): string {
  const value = typeof raw === 'string' && raw.length <= 2048 ? raw.trim() : ''
  if (tokenPattern.test(value)) return value
  const match = /^(?:https:\/\/([^/?#]+)\/g\/|(?:morse|talky):\/\/g\/)([A-Za-z0-9]{22})$/.exec(value)
  // Backlog #180: at either of Morse's hosts.
  if (match && (match[1] === undefined || isMorseWebHost(match[1]))) return match[2]!
  throw new Error(tr('초대 링크를 확인해 주세요.'))
}

export function groupInviteRequest(raw: unknown): GroupInviteRequest {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const chatId = typeof value.chatId === 'string' && chatIdPattern.test(value.chatId) ? value.chatId : ''
  const expiresInSeconds = value.expiresInSeconds, usageLimit = value.usageLimit
  const title = typeof value.title === 'string' ? value.title.trim() : null
  if (!chatId || typeof expiresInSeconds !== 'number' || !groupInviteExpiries.includes(expiresInSeconds) || typeof usageLimit !== 'number' ||
    !Number.isInteger(usageLimit) || usageLimit < 0 || usageLimit > groupInviteUsageMax || title === null || title.length > groupInviteTitleMax)
    throw new Error(tr('초대 링크 설정을 다시 확인해 주세요.'))
  return { chatId, expiresInSeconds, usageLimit, title }
}

const bad = (): never => { throw new Error(tr('초대 링크를 처리하지 못했어요. 연결을 확인해 주세요.')) }
// Backlog #180: the server's link is taken at either of Morse's hosts, for this very token, and is shown and sent as it was
// given — the server moves its groups' links to the new address on a day of its own.
const serverLink = (url: unknown, token: string): string => morseWebHosts.map(host => `https://${host}/g/${token}`).find(link => link === url) ?? bad()
const millis = (value: unknown): number | null => value === null || value === undefined ? null : typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : bad()
const count = (value: unknown): number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 1e9 ? value : bad()

export function readGroupInviteLinks(raw: unknown): GroupInviteLink[] {
  const links = raw && typeof raw === 'object' ? (raw as { links?: unknown }).links : undefined
  if (!Array.isArray(links) || links.length > 100) return bad()
  return links.map(item => {
    const link = item && typeof item === 'object' ? item as Record<string, unknown> : bad()
    const token = typeof link.token === 'string' && tokenPattern.test(link.token) ? link.token : bad()
    const url = serverLink(link.url, token)
    const title = typeof link.title === 'string' && link.title.length <= groupInviteTitleMax ? link.title : bad()
    if (typeof link.revoked !== 'boolean') bad()
    return { token, url, title, createdAt: millis(link.createdAt), expiresAt: millis(link.expiresAt), usageLimit: count(link.usageLimit), usedCount: count(link.usedCount), revoked: link.revoked as boolean }
  })
}

export function readGroupInviteLink(raw: unknown): Pick<GroupInviteLink, 'token' | 'url' | 'expiresAt' | 'usageLimit'> {
  const link = raw && typeof raw === 'object' ? raw as Record<string, unknown> : bad()
  const token = typeof link.token === 'string' && tokenPattern.test(link.token) ? link.token : bad()
  return { token, url: serverLink(link.url, token), expiresAt: millis(link.expiresAt), usageLimit: count(link.usageLimit) }
}

// The preview shows only what the server gives someone not yet in the group; a member is told the room to open.
export function readGroupInvitePreview(raw: unknown): GroupInvitePreview {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : bad()
  const name = typeof value.name === 'string' ? value.name.slice(0, 256) : bad()
  const photo = value.photoURL
  const photoURL = photo === null || photo === undefined || photo === '' ? null : typeof photo === 'string' && /^https:\/\//.test(photo) && photo.length <= 2048 ? photo : bad()
  if (typeof value.alreadyMember !== 'boolean') bad()
  const chatId = value.alreadyMember ? (typeof value.chatId === 'string' && chatIdPattern.test(value.chatId) ? value.chatId : bad()) : null
  return { name, photoURL, memberCount: count(value.memberCount), alreadyMember: value.alreadyMember as boolean, chatId }
}

export function readGroupInviteJoin(raw: unknown): GroupInviteJoin {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : bad()
  const chatId = typeof value.chatId === 'string' && chatIdPattern.test(value.chatId) ? value.chatId : bad()
  if (typeof value.joined !== 'boolean') bad()
  const from = value.historyFrom
  return { chatId, joined: value.joined as boolean, ...(typeof from === 'number' && Number.isSafeInteger(from) && from > 0 ? { historyFrom: from } : {}) }
}

// The server's own order (refusalOf): revoked and ended are one «expired» there; used up after.
export function groupInviteState(link: GroupInviteLink, now: number): 'live' | 'expired' | 'revoked' | 'used-up' {
  if (link.revoked) return 'revoked'
  if (link.expiresAt !== null && link.expiresAt <= now) return 'expired'
  if (link.usageLimit > 0 && link.usedCount >= link.usageLimit) return 'used-up'
  return 'live'
}

// What a refusal says (contract §2-1 table, §2-2 account checks, create's limits). tdesktop shows one «invalid or has
// expired» (lng_group_invite_bad_link) and «no room» (lng_group_invite_no_room) as a toast (api_chat_invite.cpp:180-190).
export function groupInviteRefusalText(reason: string): string {
  switch (reason) {
    case 'BAD_TOKEN': case 'INVITE_INVALID': return tr('초대 링크가 올바르지 않아요.')
    case 'INVITE_EXPIRED': return tr('초대 링크가 만료되었거나 취소되었어요.')
    case 'INVITE_USED_UP': return tr('이 초대 링크는 사용 횟수를 다 썼어요.')
    case 'USER_REMOVED': return tr('이 그룹에서 내보내져서 링크로 다시 들어갈 수 없어요.')
    case 'CHAT_RESTRICTED': return tr('이 그룹은 지금 들어갈 수 없어요.')
    case 'GROUP_FULL': return tr('그룹 인원이 가득 찼어요.')
    case 'RATE_LIMITED': return tr('잠시 후 다시 시도해 주세요.')
    case 'ACCOUNT_UNAVAILABLE': return tr('이 계정으로는 그룹에 들어갈 수 없어요.')
    case 'ACCOUNT_RESTRICTED': return tr('지금은 초대 링크를 쓸 수 없어요.')
    case 'NOT_OWNER': return tr('방장만 초대 링크를 관리할 수 있어요.')
    case 'NOT_GROUP': return tr('이 대화에서는 초대 링크를 쓸 수 없어요.')
    case 'TOO_MANY_LINKS': return tr('쓸 수 있는 초대 링크는 20개까지 만들 수 있어요.')
    default: return tr('초대 링크를 처리하지 못했어요. 연결을 확인해 주세요.')
  }
}
