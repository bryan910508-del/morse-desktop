import { chatTarget, forwardComment, forwardDrop, forwardSource, maxForwardTargets, type ForwardDrop, type ForwardSource } from './forward'
import { identifier, object } from './validation'
import { tr } from './i18n'

// #53 ⑤: a hundred messages at once (Android d80f9d73), the job feeding them copy by copy. Was ten.
export const maxForwardMessages = 100
export interface ForwardBatchRequest {
  id: string
  sources: ForwardSource[]
  targets: { chatId: string; messageIds: string[] }[]
  // F-forward: tdesktop's forward options (forward.ts ForwardDrop), only when names are dropped.
  drop?: ForwardDrop
  // Contract «다름 6»: the share box's «무음 전송» (tdesktop ShareBox submit with options.silent); carried only when set.
  silent?: true
  // #355: the share box's comment, before the copies in every chat.
  comment?: string
}
export function forwardBatchRequest(raw: unknown): ForwardBatchRequest {
  const value = object(raw)
  if (!Array.isArray(value.sources) || !value.sources.length || value.sources.length > maxForwardMessages ||
      !Array.isArray(value.targets) || !value.targets.length || value.targets.length > maxForwardTargets) throw new Error(tr('메시지는 {0}개, 전달 대상은 {1}개까지 선택해 주세요.', [maxForwardMessages, maxForwardTargets]))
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
      targets.some(target => target.messageIds.some(id => originals.has(id)))) throw new Error(tr('지금은 할 수 없어요. 다시 시도해 주세요.'))
  const drop = forwardDrop(value.drop)
  return { id: identifier(value.id), sources, targets, ...(drop ? { drop } : {}), ...(value.silent === true ? { silent: true as const } : {}), ...forwardComment(value.comment) }
}
