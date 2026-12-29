import { identifier, object, outgoingText } from './validation'
import { tr } from './i18n'
import { maxPollOptions } from './poll-draft'
import { maxMessageContent } from './message-content'
import { noteCheckSelection } from './note-message'

export type MessageActionKind = 'edit' | 'delete' | 'reaction' | 'poll-vote' | 'note-checks'
// users: who reacted (Telegram's WhoReacted, iOS MorseReactionPeer), up to 50, the viewer first.
// channel: this person speaks here as a channel (an inquiry room's operator, to the one who asked) — its name, picture and page.
export interface ReactionPerson { uid: string; name: string; channel?: { id: string; photo: string | null } }
export interface ReactionSummary { emoji: string; count: number; selected: boolean; users?: ReactionPerson[] }
export interface MessageActionRequest {
  id: string
  messageId: string
  version: string
  kind: MessageActionKind
  text?: string
  reactions?: string[]
  // Which options this account is choosing. An empty list takes the vote back, as the server reads it.
  options?: number[]
  // #1172: lines of a note and whether each is to be done.
  checks?: Record<string, boolean>
  // #456: the content of the message as the person saw it (message-content.ts); the queue keeps its digest.
  seen?: string
}
export interface MessageActionItem {
  id: string; messageId: string; kind: MessageActionKind; preview: string
  state: 'queued' | 'uncertain' | 'failed'; reason: string; busy: boolean
  // The words of an edit that did not go: they open again on the message as it is now.
  words?: string
}
export interface MessageActionsSnapshot { revision: number; ready: boolean; message: string; items: MessageActionItem[] }
export function reactionSelection(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length > 20 || raw.some(value => typeof value !== 'string' || !value.length || value.length > 32)) throw new Error(tr('반응은 20개까지 선택할 수 있습니다.'))
  return [...new Set(raw as string[])].sort()
}
// The options a vote chooses: each one a place in the poll's own list, each named once, in order — the
// same selection always reads the same way, which is what the repeat of a lost answer relies on.
export function pollVoteSelection(raw: unknown): number[] {
  if (!Array.isArray(raw) || raw.length > maxPollOptions ||
      raw.some(value => !Number.isInteger(value) || (value as number) < 0 || (value as number) >= maxPollOptions)) throw new Error(tr('투표할 선택지를 다시 골라 주세요.'))
  return [...new Set(raw as number[])].sort((a, b) => a - b)
}
export function actionRequest(raw: unknown): MessageActionRequest {
  const value = object(raw)
  if (!['edit', 'delete', 'reaction', 'poll-vote', 'note-checks'].includes(String(value.kind)) || typeof value.version !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(value.version)) throw new Error(tr('메시지를 다시 선택해 주세요.'))
  if (value.seen !== undefined && (typeof value.seen !== 'string' || value.seen.length > maxMessageContent)) throw new Error(tr('메시지를 다시 선택해 주세요.'))
  return { id: identifier(value.id), messageId: identifier(value.messageId), version: value.version, kind: value.kind as MessageActionKind,
    ...(value.kind === 'edit' ? { text: outgoingText(value.text) } : {}),
    ...(value.kind === 'reaction' ? { reactions: reactionSelection(value.reactions) } : {}),
    ...(value.kind === 'poll-vote' ? { options: pollVoteSelection(value.options) } : {}),
    ...(value.kind === 'note-checks' ? { checks: noteCheckSelection(value.checks) } : {}),
    ...(value.seen !== undefined ? { seen: value.seen as string } : {}) }
}
