import { maxReceivedMediaBytes } from '../../shared/media-limits'
import type { MediaCache } from '../accounts/media-cache'
import type { ReadCredentials } from '../network/firestore-rpc'
import { QuietLoops } from './quiet-loops'
import type { AheadVideo } from './videos-ahead'

// #453 (the user 12-26, contracts/987-channel-post-viewer.md §4): of a channel list's posts, the one film seen most plays where it stands, silent
// and over again (channels/feed-films.ts chooses it). One at a time in the account: the next one asked for takes the place of the last.
// Whatever its size, for only what is watched comes (1 MiB at a time and 8 ahead); where videos of channels are not to come by themselves, only
// one this device has. One that cannot be read in pieces keeps its picture and ▶, and is read whole when it is opened.
export class ChannelFilms extends QuietLoops {
  private now: { id: string; path: string } | null = null
  // `moved`: another one reads now, or none (the reading ahead leaves it to itself, videos-ahead.ts makeWay).
  constructor(credentials: ReadCredentials, cache: Pick<MediaCache, 'has' | 'read' | 'write' | 'delete'>, private readonly moved: (path: string | null) => void) { super(credentials, cache) }

  async open(id: string, find: () => AheadVideo | null, allowed: boolean): Promise<string | null> {
    this.clear()
    const source = this.closed ? null : find()
    if (!source) return null
    this.set({ id, path: source.path })
    let token: string | null = null
    try { token = await this.play(id, find, allowed ? maxReceivedMediaBytes - 1 : 0, false) } finally { if (!token) this.left(id) }
    return token
  }
  private set(now: { id: string; path: string } | null): void { this.now = now; this.moved(now?.path ?? null) }
  private left(id: string): void { if (this.now?.id === id) this.set(null) }
  override close(id: string): void { super.close(id); this.left(id) }
  override clear(): void { super.clear(); if (this.now) this.set(null) }
}
