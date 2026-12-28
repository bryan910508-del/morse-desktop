import type { ForwardBatchRequest } from '../../shared/forward-batch'
import type { PreparedForwardMedia } from './forward-media-protocol'

// postCard (#993): a shared channel post's card forwarded again. The server writes it anew from the original, so its header goes whatever was
// chosen for names; the card itself is for this device's bubble until then.
export type PreparedForwardItem = { kind: 'text'; text: string; isSilent: boolean; event?: import('../../shared/event-date').EventFields; postCard?: import('../../shared/post-card').PostCard } | { kind: 'media'; media: PreparedForwardMedia }
export type ForwardBatchCommand =
  | { kind: 'forward-batch-known'; request: ForwardBatchRequest }
  | { kind: 'enqueue-forward-batch'; request: ForwardBatchRequest; content: PreparedForwardItem[]; topics?: Readonly<Record<string, string>>; comment?: import('./forward-comment').ForwardComment }
export function clearForwardBatch(content: PreparedForwardItem[]): void {
  for (const item of content) if (item.kind === 'media') for (const part of item.media.parts) part.bytes.fill(0)
}
