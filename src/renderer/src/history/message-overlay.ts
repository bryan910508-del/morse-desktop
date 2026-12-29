// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useSyncExternalStore } from 'react'
import { comparePosition, type ChatMessage, type MessagePoll, type MessagePosition } from '../../../shared/model'
import type { MessageActionsSnapshot, ReactionSummary } from '../../../shared/message-actions'
import { messageContent } from '../../../shared/message-content'
import { checksOver, checksStand } from '../../../shared/note-message'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { rememberReaction } from '../app/quick-reaction'
import { tr } from '../../../shared/i18n'

// HistoryItem local state: an edit, delete or reaction is shown immediately.
// The durable action queue in main applies it; a failed edit, reaction, vote or delete restores the item (a delete since
// review 11-30 15:3x, below).
type Change = { id: string; kind: 'edit'; text: string; version: string; seen: string; own?: string; over?: number } | { id: string; kind: 'delete'; version: string; position: MessagePosition | null } | { id: string; kind: 'reaction'; reactions: ReactionSummary[]; version: string; own: string | undefined }
  | { id: string; kind: 'poll-vote'; poll: MessagePoll; before: MessagePoll; version: string; over?: number }
  | { id: string; kind: 'note-checks'; checks: Record<string, boolean>; over?: number }
// Under the account that asked: two of one computer may be in the same room, and what one waits for is not the other's.
const changes = new Map<string, Change>()
let revision = 0
const listeners = new Set<() => void>()
function touch(): void { revision++; for (const listener of [...listeners]) listener() }
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useMessageOverlay(): number { return useSyncExternalStore(subscribe, () => revision) }
const roomKey = (accountUid: string, chatId: string): string => `${accountUid}\n${chatId}/`
const key = (accountUid: string, chatId: string, messageId: string): string => `${roomKey(accountUid, chatId)}${messageId}`
// #1172: lines checked in a note stand beside whatever else waits for the same message.
const linesMark = '\nlines', linesKey = (accountUid: string, chatId: string, messageId: string): string => `${key(accountUid, chatId, messageId)}${linesMark}`
const messageOf = (part: string): string => part.endsWith(linesMark) ? part.slice(0, -linesMark.length) : part

// B101 (§34): a message deleted for everyone is gone from this device at once and stays gone — whatever else changes
// on the server copy meanwhile (a reaction, a read mark) — until the delete lands (the copy disappears). tdesktop
// destroys the item in the same pass as the request (data/data_histories.cpp:1019-1030) and its request's fail is
// only `finish` (:797-801, nothing put back). Review 11-30 15:3x (security map): a delete the queue reports as failed —
// the server refused it (a member of a group deleting someone else's message, 2-02) — is said in a toast and the message
// comes back, as an edit does, with the list line it moved (session.ts, ChatListTops.forget); B165 kept it gone until
// the app was opened again. An edit or a reaction still gives way to a newer copy.
// #456: an edit stays shown over a copy that moved without its words changing, until they do. #906: this account's own words and
// reactions may be kept apart from the message, and move without it. Nor does it stay once it is over (`over`, when the queue was seen to have no more of
// it, and this much for the listen behind the answer): the old words are then what the message was set back to elsewhere while its room was left.
const overRest = 5000
const superseded = (change: Exclude<Change, { kind: 'delete' }>, message: ChatMessage): boolean =>
  // The lines stand as they were pressed until the message says the same, or the queue is done with them.
  change.kind === 'note-checks' ? !message.note || checksStand(message.note.checks, change.checks) || (change.over !== undefined && Date.now() - change.over >= overRest) :
  // #1192: the room's copy moves before this account's own answer for it is read again, and may move for another's vote or a reaction: the
  // vote stands until the answer read says the same, or the queue is done with it (then the answer was changed on another device).
  change.kind === 'poll-vote' ? change.version !== message.version && (!message.poll || String(message.poll.mine) === String(change.poll.mine) && message.poll.mine !== null || (change.over !== undefined && Date.now() - change.over >= overRest)) :
  change.kind === 'edit' ? (change.version !== message.version || change.own !== message.ownWords) && (messageContent(message) !== change.seen || (change.over !== undefined && Date.now() - change.over >= overRest))
    : change.version !== message.version || (change.kind === 'reaction' && change.own !== message.ownReactions)
