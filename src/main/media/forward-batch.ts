import type { ForwardProgress } from '../../shared/forward'
import { forwardedText } from '../../shared/event-date'
import type { ReadCredentials } from '../network/firestore-rpc'
import { clearForwardBatch, type PreparedForwardItem } from '../storage/forward-batch-protocol'
import { prepareForwardMedia, shareableMedia, type ForwardMediaSource } from './forward-media'
import type { ShareStep } from '../accounts/forward-media-share'

export async function prepareForwardBatch(credentials: ReadCredentials, resolve: () => ForwardMediaSource[], targetCount: number,
  signal: AbortSignal, progress: (value: Omit<ForwardProgress, 'operationId'>) => void,
  stickerReference?: Parameters<typeof prepareForwardMedia>[6], share?: ShareStep, silent = false): Promise<PreparedForwardItem[]> {
  const original = resolve(), count = original.reduce((sum, source) => sum + source.resources.length, 0)
  // B585 (A): one share per target room for the whole batch, before any download.
  const shareable = original.filter(shareableMedia).map(source => source.message.id)
  const objects = share && shareable.length ? await share.objects(shareable, signal) : null
  const step: ShareStep | undefined = share && objects ? { targets: share.targets, objects: async () => objects } : undefined
  const content: PreparedForwardItem[] = []
  let retained = false, bytes = 0, completed = 0
  try {
    for (const [index, source] of original.entries()) {
      signal.throwIfAborted(); resolve()
      if (source.message.kind === 'text') content.push({ kind: 'text', ...forwardedText(source.message), isSilent: silent, ...(source.message.postCard ? { postCard: source.message.postCard } : {}) })
      else {
        const media = await prepareForwardMedia(credentials, () => resolve()[index]!, targetCount, signal,
          value => progress({ ...value, current: completed + value.current, count }), bytes, stickerReference, step, silent, 1)
        content.push({ kind: 'media', media })
        bytes += media.parts.reduce((sum, part) => sum + part.bytes.length, 0)
        completed += media.parts.length
      }
    }
    signal.throwIfAborted(); resolve(); retained = true
    return content
  } finally { if (!retained) clearForwardBatch(content) }
}
