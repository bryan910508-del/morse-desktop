import { identifier, object } from './validation'
import { tr } from './i18n'
import { chatTarget, forwardComment } from './forward'
import { channelInviteQuery, isMorseWebHost, morseWebHost } from './text-links'
export interface ChannelShareRequest { requestId: string; channelId: string; channelVersion: string; post?: { id: string; revision: string } }
export function channelShareRequest(raw: unknown): ChannelShareRequest {
  const v = object(raw)
  if (Object.keys(v).some(k => !['requestId', 'channelId', 'channelVersion', 'post'].includes(k)) || typeof v.channelVersion !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(v.channelVersion)) throw new Error(tr('현재 공개 채널에서 공유 링크를 다시 선택해 주세요.'))
  let post: ChannelShareRequest['post']
  if (v.post !== undefined) {
    const p = object(v.post)
    if (Object.keys(p).some(k => !['id', 'revision'].includes(k)) || typeof p.revision !== 'string' || !/^[a-f0-9]{64}$/.test(p.revision)) throw new Error(tr('현재 공개 게시물에서 공유 링크를 다시 선택해 주세요.'))
    post = { id: identifier(p.id), revision: p.revision }
  }
  return { requestId: identifier(v.requestId), channelId: identifier(v.channelId), channelVersion: v.channelVersion, ...(post ? { post } : {}) }
}
// Review 11-24 19:2x (B585 (다), step 1): a channel post forwarded into chats goes as its share card, each chat's own text —
// as iOS ChannelChatForwardView and Android forwardShare send it. A post of the channel (never the channel alone), one to
// a hundred chats (maxChannelForwardTargets, below), each chat and each new id once, no inquiry room. Step 1b: contacts with no chat in the
// list too (iOS selectedContactIds, B32) — each one's 1:1 is found or made in main; a hundred in all.
// Review 11-25 11:4x (three apps alike) set twenty. #2 상한 풂 (handoff/analysis-forward-limit-1126.md §4 · §7): a hundred — the
// server's repeat window for a post's share (100 a minute per post) — while Telegram picks with no bound and lets the
// server's FLOOD_WAIT slow the sends (tdesktop share_box.cpp:1593-1600 @42f8a36d4). A message forward is bound only by the
// forward job's (forward.ts maxForwardTargets, #53 ⑤).
export const maxChannelForwardTargets = 100
export interface ChannelPostForwardRequest { id: string; share: ChannelShareRequest & { post: { id: string; revision: string } }; targets: { chatId: string; messageId: string }[]; contacts: { uid: string; messageId: string }[]; comment?: string }
// #993 ⑦: the chosen ones it could not go to, as the box chose them — a chat, or a contact with no chat among the rows — which stay chosen there.
export interface ChannelPostForwarded { sent: number; unsent: { chats: string[]; contacts: string[] } }
export function channelPostForwardRequest(raw: unknown): ChannelPostForwardRequest {
  const v = object(raw), rawContacts = v.contacts === undefined ? [] : v.contacts
  if (Object.keys(v).some(k => !['id', 'share', 'targets', 'contacts', 'comment'].includes(k)) || !Array.isArray(v.targets) || !Array.isArray(rawContacts) ||
    !(v.targets.length + rawContacts.length) || v.targets.length + rawContacts.length > maxChannelForwardTargets) throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.'))
  const share = channelShareRequest(v.share), post = share.post
  if (!post) throw new Error(tr('현재 공개 게시물에서 공유 링크를 다시 선택해 주세요.'))
  const targets = v.targets.map(item => {
    const t = object(item)
    if (Object.keys(t).some(k => !['chatId', 'messageId'].includes(k))) throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.'))
    return { chatId: identifier(t.chatId), messageId: identifier(t.messageId) }
  })
  const contacts = rawContacts.map(item => {
    const c = object(item)
    if (Object.keys(c).some(k => !['uid', 'messageId'].includes(k))) throw new Error(tr('현재 연락처에서 다시 선택해 주세요.'))
    return { uid: identifier(c.uid), messageId: identifier(c.messageId) }
  })
  const ids = [...targets, ...contacts].map(t => t.messageId)
  if (new Set(targets.map(t => t.chatId)).size !== targets.length || new Set(contacts.map(c => c.uid)).size !== contacts.length || new Set(ids).size !== ids.length || targets.some(t => !chatTarget(t.chatId)))
    throw new Error(tr('전달할 수 없는 대화가 있습니다. 대상을 다시 선택해 주세요.'))
  return { id: identifier(v.id), share: { ...share, post }, targets, contacts, ...forwardComment(v.comment) }
}
export function channelShareURL(channelId: string, postId?: string): string {
  if (channelId === 'post') throw new Error(tr('이 채널 ID는 기존 공유 링크에서 지원하지 않습니다.'))
  return `https://${morseWebHost}/channel/${encodeURIComponent(identifier(channelId))}${postId === undefined ? '' : `/post/${encodeURIComponent(identifier(postId))}`}`
}

