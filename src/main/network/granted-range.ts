// B371 2판 (contracts/B371-video-range-download.md §7-6): ranges of a granted object — a channel post's video, a story's
// video — for ranged-video.ts. storage.rules reads these only while authorizeMorseMediaRead's grant lives (60 s,
// morse-media-authorization.js:119), so one grant serves every part asked within ≈50 s of it and the next part asks for
// a fresh one; a 403 asks once more (Telegram's file_reference: expired → asked again → the same request again).
// Every answer must carry what granted-storage-read.ts checks on a whole read — the uploader's custom metadata and an
// allowed type — and the first one all of it, or the caller downloads the object whole as before.
// A network failure or a time-out — of the grant or of the range — is asked again by range-retry.ts, with a fresh grant
// when the grant call failed; a denied grant and an answered callable end it there.
import type { ReadCredentials } from './firestore-rpc'
import { callMorseFunction, MorseCallableFailure } from './morse-callable'
import { interruptedStatus, RangeInterrupted, rangeRetryMs, retryingRange } from './range-retry'
import { GrantedReadFailure, MediaGone } from './granted-storage-read'
import { placeAddress, placeURL } from '../media/storage-place'
import { morseFetch } from './client-agent'
import { lineSoon } from './storage-line'
import { idleTimeout, mediaIdleMs } from '../../shared/media-limits'
import type { RangeFetch } from '../media/ranged-video'

export const grantReuseMs = 50_000
export interface GrantedRangeCheck { label: string; custom: Record<string, string>; contentTypes: readonly string[] }
// iOS A1 pair (review 11:0x, iOS f6d59b4d CLOCK_MONOTONIC): a grant's age must go on while the computer sleeps — the
// server's 60 s do. performance.now() is libuv's uv_hrtime (mach_absolute_time on macOS), which stands still during sleep,
// so a grant minutes old looked fresh after a wake and the next range met a 403 first. Date.now() goes on but can be set
// back. Self-review 5 R2: each time, the larger of what each clock moved since the last time is added — a step of the wall
// clock forward counts once, a step back counts as the monotonic clock's move — so the age never goes back, never stands
// still while time passes, and still sees a sleep after the wall clock was set back.
export function sleepAwareClock(mono: () => number = () => performance.now(), wall: () => number = () => Date.now()): () => number {
  let lastMono = mono(), lastWall = wall(), reached = 0
  return () => {
    const nowMono = mono(), nowWall = wall()
    const movedMono = Math.max(0, nowMono - lastMono), movedWall = nowWall - lastWall
    lastMono = nowMono; lastWall = nowWall
    reached += movedWall > movedMono ? movedWall : movedMono
    return reached
  }
}
const grantAge = sleepAwareClock()

// A part's wait on the shared grant: its own signal ends only this wait. The grant's outcome is always taken here, so a
// grant every part has left still has its failure handled.
function waitOn(task: Promise<void>, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const leave = (): void => reject(signal.reason)
    if (signal.aborted) leave(); else signal.addEventListener('abort', leave, { once: true })
    task.then(() => { signal.removeEventListener('abort', leave); resolve() }, (error: unknown) => { signal.removeEventListener('abort', leave); reject(error) })
  })
}

