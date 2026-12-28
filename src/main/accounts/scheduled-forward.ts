import { createHash } from 'node:crypto'
import type { DeferredKind, DeferredMedia } from '../../shared/deferred-send'
import type { ForwardDrop } from '../../shared/forward'
import { tr } from '../../shared/i18n'
import type { WireObject } from '../network/firestore-values'
import { shareableMedia, type ForwardMediaSource } from '../media/forward-media'
import { clearForwardBatch, type PreparedForwardItem } from '../storage/forward-batch-protocol'
import { forwardTextWire } from '../storage/forward-batch-table'
import { forwardCopyWire } from '../storage/forward-media-table'
import { sharedTargets, type SharedObjects, type ShareStep } from './forward-media-share'
import { queueTime, type LocalDeferred, type LocalDeferredState } from './deferred-messages'

// Contract F-forward «다름 5» (contracts/F-forward-scheduled-draft.md, review 17:2x): «예약 전송» · «온라인시 보내기» with a
// forward in the field queue its copies too, as tdesktop's sendMessage → finishForwarding → forwardMessages carries the
// send's options (schedule date, silence) to the copies (apiwrap.cpp:3862-3881 · :3953-3964). The server's queue
// (talky-scheduled-online-messages.js) takes each copy as the message the forward queue would send: shared media name
// the original's objects (B585 (A)), a sticker its reference (B246) — nothing is uploaded later. A medium that cannot go
// so refuses the whole forward, and the field keeps it (contract ②).

const kinds = new Set(['text', 'image', 'video', 'voice', 'file', 'sticker'])
const onlyNow = (): Error => new Error(tr('이 전달은 지금 보내기로만 할 수 있습니다.'))

// After the text (at `at`), each copy a millisecond later in the field's order: the server sends a run's due documents
// one by one in time order (contract 1-2, server S2).
export const copyScheduledAt = (at: number, index: number): number => at + index + 1

// A Firestore value of a wire field. The queue document is the message the worker gives canonicalMessage, so it holds the
// wire's own fields as they are.
function queueValue(value: unknown): WireObject {
  if (typeof value === 'string') return { stringValue: value }
  if (typeof value === 'boolean') return { booleanValue: value }
  if (typeof value === 'number' && Number.isSafeInteger(value)) return { integerValue: String(value) }
  if (typeof value === 'number' && Number.isFinite(value)) return { doubleValue: value }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(queueValue) } }
  if (value && typeof value === 'object') return { mapValue: { fields: present(value as Record<string, unknown>) } }
  throw new Error('Invalid queue value')
}
const present = (value: Record<string, unknown>): Record<string, WireObject> =>
  Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, queueValue(item)]))

// A copy's queue document: the wire under its messageId (the rules' id), pending, with the text's time or recipient.
export function forwardQueueFields(wire: Record<string, unknown>, kind: DeferredKind, scheduledAt: number | null, recipientId: string): Record<string, WireObject> {
  const { id, ...rest } = wire
  return { ...present(rest), messageId: { stringValue: String(id) }, status: { stringValue: 'pending' },
    ...(kind === 'scheduled' && scheduledAt !== null ? { scheduledAt: queueTime(scheduledAt) } : {}),
    ...(recipientId ? { recipientId: { stringValue: recipientId } } : {}) }
}

// Contract «검토 정함 18:2x» (F3): the draft's originals read again — all gone (the field empties and the text goes
// alone, as tdesktop's finishForwarding forwards nothing after the text), some gone (the whole is refused: nothing goes
// filtered), or all there.
export function draftSourcesLeft(held: number, found: number): 'gone' | 'some' | 'all' {
  return found === 0 ? 'gone' : found < held ? 'some' : 'all'
}

