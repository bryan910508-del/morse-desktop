import { lineFailure } from '../media/preview-interrupted'
import { photoRetryMs } from '../../shared/photo-retry'
import { reachability } from './reachability'

// #619 S20: a profile picture, a group's or a channel's, whose line dropped is not a picture that cannot be read. It was put with those, and a
// letter stood in its place until its address changed or the app was locked. tdesktop's loader outlives a dropped line — only the server's own error
// ends it (download_manager_mtproto.cpp:944-951). So it is asked again: at once when the network is back (reachability.ts), else after a while.
export const pictureWaitMs = 60_000
const dropped = (error: unknown): boolean => lineFailure(error) || (error instanceof Error && error.name === 'TimeoutError')

export async function throughDrops(once: () => Promise<void>, signal: AbortSignal, valid: () => void, waits: readonly number[] = photoRetryMs): Promise<void> {
  for (let drops = 0; ; drops++) {
    try { await once(); return }
    catch (error) {
      signal.throwIfAborted(); valid()
      if (!dropped(error)) throw error
      await lineOrWait(waits[drops] ?? pictureWaitMs, signal); valid()
    }
  }
}
function lineOrWait(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const end = (): void => { clearTimeout(timer); stop(); signal.removeEventListener('abort', aborted) }
    const aborted = (): void => { end(); reject(signal.reason) }, done = (): void => { end(); resolve() }
    const timer = setTimeout(done, milliseconds), stop = reachability.subscribe(done)
    timer.unref?.()
    signal.addEventListener('abort', aborted, { once: true })
    if (signal.aborted) aborted()
  })
}
