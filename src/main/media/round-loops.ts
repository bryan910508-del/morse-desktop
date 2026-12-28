import type { MediaRequest } from '../../shared/media'
import type { MediaCache } from '../accounts/media-cache'
import type { ReadCredentials } from '../network/firestore-rpc'
import { storageRange } from './download-media'
import { downloadToEnd } from './download-to-end'
import type { MediaResource } from './media-document'
import { type LoopSource, QuietLoops } from './quiet-loops'
import type { RangeFetch } from './ranged-video'

// #631 (the user 12-23): a round video plays by itself in its bubble, silent and over again, while it is on screen
// (tdesktop Gif::draw → playAnimation(true), history_view_gif.cpp:693; iOS scheduleAutoplayIfAllowed; Android syncAutoplay).
// The window asks for one as its place comes on screen and lets it go as it leaves (history/round-loop.ts). Several may be
// open at once, beside the one attachment the person opened (media-session.ts). `limit`: roundLoopLimit, auto-download.ts.
export class RoundLoops extends QuietLoops {
  constructor(credentials: ReadCredentials, private readonly resolve: (chatId: string, request: MediaRequest) => MediaResource | null,
    cache: Pick<MediaCache, 'has' | 'read' | 'write' | 'delete'>,
    private readonly range = (resource: MediaResource): RangeFetch => storageRange(credentials, resource.path!, undefined, resource.shared),
    private readonly download: typeof downloadToEnd = downloadToEnd) { super(credentials, cache) }

  open(chatId: string, request: MediaRequest, limit: number, whole = false): Promise<string | null> {
    return this.play(request.requestId, (): LoopSource | null => {
      const resource = this.resolve(chatId, request)
      return resource?.path && resource.round && resource.summary.available && !resource.summary.blind
        ? { path: resource.path, range: this.range(resource), all: (signal, current, progress) => this.download(this.credentials, resource, signal, current, progress) } : null
    }, limit, whole)
  }
}
