// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
// Backlog #171 (contracts/group-add-privacy.md): who may put this account into a group, and what the one adding does when
// the server leaves someone out for it.
// - The rule is lastSeen's shape at users/{uid}.privacy.groupAdds (tdesktop settings_privacy_security.cpp:970-978,
//   Key::Invites). Nothing stored reads as «내 연락처» — the user's choice 12-02 21:2x (Telegram's is «모든 사람»).
// - A create or an add answers privacyUids, the people left out by their own rule (a subset of missingUids, which still
//   names everyone left out). They are offered the group's invite link, one 1:1 message each, as tdesktop's
//   ChatInviteForbidden box sends it (boxes/peers/add_participants_box.cpp:692-735); the blocked are not.
import type { PrivacyKey, PrivacyMode } from './account-tools'
import { identifier, object } from './validation'
import { tr } from './i18n'

export interface GroupLeftOut { missing: string[]; privacy: string[] }
export interface GroupInviteSendRequest { id: string; chatId: string; people: { uid: string; messageId: string }[] }
// One add asks for at most 99 (groupMembersRequest); a create the same.
export const groupInviteSendMax = 99

// #170 B photo: «내 연락처» too (B153 §2, the rule every account had).
export function privacyDefaultMode(key: PrivacyKey | string): PrivacyMode { return key === 'groupAdds' || key === 'photo' ? 'contacts' : 'everybody' }

function people(raw: unknown, within: readonly string[]): string[] {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > within.length) throw new Error('Invalid answer')
  const list = raw.map(identifier)
  if (new Set(list).size !== list.length || list.some(id => !within.includes(id))) throw new Error('Invalid answer')
  return list
}
// Review 11-30 19:3x ③ (missingUids) and #171 (privacyUids): an older server names neither, or missing alone.
export function groupLeftOut(rawMissing: unknown, rawPrivacy: unknown, asked: readonly string[]): GroupLeftOut {
  const missing = people(rawMissing, asked)
  return { missing, privacy: people(rawPrivacy, missing) }
}

// tdesktop sends the group's own link (:700-707, made when there is none). Here a link the owner already has is used only
// when it neither ends nor runs out — the people sent it must still be able to open it later; otherwise one is made.
export function reusableGroupInvite<T extends { url: string; expiresAt: number | null; usageLimit: number; usedCount: number; revoked: boolean }>(links: readonly T[], _now: number): T | null {
  return links.find(link => !link.revoked && link.expiresAt === null && link.usageLimit === 0) ?? null
}

export function groupInviteSendRequest(raw: unknown): GroupInviteSendRequest {
  const v = object(raw)
  if (Object.keys(v).some(key => !['id', 'chatId', 'people'].includes(key)) || !Array.isArray(v.people) || !v.people.length || v.people.length > groupInviteSendMax)
    throw new Error(tr('초대 링크를 보낼 사람을 다시 확인해 주세요.'))
  const list = v.people.map(item => {
    const p = object(item)
    if (Object.keys(p).some(key => !['uid', 'messageId'].includes(key))) throw new Error(tr('초대 링크를 보낼 사람을 다시 확인해 주세요.'))
    return { uid: identifier(p.uid), messageId: identifier(p.messageId) }
  })
  if (new Set(list.map(p => p.uid)).size !== list.length || new Set(list.map(p => p.messageId)).size !== list.length) throw new Error(tr('초대 링크를 보낼 사람을 다시 확인해 주세요.'))
  return { id: identifier(v.id), chatId: identifier(v.chatId), people: list }
}

// Only the group's owner makes its links (server morse-group-invite.js assertOwner); anyone else is told so, as tdesktop's
// lng_via_link_cant (add_participants_box.cpp:461-470).
export function groupInviteLinkAllowed(dialog: { createdBy?: string } | null, accountUid: string): boolean {
  return Boolean(dialog?.createdBy) && dialog!.createdBy === accountUid
}

// Bundle 0315 security pass P2: the people main may send a group's link to — those the server's own answer to this
// account's create or add left out by their rule (privacyUids; the blocked are never among them), for that group, for
// half an hour, each once. The window names whom to send to; main sends only to people on this list.
const offerLife = 30 * 60_000
export class GroupLinkOffers {
  private offers = new Map<string, { uids: Set<string>; until: number }>()
  remember(chatId: string, uids: readonly string[], now: number): void {
    if (!uids.length) return
    const held = this.offers.get(chatId), kept = held && now < held.until ? held.uids : new Set<string>()
    for (const uid of uids) kept.add(uid)
    this.offers.delete(chatId); this.offers.set(chatId, { uids: kept, until: now + offerLife })
    while (this.offers.size > 64) this.offers.delete(this.offers.keys().next().value!)
  }
  allows(chatId: string, uids: readonly string[], now: number): boolean {
    const held = this.offers.get(chatId)
    return Boolean(held && now < held.until && uids.length && uids.every(uid => held.uids.has(uid)))
  }
  spend(chatId: string, uids: readonly string[]): void {
    const held = this.offers.get(chatId)
    if (!held) return
    for (const uid of uids) held.uids.delete(uid)
    if (!held.uids.size) this.offers.delete(chatId)
  }
}
