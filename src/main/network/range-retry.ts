// B371: one rule for both range readers of a playing video — a chat or inquiry video (download-media.ts storageRange)
// and a granted channel or story video (granted-range.ts). A network failure or a time-out is not the end of a long
// video: the same part is asked again after 1, 2 and 4 s (iOS b8ef800f · Android 475dc6e2, Media3 retries a range too).
// A refusal (an answered callable, 401 twice, 403, 404, another object's metadata) and a closed viewer or switched
// account end it at once.
import { MorseCallableFailure, pause } from './morse-callable'
import type { RangeFetch } from '../media/ranged-video'

export const rangeRetryMs: readonly number[] = [1000, 2000, 4000]
// The line stalled, or Storage answered 429/5xx: worth asking again.
export class RangeInterrupted extends Error {}
export const interruptedStatus = (status: number): boolean => status === 429 || status >= 500

const passing = (error: unknown): boolean => error instanceof RangeInterrupted || error instanceof TypeError ||
  (error instanceof MorseCallableFailure && error.delivery !== 'answered')

// `stop`: the account's signal — once it fires (signed out, switched), nothing is asked again.
export function retryingRange(once: RangeFetch, stop: AbortSignal, retries: readonly number[] = rangeRetryMs): RangeFetch {
  return async (start, end, ownerSignal) => {
    for (let retry = 0; ; retry++) {
      try { return await once(start, end, ownerSignal) }
      catch (error) {
        if (ownerSignal.aborted || stop.aborted || retry >= retries.length || !passing(error)) throw error
        await pause(retries[retry]!, AbortSignal.any([ownerSignal, stop]))
      }
    }
  }
}