// Review 18:0x F6: a copy's id is fixed by the draft and its original (Android's nameUUIDFromBytes("deferred:" …), a
// name-based UUID): the same draft scheduled again names the same copies, so what already went is not written twice.
// The draft's key is its run and revision (forward-drafts.ts), so a revision counted again after a restart is another.
export function forwardCopyId(uid: string, chatId: string, draftKey: string, sourceChatId: string, sourceId: string): string {
  const bytes = createHash('md5').update(`deferred-forward:${uid}:${chatId}:${draftKey}:${sourceChatId}:${sourceId}`).digest()
  bytes[6] = (bytes[6]! & 0x0f) | 0x30
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex').toUpperCase()
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export type ForwardCopyEntry = Omit<LocalDeferred, 'state'>
export interface ScheduledForwardInput {
  // draftKey: HeldForwardDraft.key — the copies' ids come from it (F6).
  uid: string; chatId: string; sourceChatId: string; draftKey: string; kind: DeferredKind; scheduledAt: number | null; recipientId: string; silent: boolean; drop: ForwardDrop | null
  // The draft's messages, read again (History::resolveForwardDraft).
  sources: ForwardMediaSource[]
  // shareMorseForwardMedia into this chat (forward-media-share.ts): the objects shared, per message.
  share(messageIds: string[]): Promise<SharedObjects>
  // The forward queue's preparation, given the share already made: nothing is downloaded but a sticker's bytes to check it.
  prepare(step: ShareStep, silent: boolean): Promise<PreparedForwardItem[]>
  // Self-review F2: whether the field still holds the draft these copies were made from (not closed, not changed).
  still(): boolean
  // #355: the share box's comment — the person's own words at the time itself, the copies after it as they follow a text.
  comment?: string
}

// Review 18:0x F4: every copy made and checked — shared, built, still the field's draft — before anything is written; a
// refusal leaves the queue as it was (the text is not written either: the session writes it after this).
export async function prepareForwardCopies(input: ScheduledForwardInput): Promise<ForwardCopyEntry[]> {
  const { sources, chatId } = input
  if (sources.some(source => !kinds.has(source.message.kind))) throw onlyNow()
  const shareable = sources.filter(shareableMedia).map(source => source.message.id)
  const objects: SharedObjects = shareable.length ? await input.share(shareable) : new Map()
  if (sources.some(source => source.message.kind !== 'text' && source.message.kind !== 'sticker' && !sharedTargets(source.resources, source.message.id, objects, [chatId]).length)) throw onlyNow()
  const prepared = await input.prepare({ targets: [chatId], objects: async () => objects }, input.silent)
  let entries: ForwardCopyEntry[]
  try {
    if (prepared.length !== sources.length) throw onlyNow()
    entries = prepared.map((item, index) => {
      const source = sources[index]!.message, target = { chatId, messageId: forwardCopyId(input.uid, chatId, input.draftKey, input.sourceChatId, source.id) }
      const request = { source: { chatId: input.sourceChatId, messageId: source.id, version: source.version }, ...(input.drop ? { drop: input.drop } : {}) }
      const at = input.kind === 'scheduled' && input.scheduledAt !== null ? copyScheduledAt(input.scheduledAt, index) : null
      // Self-review F3: a copy that cannot be made (a reference or a value the queue refuses) is refused as one not shared.
      let wire: ReturnType<typeof forwardCopyWire> | ReturnType<typeof forwardTextWire>, fields: Record<string, WireObject>
      try {
        wire = item.kind === 'text' ? forwardTextWire(input.uid, item.postCard ? { source: request.source } : request, target, item.text, item.isSilent, item.event) : forwardCopyWire(input.uid, request, item.media, target)
        fields = wire ? forwardQueueFields(wire as unknown as Record<string, unknown>, input.kind, at, input.recipientId) : {}
      } catch { throw onlyNow() }
      if (!wire) throw onlyNow()
      // Step-2 self-review #3: an album copy is counted on its way as the queued one is (deferredMedia).
      const albumCount = wire.type === 'image' && 'mediaKeys' in wire && Array.isArray(wire.mediaKeys) ? wire.mediaKeys.length : 0
      const media: DeferredMedia | undefined = wire.type === 'image' || wire.type === 'video' || wire.type === 'sticker' ? { kind: wire.type, ...(albumCount > 1 ? { count: Math.min(albumCount, 10) } : {}) }
        : wire.type === 'file' ? { kind: 'file', ...('fileName' in wire && wire.fileName ? { name: wire.fileName } : {}) } : undefined
      // Self-review F5: a voice copy shows its length while on its way, as the list names a voice.
      const voice = wire.type === 'voice' ? { seconds: Math.max(0, Math.trunc(Number(wire.voiceDuration) || 0)) } : undefined
      return { chatId, kind: input.kind, id: target.messageId, text: wire.type === 'text' || wire.type === 'file' ? wire.text : '', scheduledAt: at,
        fields, ...(media ? { media } : {}), ...(voice ? { voice } : {}),
        // The list's «전달된 메시지»: a copy, whether or not its header goes (names hidden).
        forwarded: true as const }
    })
  } finally { clearForwardBatch(prepared) }
  if (!input.still()) throw new Error(tr('전달할 최신 메시지를 다시 선택해 주세요.'))
  if (input.comment) {
    const id = forwardCopyId(input.uid, chatId, input.draftKey, input.sourceChatId, 'comment'), at = input.kind === 'scheduled' ? input.scheduledAt : null
    const wire = { id, chatId, senderId: input.uid, type: 'text', text: input.comment, isSilent: input.silent, isEncrypted: false, protocolVersion: 3 }
    entries.unshift({ chatId, kind: input.kind, id, text: input.comment, scheduledAt: at, fields: forwardQueueFields(wire, input.kind, at, input.recipientId) })
  }
  return entries
}

// Contract «검토 정함 19:4x» (iOS self-review S2 · S3, a5ec7ecd): where one copy stands — taken (in the server's queue,
// sent by it, or on its way now), to be tried again (its result lost, or a write that failed), closed (refused by the
// server, or its queue document failed) or none (never landed from here, or cancelled). Only taken is «in»; local is this
// device's row, row the server's queue document as listened, outcome the server's (asked only of a copy written before).
export type CopyState = 'taken' | 'retryable' | 'closed' | 'none'
export function copyStateOf(local: LocalDeferredState | null, row: 'pending' | 'failed' | null, outcome: 'sent' | 'rejected' | null | undefined): CopyState {
  if (local === 'submitting') return 'taken'
  if (local === 'unknown' || local === 'failed') return 'retryable'
  if (local === 'rejected') return 'closed'
  if (row === 'pending') return 'taken'
  if (row === 'failed') return 'closed'
  return outcome === 'sent' ? 'taken' : outcome === 'rejected' ? 'closed' : 'none'
}
// «지금 보내기» of a field a scheduled forward left ({partial}): what the queue has taken or will try again is left out, so
// nothing goes twice; a closed copy goes now. None left: the field empties.
export function leftForSendNow<T>(sources: readonly T[], idOf: (source: T) => string, state: (id: string) => CopyState): T[] {
  return sources.filter(source => { const value = state(idOf(source)); return value === 'none' || value === 'closed' })
}
// Scheduling it again: a closed copy cannot go into the queue under its id again (the server wrote its outcome), so the
// forward goes «지금 보내기» only — refused whole, before anything is written (iOS S3).
export function copiesWritable(states: ReadonlyMap<string, CopyState>): boolean {
  return ![...states.values()].includes('closed')
}
// One after another, in order, each its own write (review 17:4x); a write that fails ends it there — the ones before stay
// queued and the field keeps the forward (contract 1-3). Again (F6): what is taken is skipped, a lost or failed one is
// tried as «다시 시도» tries it, the rest written; `tried` keeps the ids written here and their queue.
export async function writeForwardCopies(entries: readonly ForwardCopyEntry[], states: ReadonlyMap<string, CopyState>,
  writer: { retry(entry: ForwardCopyEntry): Promise<CopyState | void>; submit(entry: ForwardCopyEntry): Promise<void> }, tried: Map<string, DeferredKind>): Promise<void> {
  for (const entry of entries) {
    const state = states.get(entry.id) ?? 'none'
    if (state === 'taken') continue
    // Self-review A3: a retry whose answer is «refused» is a closed copy — the forward stops and goes «지금 보내기» only.
    if (state === 'retryable') { if (await writer.retry(entry) === 'closed') throw onlyNow(); continue }
    if (state === 'closed') throw onlyNow()
    tried.set(entry.id, entry.kind)
    await writer.submit(entry)
  }
}