export function grantedRange(auth: ReadCredentials, path: string, check: GrantedRangeCheck, now: () => number = grantAge,
  retries: readonly number[] = rangeRetryMs): RangeFetch {
  const resourceURL = placeAddress(path)
  const endpoint = `${placeURL(path)}?alt=media`
  let grant: { at: number; task: Promise<void> } | null = null
  // One grant for every part asked while it lives; a part asked after ≈50 s, or after a 403, asks for a new one.
  // Release review 11-30 D6: the grant is asked under the account's signal and its own idle time, not under the part that
  // asked first, and each part waits on it alone — a part that leaves leaves only its own wait, as tdesktop asks a file
  // reference once for an origin and drops only the leaving loader's handler (apiwrap.cpp:2784-2820, :2841 crl::guard).
  const granted = (signal: AbortSignal, fresh: boolean): Promise<void> => {
    if (!fresh && grant && now() - grant.at < grantReuseMs) return waitOn(grant.task, signal)
    const current = { at: now(), task: Promise.resolve() }
    const idle = idleTimeout(mediaIdleMs, () => new RangeInterrupted(`${check.label} grant stopped`))
    lineSoon('firebasestorage.googleapis.com')
    current.task = callMorseFunction(auth, 'authorizeMorseMediaRead', { resourceURL }, AbortSignal.any([auth.signal, idle.signal]), { validate: () => {}, limit: 64 * 1024 }).then(answer => {
      if (answer.ok !== true || answer.resourceURL !== resourceURL) throw new GrantedReadFailure('denied', `${check.label} authorization denied`)
    }).catch(error => {
      if (grant === current) grant = null
      throw error instanceof MorseCallableFailure && error.delivery === 'answered' && error.status === 'NOT_FOUND' ? new MediaGone(check.label) : error
    }).finally(() => idle.stop())
    grant = current
    return waitOn(current.task, signal)
  }
  const once: RangeFetch = async (start, end, ownerSignal) => {
    const idle = idleTimeout(mediaIdleMs, () => new RangeInterrupted(`${check.label} stopped`))
    const signal = AbortSignal.any([ownerSignal, auth.signal, idle.signal])
    try {
      let response: Response | undefined
      for (let attempt = 0; attempt < 2; attempt++) {
        await granted(signal, attempt > 0)
        const authorization = await auth.authorize(signal, false)
        signal.throwIfAborted()
        response = await morseFetch(endpoint, { method: 'GET', signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
          headers: { Authorization: `Firebase ${authorization.idToken}`, 'X-Firebase-AppCheck': authorization.appCheckToken, Range: `bytes=${start}-${end}` } })
        if (response.status !== 403 || attempt > 0) break
        await response.body?.cancel()
      }
      if (response?.status === 404) { await response.body?.cancel(); throw new MediaGone(check.label) }
      if (response && interruptedStatus(response.status)) { await response.body?.cancel(); throw new RangeInterrupted(`${check.label} unavailable`) }
      if (!response || (response.status !== 206 && response.status !== 200) || !response.body) { await response?.body?.cancel(); throw new GrantedReadFailure('response', `${check.label} range refused`) }
      const headers = response.headers, type = headers.get('content-type')?.split(';')[0]?.trim() ?? null
      const customs = Object.entries(check.custom).map(([key, expected]) => [headers.get(`x-goog-meta-${key}`), expected] as const)
      if (customs.some(([seen, expected]) => seen !== null && seen !== expected) || (type && !check.contentTypes.includes(type))) {
        await response.body.cancel(); throw new GrantedReadFailure('denied', `${check.label} metadata mismatch`)
      }
      const version = headers.get('x-goog-generation') ?? ''
      const digest = /(?:^|,)\s*md5=([A-Za-z0-9+/]{22}==)\s*(?:,|$)/.exec(headers.get('x-goog-hash') ?? '')?.[1]
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(headers.get('content-range') ?? '')
      // The first answer must describe the object fully (as a whole read's headers do), or it is read whole.
      const described = customs.every(([seen]) => seen !== null) && Boolean(type) && /^\d{1,30}$/.test(version)
      if (response.status === 200 || !match || Number(match[1]) !== start || (start === 0 && !described)) {
        await response.body.cancel(); return { status: 200, bytes: Buffer.alloc(0), total: null, version }
      }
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
          if (size > limit) { chunk.value.fill(0); throw new GrantedReadFailure('response', `${check.label} range too long`) }
          chunks.push(Buffer.from(chunk.value)); chunk.value.fill(0)
        }
        bytes = Buffer.concat(chunks, size)
      } finally { for (const chunk of chunks) chunk.fill(0); await reader.cancel().catch(() => {}); reader.releaseLock() }
      return { status: 206, bytes, total: Number(match[3]), version, ...(digest ? { digest } : {}) }
    } finally { idle.stop() }
  }
  return retryingRange(once, auth.signal, retries)
}
