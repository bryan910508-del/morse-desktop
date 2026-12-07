import type { ReadCredentials } from '../network/firestore-rpc'
import { storageBucket, type MediaResource } from './media-document'
import { tr } from '../../shared/i18n'
import { idleTimeout, maxReceivedMediaBytes, mediaIdleMs } from '../../shared/media-limits'
import { readChannelPostMedia } from '../network/channel-post-media'
import { objectKey, sharedDownload } from './shared-downloads'
import type { RangeFetch } from './ranged-video'
import { morseFetch } from '../network/client-agent'
import { interruptedStatus, RangeInterrupted, rangeRetryMs, retryingRange } from '../network/range-retry'

// `status`: the HTTP answer when there was one (B364 tells a missing server copy, 404 or 403, from other failures).
export class MediaFailure extends Error { constructor(message: string, readonly status = 0) { super(message) } }
// Shared authenticated download for explicit viewing and forwarding. The
// caller resolves a current document; no bearer download URL enters this API.
// B560: callers asking for the same object at once share one download (shared-downloads.ts); each gets its own copy.
export async function downloadMedia(credentials: ReadCredentials, resource: MediaResource, ownerSignal: AbortSignal,
  current: () => void, progress: (loaded: number, total: number | null) => void, maxBytes = maxReceivedMediaBytes): Promise<Buffer> {
  if (!resource.path || !resource.summary.available) throw new MediaFailure(tr('첨부 원본을 확인할 수 없습니다.'))
  return sharedDownload(credentials, objectKey(resource.path, resource.grantPostId),
    { maxBytes, over: length => length >= maxBytes, error: () => new MediaFailure(limitMessage(maxBytes)) },
    ownerSignal, current, progress, async (signal, check, fan) => {
      // B308: given up when it stops moving (mediaIdleMs), not after two minutes for the whole file.
      const idle = idleTimeout(mediaIdleMs, () => new MediaFailure(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')))
      try { return await download(credentials, resource, AbortSignal.any([signal, credentials.signal, idle.signal]), idle.touch, check, fan, maxBytes) }
      finally { idle.stop() }
    })
}
const limitMessage = (maxBytes: number): string => tr('첨부 크기가 Desktop의 {0} MB 미만 제한을 벗어납니다.', [maxBytes / (1024 * 1024)])
async function download(credentials: ReadCredentials, resource: MediaResource, signal: AbortSignal, touch: () => void,
  current: () => void, progress: (loaded: number, total: number | null) => void, maxBytes: number): Promise<Buffer> {
  const check = (): void => { signal.throwIfAborted(); current() }
  const path = resource.path!
  // storage.rules: a channel post's objects are read only after authorizeMorseMediaRead grants them.
  if (resource.grantPostId) {
    // A limit under the cap is the person's automatic download limit (photo-previews.ts): weighed before the bytes (B360).
    return readChannelPostMedia(credentials, path, resource.grantPostId, signal, current, maxBytes,
      (loaded: number, total: number) => { touch(); progress(loaded, total || null) }, maxBytes < maxReceivedMediaBytes)
  }
  const endpoint = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(path)}?alt=media`
  let response: Response | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    const authorization = await credentials.authorize(signal, attempt > 0)
    check()
    response = await morseFetch(endpoint, { method: 'GET', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Authorization: `Firebase ${authorization.idToken}`, 'X-Firebase-AppCheck': authorization.appCheckToken } })
    if (response.status !== 401 || attempt > 0) break
    await response.body?.cancel()
  }
  if (!response || response.status !== 200 || !response.body) {
    await response?.body?.cancel()
    throw new MediaFailure(response?.status === 403 || response?.status === 401 ? tr('첨부 접근 권한을 확인하지 못했습니다.') :
      response?.status === 404 ? tr('첨부 원본이 삭제되었거나 없습니다.') : tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.'), response?.status ?? 0)
  }
  const declared = response.headers.get('content-length'), total = declared !== null && /^\d+$/.test(declared) ? Number(declared) : null
  const overLimit = limitMessage(maxBytes)
  if (total !== null && (!Number.isSafeInteger(total) || total < 0 || (total === 0 && resource.summary.kind !== 'file') || total >= maxBytes)) {
    await response.body.cancel(); throw new MediaFailure(overLimit)
  }
  const reader = response.body.getReader(), chunks: Buffer[] = []
  let size = 0, lastProgress = 0, bytes: Buffer | null = null, retained = false
  try {
    check(); progress(0, total)
    while (true) {
      const chunk = await reader.read()
      touch(); check()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size >= maxBytes) throw new MediaFailure(overLimit)
      chunks.push(Buffer.from(chunk.value))
      if (Date.now() - lastProgress >= 150) { progress(size, total); lastProgress = Date.now() }
    }
    if ((!size && resource.summary.kind !== 'file') || (total !== null && size !== total)) throw new MediaFailure(tr('첨부 다운로드가 끝나지 않았습니다. 다시 시도해 주세요.'))
    check(); bytes = Buffer.concat(chunks, size); progress(size, size); retained = true
    return bytes
  } finally {
    if (!retained) bytes?.fill(0)
    for (const chunk of chunks) chunk.fill(0)
    chunks.length = 0
    await reader.cancel().catch(() => {}); reader.releaseLock()
  }
}

// B371 §7-2: one range of a chat or inquiry video, by the same path, ID token and App Check as the whole download above
// (R1 2026-11-08: 206 with `bytes a-b/total`, no Content-Encoding). A 200 is a server that ignored the range: its body
// is not read, and the caller downloads the file whole. A dropped line, a stall or 429/5xx asks the part again after
// 1, 2 and 4 s (range-retry.ts); 401 twice, 403, 404, a closed viewer or a switched account end it.
export function storageRange(credentials: ReadCredentials, path: string, retries: readonly number[] = rangeRetryMs): RangeFetch {
  const endpoint = `https://firebasestorage.googleapis.com/v0/b/${storageBucket}/o/${encodeURIComponent(path)}?alt=media`
  const once: RangeFetch = async (start, end, ownerSignal) => {
    const idle = idleTimeout(mediaIdleMs, () => new RangeInterrupted(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')))
    const signal = AbortSignal.any([ownerSignal, credentials.signal, idle.signal])
    try {
      let response: Response | undefined
      for (let attempt = 0; attempt < 2; attempt++) {
        const authorization = await credentials.authorize(signal, attempt > 0)
        signal.throwIfAborted()
        response = await morseFetch(endpoint, { method: 'GET', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: { Authorization: `Firebase ${authorization.idToken}`, 'X-Firebase-AppCheck': authorization.appCheckToken, Range: `bytes=${start}-${end}` } })
        if (response.status !== 401 || attempt > 0) break
        await response.body?.cancel()
      }
      if (!response || (response.status !== 206 && response.status !== 200) || !response.body) {
        await response?.body?.cancel()
        if (response && interruptedStatus(response.status)) throw new RangeInterrupted(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.'))
        throw new MediaFailure(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.'), response?.status ?? 0)
      }
      const version = response.headers.get('etag') ?? response.headers.get('x-goog-generation') ?? ''
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '')
      if (response.status === 200 || !match || Number(match[1]) !== start) { await response.body.cancel(); return { status: 200, bytes: Buffer.alloc(0), total: null, version } }
      const limit = end - start + 1, reader = response.body.getReader(), chunks: Buffer[] = []
      let size = 0, bytes: Buffer
      // Release security pass 12-01 P3: the pieces read are zeroed whichever way the read ends (an answer longer than asked
      // throws on the way).
      try {
        while (true) {
          const chunk = await reader.read()
          idle.touch()
          if (chunk.done) break
          size += chunk.value.byteLength
          if (size > limit) throw new MediaFailure(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.'))
          chunks.push(Buffer.from(chunk.value))
        }
        bytes = Buffer.concat(chunks, size)
      } finally { for (const chunk of chunks) chunk.fill(0); await reader.cancel().catch(() => {}); reader.releaseLock() }
      return { status: 206, bytes, total: Number(match[3]), version }
    } finally { idle.stop() }
  }
  return retryingRange(once, credentials.signal, retries)
}
