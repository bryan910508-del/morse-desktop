// #761 (reports/server/2026-12-24-761-discussion-restore.md): the people taken out of a channel's discussion room, for its owner and the admins who manage
// its people, and letting one of them back — Telegram's «Removed users» (tdesktop edit_participants_box.cpp, Role::Kicked). Let back is not added again:
// the person may join the room once more.
import { identifier, object } from './validation'
import { tr } from './i18n'

export interface DiscussionBan { uid: string; name: string }
export interface DiscussionRestore { channelId: string; uid: string }
export const discussionBansRequest = (raw: unknown): string => identifier(raw)
export function discussionRestore(raw: unknown): DiscussionRestore {
  const value = object(raw)
  if (Object.keys(value).some(key => key !== 'channelId' && key !== 'uid')) throw new Error(restoreFailed())
  return { channelId: identifier(value.channelId), uid: identifier(value.uid) }
}
// Taking someone out: a group's owner takes out anyone else; of a discussion, whoever manages the channel's people does, but not the channel's owner (the server's
// removeChannelDiscussionMember asks the same, and refuses one admin taking out another).
export function takesOut(room: { discussion: boolean; owner: boolean; managesPeople: boolean | undefined; createdBy: string | null | undefined }, member: { uid: string; self: boolean }): boolean {
  return !member.self && (room.discussion ? room.managesPeople === true && member.uid !== room.createdBy : room.owner)
}
export const takeOutQuestion = (name: string, discussion: boolean): { title: string; text: string } => discussion
  ? { title: tr('{0}님을 토론방에서 내보낼까요?', [name]), text: tr('채널 구독은 그대로이고, 다시 허용하기 전에는 토론방에 들어올 수 없어요.') }
  : { title: tr('멤버 내보내기'), text: tr('{0}님을 그룹에서 내보낼까요?', [name]) }
export const restoreFailed = (): string => tr('바꾸지 못했어요. 연결을 확인해 주세요.')

// One page of the server's answer, in the order of the ids; `next` is asked for the page behind it.
export interface DiscussionBansPage { rows: { uid: string; name: string; gone: boolean; at: number | null }[]; next: string | null }
export function discussionBansPage(answer: Record<string, unknown>): DiscussionBansPage {
  if (!Array.isArray(answer.members)) throw new Error('Invalid answer')
  return { next: answer.next === undefined || answer.next === null ? null : identifier(answer.next), rows: answer.members.map(raw => {
    const row = object(raw)
    return { uid: identifier(row.uid), name: typeof row.displayName === 'string' ? row.displayName.trim() : '', gone: row.accountDeleted === true, at: typeof row.removedAt === 'number' ? row.removedAt : null }
  }) }
}
// The last one taken out first; an account that is gone has nobody to let back.
export function discussionBanRows(rows: DiscussionBansPage['rows']): DiscussionBan[] {
  return rows.filter(row => !row.gone).sort((one, other) => (other.at ?? -1) - (one.at ?? -1)).map(({ uid, name }) => ({ uid, name }))
}
