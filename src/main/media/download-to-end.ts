import type { ReadCredentials } from '../network/firestore-rpc'
import { pause } from '../network/morse-callable'
import { rangeRetryMs } from '../network/range-retry'
import { maxReceivedMediaBytes } from '../../shared/media-limits'
import { chatMediaGrants, type ChatMediaGrants } from './chat-media-grant'
import { downloadMedia, KeptParts } from './download-media'
import type { MediaResource } from './media-document'
import { lineFailure } from './preview-interrupted'

// #630 (review 12-23): an attachment the person asked for. It was given up two minutes after it began, however well it came: a large file on a slow
// line never opened. It is given up when nothing has come for 30 seconds (mediaIdleMs), as tdesktop's loader has no end for a whole file, and what
// had come is kept: the rest alone is asked for after 1, 2 and 4 seconds, counted anew each time some of it came. What the server refuses,
// or the person stops, ends it at once. maxBytes: a file that comes by itself, up to its setting (#163). A channel's own media (grantPostId) begins anew: its one read is checked as a whole.
export async function downloadToEnd(credentials: ReadCredentials, resource: MediaResource, signal: AbortSignal, current: () => void,
  progress: (loaded: number, total: number | null) => void, waits: readonly number[] = rangeRetryMs, grants: ChatMediaGrants = chatMediaGrants, maxBytes = maxReceivedMediaBytes): Promise<Buffer> {
  const kept = new KeptParts(), stop = AbortSignal.any([signal, credentials.signal])
  try {
    for (let retry = 0, had = 0; ; retry++) {
      try { return await downloadMedia(credentials, resource, signal, current, progress, maxBytes, grants, kept) }
      catch (error) {
        if (kept.size > had) { had = kept.size; retry = 0 }
        if (stop.aborted || retry >= waits.length || !lineFailure(error)) throw error
        await pause(waits[retry]!, stop)
      }
    }
  } finally { kept.close() }
}