// The numbers of the room's copy as soon as they moved (this vote is in them, or another's is); until then the ones shown when it was pressed.
function pollOver(poll: MessagePoll, change: Extract<Change, { kind: 'poll-vote' }>): MessagePoll {
  const moved = poll.totalVoters !== change.before.totalVoters || String(poll.voteCounts) !== String(change.before.voteCounts)
  return { ...poll, mine: change.poll.mine, ...(moved ? {} : { voteCounts: change.poll.voteCounts, totalVoters: change.poll.totalVoters }) }
}
export function overlayMessage(accountUid: string, message: ChatMessage): ChatMessage | null {
  const lines = message.note ? changes.get(linesKey(accountUid, message.chatId, message.id)) : undefined
  if (lines?.kind === 'note-checks' && !superseded(lines, message)) message = { ...message, note: { ...message.note!, checks: checksOver(message.note!.checks, lines.checks, accountUid) } }
  const change = changes.get(key(accountUid, message.chatId, message.id))
  if (!change) return message
  if (change.kind === 'delete') return null
  if (superseded(change, message)) return message
  if (change.kind === 'edit') return { ...message, text: change.text, edited: true }
  if (change.kind === 'poll-vote') return { ...message, poll: message.version === change.version ? change.poll : pollOver(message.poll!, change) }
  if (change.kind === 'note-checks') return message
  return { ...message, reactions: change.reactions }
}

// #804: a message deleted from the room's «미디어» may be older than what the chat has loaded; its not being there says nothing of the delete.
const outside = (position: MessagePosition, messages: readonly ChatMessage[], newerAvailable: boolean): boolean => messages.length > 0 &&
  (comparePosition(position, messages[0]!.position) < 0 || (newerAvailable && comparePosition(position, messages[messages.length - 1]!.position) > 0))
// #934: `current` — the page is what the server has now. One still loading (empty), or kept from before the room was left, does not say that a copy is gone:
// taken for that, it let go of a delete still waiting, and the message came back with the server's page until the delete landed.
export function reconcileMessages(accountUid: string, chatId: string, messages: readonly ChatMessage[], newerAvailable = false, current = true): void {
  let changed = false
  const held = new Map(messages.map(message => [message.id, message])), room = roomKey(accountUid, chatId)
  for (const [id, change] of changes) {
    if (!id.startsWith(room)) continue
    const message = held.get(messageOf(id.slice(room.length)))
    // The server copy moved to a new version: it is now authoritative — except for a delete, which ends only when the
    // copy is gone (B101).
    if (change.kind === 'delete' ? current && change.position !== null && message === undefined && !outside(change.position, messages, newerAvailable) : message !== undefined && superseded(change, message)) { changes.delete(id); changed = true }
  }
  if (changed) touch()
}

// An uncertain edit or delete is never sent again on its own: main checks it (and repeats
// the same conditional write when nothing changed) only when the user asks. A reaction or a
// vote is never left uncertain: main sends it again under its revision until the server answers.
const notified = new Set<string>()
// `refused`: an edit that did not go, whatever the reason, also one from before the app was opened again — its words go back to the edit box (#456;
// contracts/414-edit-command.md §3).
export function reconcileActions(accountUid: string, chatId: string, snapshot: MessageActionsSnapshot, refused?: (messageId: string, text: string) => void): void {
  const waits = new Set(snapshot.items.map(item => item.id)), room = roomKey(accountUid, chatId)
  for (const [id, change] of changes) {
    if ((change.kind !== 'edit' && change.kind !== 'note-checks' && change.kind !== 'poll-vote') || !id.startsWith(room)) continue
    if (waits.has(change.id)) delete change.over
    else if (snapshot.ready && change.over === undefined) { change.over = Date.now(); setTimeout(touch, overRest) }
  }
  for (const item of snapshot.items) {
    // #934: a delete the queue still has from before the app was started again hides its message as it did when it was made. Where it stands is not known
    // here, so no page lets go of it; it ends with a refusal, below.
    if (item.kind === 'delete' && item.state !== 'failed' && !changes.has(key(accountUid, chatId, item.messageId))) { changes.set(key(accountUid, chatId, item.messageId), { id: item.id, kind: 'delete', version: '', position: null }); touch() }
    if (item.state === 'uncertain') {
      if (item.busy || notified.has(item.id)) continue
      notified.add(item.id)
      controller.toast(item.reason || tr('메시지 변경 결과를 확인하지 못했습니다.'), 'default', { label: tr('확인', [], 'check'), run: () => {
        notified.delete(item.id)
        void window.morse.checkMessageAction(accountUid, chatId, item.id).catch(reason => controller.toast(errorText(reason, tr('결과를 확인하지 못했습니다.')), 'error'))
      } })
      continue
    }
    if (item.state !== 'failed') continue
    const id = (item.kind === 'note-checks' ? linesKey : key)(accountUid, chatId, item.messageId), change = changes.get(id)
    if (change?.id === item.id) { changes.delete(id); touch() }
    if (item.words) refused?.(item.messageId, item.words)
    controller.toast(item.reason || tr('메시지 변경을 적용하지 못했습니다.'), 'error')
    void window.morse.dismissMessageAction(accountUid, chatId, item.id).catch(() => {})
  }
}

