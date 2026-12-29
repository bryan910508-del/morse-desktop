import type { ReadCredentials } from '../network/firestore-rpc'
import type { MediaResource } from './media-document'
import { placeURL } from './storage-place'
import { tr } from '../../shared/i18n'
import { idleTimeout, maxReceivedMediaBytes, mediaIdleMs } from '../../shared/media-limits'
import { readChannelPostMedia } from '../network/channel-post-media'
import { objectKey, sharedDownload } from './shared-downloads'
import type { RangeFetch } from './ranged-video'
import { morseFetch } from '../network/client-agent'
import { interruptedStatus, RangeInterrupted, rangeRetryMs, retryingRange } from '../network/range-retry'
import { chatMediaGrants, grantedFetch, GrantRefused, type ChatMediaGrants, type SharedObjectGrant } from './chat-media-grant'

// `status`: the HTTP answer when there was one (B364 tells a missing server copy, 404 or 403, from other failures).
export class MediaFailure extends Error { constructor(message: string, readonly status = 0) { super(message) } }
// #515: it stalled or came short — it may well come the next time (preview-interrupted.ts).
export class MediaInterrupted extends MediaFailure {}
// Past the limit it was asked with (#619 S4: a photo's server copy may still be under it).
export class MediaTooLarge extends MediaFailure {}
// #630: what came of an object before its line was cut, for the next ask to go on from (download-to-end.ts). Kept only when the server named
// the version and the whole size, and dropped when it answers with another.
export class KeptParts {
  private chunks: Buffer[] = []
  private closed = false
  size = 0; total = 0; version = ''
  keep(chunks: readonly Buffer[], size: number, total: number | null, version: string): boolean {
    if (this.closed || !size || !total || !version) return false
    this.drop(); this.chunks = [...chunks]; this.size = size; this.total = total; this.version = version
    return true
  }
  // Handed over: who takes them zeroes them, or gives them back.
  take(): Buffer[] { const chunks = this.chunks; this.chunks = []; this.size = 0; return chunks }
  drop(): void { for (const chunk of this.take()) chunk.fill(0) }
  close(): void { this.closed = true; this.drop() }
}
// Shared authenticated download for explicit viewing and forwarding. The
// caller resolves a current document; no bearer download URL enters this API.
// B560: callers asking for the same object at once share one download (shared-downloads.ts); each gets its own copy.
export async function downloadMedia(credentials: ReadCredentials, resource: MediaResource, ownerSignal: AbortSignal,
  current: () => void, progress: (loaded: number, total: number | null) => void, maxBytes = maxReceivedMediaBytes, grants: ChatMediaGrants = chatMediaGrants, kept?: KeptParts): Promise<Buffer> {
  if (!resource.path || !resource.summary.available) throw new MediaFailure(tr('파일을 불러올 수 없어요.'))
  return sharedDownload(credentials, objectKey(resource.path, resource.grantPostId),
    { maxBytes, over: length => length >= maxBytes, error: () => new MediaTooLarge(limitMessage(maxBytes)) },
    ownerSignal, current, progress, async (signal, check, fan) => {
      // B308: given up when it stops moving (mediaIdleMs), not after two minutes for the whole file.
      const idle = idleTimeout(mediaIdleMs, () => new MediaInterrupted(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')))
      try { return await download(credentials, resource, AbortSignal.any([signal, credentials.signal, idle.signal]), idle.touch, check, fan, maxBytes, grants, kept) }
      catch (error) {
        // #1182 («앱이 알 것» 3): the server is still opening the files of a room had back: not a file that is gone, one to ask for again.
        if (resource.settling && error instanceof MediaFailure && [401, 403, 404].includes(error.status)) throw new MediaInterrupted(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.'), error.status)
        throw error
      }
      finally { idle.stop() }
    })
}
const limitMessage = (maxBytes: number): string => tr('첨부 크기가 Desktop의 {0} MB 미만 제한을 벗어납니다.', [maxBytes / (1024 * 1024)])
async function download(credentials: ReadCredentials, resource: MediaResource, signal: AbortSignal, touch: () => void,
  current: () => void, progress: (loaded: number, total: number | null) => void, maxBytes: number, grants: ChatMediaGrants, kept?: KeptParts): Promise<Buffer> {
  const check = (): void => { signal.throwIfAborted(); current() }
  const path = resource.path!
  // storage.rules: a channel post's objects are read only after authorizeMorseMediaRead grants them.
  if (resource.grantPostId) {
    // A limit under the cap is the person's automatic download limit (photo-previews.ts): weighed before the bytes (B360).
    return readChannelPostMedia(credentials, path, resource.grantPostId, signal, current, maxBytes,
      (loaded: number, total: number) => { touch(); progress(loaded, total || null) }, maxBytes < maxReceivedMediaBytes)
  }
  const endpoint = `${placeURL(path)}?alt=media`, from = kept?.size ?? 0, rest: Record<string, string> = from ? { Range: `bytes=${from}-` } : {}
  let response: Response | undefined
  // B585 (A): another room's object, by its signed read (chat-media-grant.ts) — photos, albums, voice, files, size copies.
  if (resource.shared) response = await sharedRead(credentials, path, resource.shared, signal, grants, url =>
    morseFetch(url, { method: 'GET', signal, redirect: 'error', credentials: 'omit', cache: 'no-store', headers: rest }))
  else for (let attempt = 0; attempt < 2; attempt++) {
    const authorization = await credentials.authorize(signal, attempt > 0)
    check()
    response = await morseFetch(endpoint, { method: 'GET', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Authorization: `Firebase ${authorization.idToken}`, 'X-Firebase-AppCheck': authorization.appCheckToken, ...rest } })
    if (response.status !== 401 || attempt > 0) break
    await response.body?.cancel()
  }
  // The rest of the same object goes on; the whole of it, or another version, begins anew.
  const version = response && !response.headers.get('content-encoding') ? response.headers.get('etag') ?? response.headers.get('x-goog-generation') ?? '' : ''
  const range = /^bytes (\d+)-\d+\/(\d+)$/.exec(response?.headers.get('content-range') ?? '')
  const goesOn = Boolean(from && response?.status === 206 && range && Number(range[1]) === from && Number(range[2]) === kept!.total && version === kept!.version)
  if (from && !goesOn && response && [200, 206, 412, 416].includes(response.status)) {
    kept!.drop()
    if (response.status !== 200) { await response.body?.cancel(); throw new MediaInterrupted(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')) }
  }
  if (!response || (response.status !== 200 && !goesOn) || !response.body) {
    await response?.body?.cancel()
    // B585 (A) «정함 5»: another room's object refused after a new grant is no media to show, as a refused grant is.
    throw new MediaFailure(resource.shared && (response?.status === 403 || response?.status === 401 || response?.status === 400) ? tr('파일이 없어졌어요.') :
      response?.status === 403 || response?.status === 401 ? tr('첨부 접근 권한을 확인하지 못했습니다.') :
      response?.status === 404 ? tr('파일이 없어졌어요.') : tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.'), response?.status ?? 0)
  }
  const declared = response.headers.get('content-length'), total = goesOn ? kept!.total : declared !== null && /^\d+$/.test(declared) ? Number(declared) : null
  const overLimit = limitMessage(maxBytes)
  if (total !== null && (!Number.isSafeInteger(total) || total < 0 || (total === 0 && resource.summary.kind !== 'file') || total >= maxBytes)) {
    await response.body.cancel(); throw new MediaTooLarge(overLimit)
  }
  const reader = response.body.getReader(), chunks: Buffer[] = goesOn ? kept!.take() : []
  let size = goesOn ? from : 0, lastProgress = 0, bytes: Buffer | null = null, retained = false
  try {
    check(); progress(size, total)
    while (true) {
      const chunk = await reader.read()
      touch(); check()
      if (chunk.done) break
      size += chunk.value.byteLength
      if (size >= maxBytes) throw new MediaTooLarge(overLimit)
      chunks.push(Buffer.from(chunk.value))
      if (Date.now() - lastProgress >= 150) { progress(size, total); lastProgress = Date.now() }
    }
    if ((!size && resource.summary.kind !== 'file') || (total !== null && size !== total)) throw new MediaInterrupted(tr('첨부 다운로드가 끝나지 않았습니다. 다시 시도해 주세요.'))
    check(); bytes = Buffer.concat(chunks, size); progress(size, size); retained = true
    return bytes
  } finally {
    if (!retained) bytes?.fill(0)
    if (retained || !kept?.keep(chunks, size, total, version)) for (const chunk of chunks) chunk.fill(0)
    chunks.length = 0
    await reader.cancel().catch(() => {}); reader.releaseLock()
  }
}

// B371 §7-2: one range of a chat or inquiry video, by the same path, ID token and App Check as the whole download above
// (R1 2026-11-08: 206 with `bytes a-b/total`, no Content-Encoding). A 200 is a server that ignored the range: its body
// is not read, and the caller downloads the file whole. A dropped line, a stall or 429/5xx asks the part again after
// 1, 2 and 4 s (range-retry.ts); 401 twice, 403, 404, a closed viewer or a switched account end it.
// B585 (A): a shared object (another room's) is read by its signed URL, range by range as the rest (review 17:0x ③).
export function storageRange(credentials: ReadCredentials, path: string, retries: readonly number[] = rangeRetryMs, shared?: SharedObjectGrant,
  grants: ChatMediaGrants = chatMediaGrants): RangeFetch {
  const endpoint = `${placeURL(path)}?alt=media`
  const once: RangeFetch = async (start, end, ownerSignal) => {
    const idle = idleTimeout(mediaIdleMs, () => new RangeInterrupted(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')))
    const signal = AbortSignal.any([ownerSignal, credentials.signal, idle.signal])
    try {
      let response: Response | undefined
      if (shared) response = await sharedRead(credentials, path, shared, signal, grants, url =>
        morseFetch(url, { method: 'GET', signal, redirect: 'error', credentials: 'omit', cache: 'no-store', headers: { Range: `bytes=${start}-${end}` } }))
      else for (let attempt = 0; attempt < 2; attempt++) {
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
          // Review 12-03 18:1x ⓒ: the stream's own chunk is zeroed too — once copied, and the one that ran over before the throw.
          if (size > limit) { chunk.value.fill(0); throw new MediaFailure(tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')) }
          chunks.push(Buffer.from(chunk.value)); chunk.value.fill(0)
        }
        bytes = Buffer.concat(chunks, size)
      } finally { for (const chunk of chunks) chunk.fill(0); await reader.cancel().catch(() => {}); reader.releaseLock() }
      return { status: 206, bytes, total: Number(match[3]), version }
    } finally { idle.stop() }
  }
  return retryingRange(once, credentials.signal, retries)
}

// The grant refused (403) or the object gone (404) is no such media (contract «정함 5»: permission-denied = none), worded
// as Storage's 404; its status stays, so a size copy the server will not sign falls back to the original (B364). Another
// refusal (a busy server) is a read that may work again.
async function sharedRead(credentials: ReadCredentials, path: string, shared: SharedObjectGrant, signal: AbortSignal, grants: ChatMediaGrants,
  fetchOnce: (url: string) => Promise<Response>): Promise<Response> {
  try { return await grantedFetch(credentials, path, shared, signal, grants, fetchOnce) }
  catch (error) {
    if (error instanceof GrantRefused) throw new MediaFailure(error.status ? tr('파일이 없어졌어요.') : tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.'), error.status)
    throw error
  }
}
