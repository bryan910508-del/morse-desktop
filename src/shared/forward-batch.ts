import { chatTarget, forwardDrop, forwardSource, maxForwardTargets, type ForwardDrop, type ForwardSource } from './forward'
import { identifier, object } from './validation'
import { tr } from './i18n'

export const maxForwardMessages = 10
// What forwards may have waiting in the device queue: all that one of them can choose (it was the written messages' hundred, which ten messages into
// eleven chats went over with nothing waiting). Written messages are counted on their own (delivery.ts maxQueuedMessages).
export const maxForwardCopies = maxForwardMessages * maxForwardTargets
// Review 11-27 11:5x ③: one forward that alone is more than the queue holds (messages × chats, or a post's copies in every
// chat) is told why — more than can go at once — before anything is prepared; «대기 목록을 정리…» was about a list that
// may be empty. The queue's own check (delivery tables) still guards what is already waiting.
export function fitsAtOnce(rows: number): void {
  if (rows > maxForwardCopies) throw new Error(tr('한 번에 보낼 수 있는 양을 넘었어요. 메시지나 대화를 줄여 모두 {0}개 이내로 골라 주세요.', [maxForwardCopies]))
}
export interface ForwardBatchRequest {
  id: string
  sources: ForwardSource[]
  targets: { chatId: string; messageIds: string[] }[]
  // F-forward: tdesktop's forward options (forward.ts ForwardDrop), only when names are dropped.
  drop?: ForwardDrop
  // Contract «다름 6»: the share box's «무음 전송» (tdesktop ShareBox submit with options.silent); carried only when set.
  silent?: true
}
export function forwardBatchRequest(raw: unknown): ForwardBatchRequest {
  const value = object(raw)
  if (!Array.isArray(value.sources) || !value.sources.length || value.sources.length > maxForwardMessages ||
      !Array.isArray(value.targets) || !value.targets.length || value.targets.length > maxForwardTargets) throw new Error(tr('메시지는 {0}개, 전달 대상은 {1}개까지 선택해 주세요.', [maxForwardMessages, maxForwardTargets]))
  fitsAtOnce(value.sources.length * value.targets.length)
  const sources = value.sources.map(forwardSource)
  if (new Set(sources.map(source => source.messageId)).size !== sources.length || sources.some(source => source.chatId !== sources[0]!.chatId)) throw new Error(tr('같은 대화의 서로 다른 메시지를 선택해 주세요.'))
  const targets = value.targets.map(raw => {
    const target = object(raw), chatId = identifier(target.chatId)
    // Saved Messages takes several messages at once like any other room; only the room they are already
    // in is refused.
    if (!chatTarget(chatId) || !Array.isArray(target.messageIds) || target.messageIds.length !== sources.length) throw new Error(tr('전달 대상과 메시지 수를 확인해 주세요.'))
    return { chatId, messageIds: target.messageIds.map(identifier) }
  }).sort((a, b) => a.chatId.localeCompare(b.chatId, 'en'))
  // B282: the message's own room is a target too; a copy never takes an original's id.
  const originals = new Set(sources.map(source => source.messageId))
  if (new Set(targets.map(target => target.chatId)).size !== targets.length || new Set(targets.flatMap(target => target.messageIds)).size !== sources.length * targets.length ||
      targets.some(target => target.messageIds.some(id => originals.has(id)))) throw new Error(tr('전달 식별자가 중복되었습니다.'))
  const drop = forwardDrop(value.drop)
  return { id: identifier(value.id), sources, targets, ...(drop ? { drop } : {}), ...(value.silent === true ? { silent: true as const } : {}) }
}