// `quiet`: the caller says a failure itself (several at once, said once); the change is put back all the same.
async function mutate(accountUid: string, message: ChatMessage, change: Change, request: { kind: 'edit'; text: string } | { kind: 'delete' } | { kind: 'reaction'; reactions: string[] } | { kind: 'poll-vote'; options: number[] } | { kind: 'note-checks'; checks: Record<string, boolean> }, quiet = false): Promise<boolean> {
  const id = (change.kind === 'note-checks' ? linesKey : key)(accountUid, message.chatId, message.id)
  changes.set(id, change); touch()
  try { await window.morse.mutateMessage(accountUid, message.chatId, { id: change.id, messageId: message.id, version: message.version, seen: messageContent(message), ...request }); return true }
  catch (error) {
    if (changes.get(id)?.id === change.id) { changes.delete(id); touch() }
    if (!quiet) controller.toast(errorText(error, tr('메시지 변경을 저장하지 못했습니다.')), 'error')
    return false
  }
}

export function editMessage(accountUid: string, message: ChatMessage, text: string): Promise<boolean> {
  const change: Change = { id: crypto.randomUUID(), kind: 'edit', text, version: message.version, seen: messageContent(message), own: message.ownWords }
  return mutate(accountUid, message, change, { kind: 'edit', text })
}
export function deleteMessage(accountUid: string, message: ChatMessage, quiet = false): Promise<boolean> {
  return mutate(accountUid, message, { id: crypto.randomUUID(), kind: 'delete', version: message.version, position: message.position }, { kind: 'delete' }, quiet)
}
// A vote shows at once, with this account's own choice and its own tally moved, and gives way to the
// room's copy when that copy changes. Telegram does the same (TelegramMediaPoll is replaced when the
// server's results arrive), and the counts shown meanwhile are only ever this account's own change.
export function votePoll(accountUid: string, message: ChatMessage, options: number[]): Promise<boolean> {
  const poll = message.poll
  if (!poll || poll.closed || poll.mine === null) return Promise.resolve(false)
  const chosen = [...new Set(options)].sort((a, b) => a - b)
  const mine = poll.mine
  const voteCounts = poll.voteCounts.map((count, index) => {
    const had = mine.includes(index), has = chosen.includes(index)
    return Math.max(0, count + (has && !had ? 1 : !has && had ? -1 : 0))
  })
  // totalVoters counts people, not votes: it moves only when this account joins or leaves the poll.
  const totalVoters = Math.max(0, poll.totalVoters + (chosen.length && !mine.length ? 1 : !chosen.length && mine.length ? -1 : 0))
  const change: Change = { id: crypto.randomUUID(), kind: 'poll-vote', version: message.version,
    poll: { ...poll, mine: chosen, voteCounts, totalVoters }, before: poll }
  return mutate(accountUid, message, change, { kind: 'poll-vote', options: chosen })
}
// #1172: one line of a note, for everyone in the room. What was pressed before and still waits goes with it, as the queue puts them together.
export function checkNoteLine(accountUid: string, message: ChatMessage, line: number, done: boolean): Promise<boolean> {
  const waiting = changes.get(linesKey(accountUid, message.chatId, message.id)), checks = { [String(line)]: done }
  return mutate(accountUid, message, { id: crypto.randomUUID(), kind: 'note-checks', checks: { ...(waiting?.kind === 'note-checks' ? waiting.checks : {}), ...checks } }, { kind: 'note-checks', checks })
}
export function toggleReaction(accountUid: string, message: ChatMessage, emoji: string): Promise<boolean> {
  const selected = new Set(message.reactions.filter(reaction => reaction.selected).map(reaction => reaction.emoji))
  const adding = !selected.has(emoji)
  if (adding) selected.add(emoji); else selected.delete(emoji)
  if (selected.size > 20) { controller.toast(tr('반응은 20개까지 선택할 수 있습니다.'), 'error'); return Promise.resolve(false) }
  if (adding) rememberReaction(accountUid, emoji)
  const me = { uid: accountUid, name: tr('나') }
  const reactions = message.reactions.map(reaction => reaction.emoji === emoji ? { ...reaction, selected: adding, count: Math.max(0, reaction.count + (adding ? 1 : -1)),
    users: adding ? [me, ...(reaction.users ?? []).filter(user => user.uid !== accountUid)] : reaction.users?.filter(user => user.uid !== accountUid) } : reaction).filter(reaction => reaction.count > 0)
  if (adding && !message.reactions.some(reaction => reaction.emoji === emoji)) reactions.push({ emoji, count: 1, selected: true, users: [me] })
  const change: Change = { id: crypto.randomUUID(), kind: 'reaction', reactions, version: message.version, own: message.ownReactions }
  return mutate(accountUid, message, change, { kind: 'reaction', reactions: [...selected].sort() })
}
