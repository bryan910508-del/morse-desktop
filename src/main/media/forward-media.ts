import { ownText } from '../../shared/own-words'
import { leaveOutToSend } from './capture-metadata'
import { createHash } from 'node:crypto'
import type { ChatMessage } from '../../shared/model'
import { canForwardMedia, type ForwardProgress } from '../../shared/forward'
import type { ReadCredentials } from '../network/firestore-rpc'
import type { PreparedForwardMedia } from '../storage/forward-media-protocol'
import { downloadMedia } from './download-media'
import { restoreFile } from './compression'
import { forwardMediaFormat } from './forward-media-format'
import { mediaMetadata } from '../../shared/media-metadata'
import { safeFileName, type MediaResource } from './media-document'
import { placeAddress } from './storage-place'
import { tr } from '../../shared/i18n'
import { sharedCopyUrls, type ShareStep } from '../accounts/forward-media-share'
import { GrantedReadFailure, MediaGone } from '../network/granted-storage-read'
import { foreignError } from '../platform/foreign-error'

export interface ForwardMediaSource { message: ChatMessage; resources: MediaResource[] }
// B585 (A): what may go as the original's objects — a photo or album, a video, a voice message or a file whose every
// object is a chat object (this room's or one shared into it). Not a sticker (it has its own reference, B246), not an
// inquiry's media; an encrypted message is never forwarded.
export function shareableMedia(source: ForwardMediaSource): boolean {
  return ['image', 'video', 'voice', 'file'].includes(source.message.kind) && !source.message.encrypted && source.resources.length > 0 &&
    source.resources.every(resource => resource.summary.available && resource.path && /^chat_(media|videos|files)\//.test(resource.path))
}
export async function prepareForwardMedia(credentials: ReadCredentials, resolve: () => ForwardMediaSource,
  targetCount: number, signal: AbortSignal, progress: (value: Omit<ForwardProgress, 'operationId'>) => void, reservedBytes = 0,
  stickerReference?: (sticker: NonNullable<ChatMessage['sticker']>) => Promise<boolean>, share?: ShareStep, silent = false,
  // Backlog #53 step 4-b: how many copies of the bytes are kept — one for a forward job (forward_job_parts), else one a target.
  copies = targetCount): Promise<PreparedForwardMedia> {
  const original = resolve(), message = original.message
  if (!canForwardMedia(message)) throw new Error(tr('전달할 수 있는 첨부를 다시 선택해 주세요.'))
  const kind = message.kind as PreparedForwardMedia['kind'], parts: PreparedForwardMedia['parts'] = []
  const metadata = mediaMetadata(message.mediaMetadata ?? {}, kind, original.resources.length)
  const check = (): void => {
    signal.throwIfAborted()
    const current = resolve()
    if (current.message.version !== message.version || current.resources.length !== original.resources.length ||
        current.resources.some((part, index) => !part.summary.available || !part.path || part.path !== original.resources[index]?.path)) throw new Error(tr('첨부 원본이 변경되었습니다.'))
  }
  let retained = false, bytes: Buffer | null = null, totalBytes = 0
  try {
    // The share is asked for first; the bytes are downloaded only when some target still needs them.
    const objects = share && shareableMedia(original) ? await share.objects([message.id], signal) : null
    // #151: each shared target's own copy (the server's copy for it, or the original an older server shared).
    const targetCopies = new Map<string, string[]>()
    if (objects) for (const target of share!.targets) { const urls = sharedCopyUrls(original.resources, message.id, objects, target); if (urls) targetCopies.set(target, urls) }
    const sharedTo = [...targetCopies.keys()]
    check()
    if (sharedTo.length < targetCount) for (const [index, resource] of original.resources.entries()) {
      check()
      const limit = (kind === 'image' ? 10 : 50) * 1024 * 1024
      bytes = await downloadMedia(credentials, resource, signal, check, (loaded, total) => {
        if ((reservedBytes + totalBytes + Math.max(loaded, total ?? 0)) * copies > 250 * 1024 * 1024) throw new Error((copies === 1 ? tr('전달할 원본 합계가 250 MB를 넘습니다. 더 적은 메시지를 전달해 주세요.') : tr('대상별 원본 합계가 250 MB를 넘습니다. 더 적은 메시지나 대화로 전달해 주세요.')))
        progress({ phase: 'preparing', current: index + 1, count: original.resources.length, loaded, total })
      }, limit)
      check()
      if (kind === 'file') {
        // Do not allocate a restored file larger than the existing upload limit.
        if (bytes.subarray(0, 10).toString('ascii') === 'TALKY_LZF1' && bytes.length > 18 && bytes.readBigUInt64LE(10) >= BigInt(limit)) throw new Error(tr('복원한 파일은 50 MB 미만이어야 전달할 수 있습니다.'))
        const restored = await restoreFile(bytes, signal)
        if (restored !== bytes) { bytes.fill(0); bytes = restored }
        check()
      }
      const type = forwardMediaFormat(kind, bytes)
      leaveOutToSend(bytes, kind) // #622: a file sent before then, uploaded again
      if (bytes.length >= type.limit) throw new Error(tr('원본 크기가 첨부 전송 범위를 넘습니다. 이미지 스티커는 10 MB 미만이어야 합니다.'))
      totalBytes += bytes.length
      if ((reservedBytes + totalBytes) * copies > 250 * 1024 * 1024) throw new Error((copies === 1 ? tr('전달할 원본 합계가 250 MB를 넘습니다. 더 적은 메시지를 전달해 주세요.') : tr('대상별 원본 합계가 250 MB를 넘습니다. 더 적은 메시지나 대화로 전달해 주세요.')))
      parts.push({ name: safeFileName(resource.summary.name), contentType: type.contentType, extension: type.extension,
        sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64'), bytes })
      bytes = null
    }
    // B246: a sticker that came as a reference goes on as it (tdesktop forwards the document, not its bytes) while the
    // switch is on and the server holds its copy.
    const sticker = kind === 'sticker' && message.sticker && parts.length === 1 && parts[0]!.sha256 === message.sticker.id &&
      stickerReference && await stickerReference(message.sticker) ? message.sticker : undefined
    check(); retained = true
    const first = original.resources[0]!
    // Review 17:2x N1: silent only as the forwarder chose (tdesktop ShouldSendSilent(peer, action.options), apiwrap.cpp:3953),
    // never because the original was.
    return { kind, metadata, caption: message.caption ?? '', isSilent: silent, blind: Boolean(message.attachments?.some(part => part.blind)), parts,
      ...(sticker ? { sticker: { id: sticker.id, kind: sticker.kind, ...(sticker.setId ? { setId: sticker.setId } : {}) } } : {}),
      ...(sharedTo.length ? (() => {
        const urls = original.resources.map(resource => placeAddress(resource.path!))
        const byTarget = Object.fromEntries([...targetCopies].filter(([, own]) => own.some((url, index) => url !== urls[index])))
        return { shared: { urls, targets: sharedTo, ...(Object.keys(byTarget).length ? { byTarget } : {}),
          name: safeFileName(first.summary.name), ...(kind === 'file' && first.summary.size ? { size: first.summary.size } : {}) } }
      })() : {}) }
  } catch (error) {
    // Review 11-21 21:4x #2: gone or refused is «no longer viewable»; a dropped line or an answer that was not the object is
    // «could not load» — not fetch's or the reader's English.
    throw new Error(signal.aborted ? tr('첨부 준비가 취소되었습니다. 아직 저장되지 않은 원본은 정리했습니다.')
      : error instanceof MediaGone || (error instanceof GrantedReadFailure && error.kind === 'denied') ? tr('이 첨부는 더 이상 볼 수 없습니다.')
      : foreignError(error) || error instanceof GrantedReadFailure ? tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')
      : ownText(error) ?? tr('첨부 원본을 준비하지 못했습니다.'))
  } finally {
    bytes?.fill(0)
    if (!retained) for (const part of parts) part.bytes.fill(0)
  }
}