// #1214: an invitation's address and code as the phones write them (iOS ChannelService.createInvite, Android ChannelInvite.kt): six of the
// letters and digits that do not read alike.
export const channelInviteLetters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'
export function channelInviteURL(channelId: string, code: string): string { return `${channelShareURL(channelId)}?invite=${encodeURIComponent(identifier(code))}` }
// Only the owner makes one, and only where there is no address for anyone: a private channel the operator has not closed.
export function channelInvitable(channel: { status: string; owned: boolean; restricted: boolean; type: string }): boolean {
  return channel.status === 'ready' && channel.owned && !channel.restricted && (channel.type === 'private' || channel.type === 'invite')
}

// inviteCode (#590): an invitation's own, beside the plain address, for the server to show a closed channel to who holds it.
export interface PublicChannelLinkRequest { requestId: string; url: string; inviteCode?: string }
// #494: the code of a channel's invitation as the window hands it over with its «구독»; none is an ordinary join.
export function channelInviteCode(raw: unknown): string | undefined {
  if (raw === undefined) return undefined
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(raw)) throw new Error(tr('초대 링크를 확인해 주세요.'))
  return raw
}
// `inviteCode` only for an invitation's address (channelInviteQuery). Any other query is passed over, as on the phones.
export function publicChannelLinkTarget(raw: unknown): { channelId: string; postId: string | null; inviteCode?: string } {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error(tr('채널 공유 HTTPS 주소를 입력해 주세요.'))
  const text = raw.trim()
  let url: URL
  try { url = new URL(text) } catch { throw new Error(tr('채널 공유 HTTPS 주소를 입력해 주세요.')) }
  // Backlog #180: read at either of Morse's hosts; the address made from it is at the new one (channelShareURL).
  if (url.protocol !== 'https:' || !isMorseWebHost(url.hostname) || url.username || url.password || url.port || url.hash) throw new Error(tr('기존 채널 공유 HTTPS 주소만 열 수 있습니다.'))
  // Decide-86 L2 (iOS MorseDeepLinkParsing.swift:51-84): one trailing «/», as a web page may add it.
  const parts = url.pathname.replace(/(?<=[^/])\/$/, '').split('/')
  if (parts[1] !== 'channel' || !(parts.length === 3 || (parts.length === 5 && parts[3] === 'post'))) throw new Error(tr('채널 또는 게시물 공유 주소를 입력해 주세요.'))
  const id = identifier(parts[2]), postId = parts.length === 5 ? identifier(parts[4]) : null
  if (channelShareURL(id, postId ?? undefined).replace(`https://${morseWebHost}/`, `https://${url.hostname}/`) !== text.replace(/\/?(?:\?.*)?$/s, '').replace(/^https:\/\/[^/]+\//i, `https://${url.hostname}/`)) throw new Error(tr('채널 공유 주소를 변경 없이 입력해 주세요.'))
  const inviteCode = channelInviteQuery(url)
  return { channelId: id, postId, ...(inviteCode ? { inviteCode } : {}) }
}
export function publicChannelLinkRequest(raw: unknown): PublicChannelLinkRequest {
  const v = object(raw)
  if (Object.keys(v).some(k => !['requestId', 'url', 'inviteCode'].includes(k))) throw new Error(tr('채널 공유 주소를 다시 입력해 주세요.'))
  const target = publicChannelLinkTarget(v.url), inviteCode = target.inviteCode ?? channelInviteCode(v.inviteCode)
  return { requestId: identifier(v.requestId), url: channelShareURL(target.channelId, target.postId ?? undefined), ...(inviteCode ? { inviteCode } : {}) }
}

// Inspect a bounded number of exact tokens without fetching or repairing links.
export function publicSharingLinks(text: string): { urls: string[]; limited: boolean } {
  const urls = new Set<string>()
  if (!text || text.length > 30000) return { urls: [], limited: Boolean(text) }
  let examined = 0
  for (const match of text.matchAll(/(?:^|\s)(https:\/\/(?:talky-a38c3|morsemessenger)\.web\.app\/channel\/[^\s]+)/gi)) {
    if (++examined > 20) return { urls: [...urls], limited: true }
    try { const target = publicChannelLinkTarget(match[1]); if (!target.inviteCode) urls.add(channelShareURL(target.channelId, target.postId ?? undefined)) } catch { /* Preserve the original body without guessing corrected URLs. */ }
  }
  return { urls: [...urls], limited: false }
}

export function channelShareText(name: string, channelId: string, postId?: string): string {
  if (typeof name !== 'string' || !name.trim() || name.length > 512) throw new Error(tr('현재 채널 이름을 다시 확인해 주세요.'))
  return tr('📢 [{0}] 채널을 공유했어요\n{1}', [name, channelShareURL(channelId, postId)])
}
