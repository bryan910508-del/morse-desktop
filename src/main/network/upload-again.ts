import { AuthenticationFailure } from '../auth/contracts'

// #465 (the user, Russia 12-21): the line to the photo server may break while everything else goes. An upload that a cut stopped
// goes on from where the server has it, as tdesktop's Uploader asks for its parts again (storage/file_upload.cpp) — each try of the
// resumable upload looks first at what is there — until its own time is over. What the server refuses ends it at once.
export class UploadCut extends Error { constructor() { super('Upload cut'); this.name = 'UploadCut' } }
export function lineCut(error: unknown): boolean {
  if (error instanceof UploadCut || (error instanceof AuthenticationFailure && error.code === 'network')) return true
  if (!(error instanceof Error)) return false
  return error.name === 'TimeoutError' || error.name === 'AbortError' || (error instanceof TypeError && (error.cause !== undefined || /fetch failed|terminated/.test(error.message)))
}
// An answer of 5xx is the server not managing, not a refusal.
export async function refuseBroken(response: Response): Promise<Response> {
  if (response.status >= 500) { await response.body?.cancel(); throw new UploadCut() }
  return response
}
const pauseMs = (attempt: number): number => Math.min(8000, 1000 * 2 ** attempt)
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => { signal.removeEventListener('abort', stop); done() }, ms)
    const stop = (): void => { clearTimeout(timer); fail(signal.reason) }
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true })
  })
}
// No new try begins `forMs` after the first (iOS the same, a minute for a picked photo); one under way goes on.
export const pickedPhotoTriesMs = 60000
export async function uploadAgain<T>(signal: AbortSignal, attempt: () => Promise<T>, forMs = Infinity): Promise<T> {
  const until = Date.now() + forMs
  for (let tries = 0; ; tries++) {
    try { return await attempt() }
    catch (error) { if (signal.aborted || !lineCut(error) || Date.now() + pauseMs(tries) > until) throw error; await wait(pauseMs(tries), signal) }
  }
}
// The same for an upload that goes only while its account may (the message line up, not locked): `cut` stops the try under way, and the
// next begins when `allowed` passes again.
export class UploadLine {
  private part: AbortController | null = null
  private running = false
  constructor(private readonly forMs = pickedPhotoTriesMs) {}
  // Whether an upload was there to be cut.
  cut(): boolean { this.part?.abort(); return this.running }
  async run<T>(signal: AbortSignal, allowed: () => void, attempt: (signal: AbortSignal, allowed: () => void) => Promise<T>): Promise<T> {
    this.running = true
    const until = Date.now() + this.forMs
    try {
      return await uploadAgain(signal, async () => {
        while (true) { try { allowed(); break } catch { signal.throwIfAborted(); if (Date.now() > until) throw new UploadCut(); await wait(250, signal) } }
        const part = new AbortController(); this.part = part
        return attempt(AbortSignal.any([signal, part.signal]), () => { try { allowed() } catch { throw new UploadCut() } })
      }, this.forMs)
    } finally { this.running = false; this.part = null }
  }
}
