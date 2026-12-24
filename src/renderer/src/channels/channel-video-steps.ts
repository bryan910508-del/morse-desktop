import type { ChannelPostMediaItem } from '../../../shared/channel-post-media'

// Review 11-30 21:0x F (#140, contracts/channel-video-feed.md §3-1 · §3-3 · §3-8 · §3-9): in the channel media viewer,
// ↑/↓ and one wheel notch move to the channel's previous or next video. Its stops are the (post, place in the post) pairs
// of the channel as it is shown — newest post first — kept to videos that play here: a picture is passed over, an album's
// two videos are two stops, and a post whose media cannot be read (a subscribers-only one) is left out. Down is the next,
// older one, as the feed reads down. Telegram has no such feed (its viewer moves left and right through a chat's media);
// the way through is the review's (§2), the playing is Telegram's.
export interface VideoStop { postId: string; index: number }
interface StepPost { id: string; media: readonly ChannelPostMediaItem[] }

export function channelVideoStops(posts: readonly StepPost[]): VideoStop[] {
  return posts.flatMap(post => post.media.filter(item => item.kind === 'video' && item.available && item.videoAvailable)
    .sort((a, b) => a.index - b.index).map(item => ({ postId: post.id, index: item.index })))
}

const same = (a: VideoStop, b: VideoStop): boolean => a.postId === b.postId && a.index === b.index

// The stop one step away (1: the next, older; -1: the previous, newer), or null at either end or when `at` is not a stop.
export function videoStep(posts: readonly StepPost[], at: VideoStop, step: 1 | -1): VideoStop | null {
  const stops = channelVideoStops(posts), here = stops.findIndex(stop => same(stop, at))
  return here < 0 ? null : stops[here + step] ?? null
}

// §3-8: the post on screen went away (deleted). The viewer moves to the next stop that is still there, else the one before;
// null closes it. `before`: the stops as they were while it was shown.
export function stopAfterRemoval(before: readonly VideoStop[], posts: readonly StepPost[], at: VideoStop): VideoStop | null {
  const now = channelVideoStops(posts), here = before.findIndex(stop => same(stop, at))
  if (here < 0) return null
  const still = (stop: VideoStop): boolean => now.some(other => same(other, stop))
  return before.slice(here + 1).find(still) ?? [...before.slice(0, here)].reverse().find(still) ?? null
}

// §3-9 (tdesktop OverlayWidget::handleWheelEvent, media_view_overlay_widget.cpp:7487-7517): wheel deltas are summed until
// one notch; a trackpad's swipe and the inertia after it make one step, the next coming only after the wheel has been
// still for a moment. deltaMode: 0 pixels, 1 lines, 2 pages.
export const wheelNotch = 100
export const wheelSettleMs = 200
export class WheelSteps {
  private sum = 0
  private last = -Infinity
  private settled = true
  push(deltaY: number, deltaMode: number, now: number): -1 | 0 | 1 {
    if (now - this.last >= wheelSettleMs) { this.settled = true; this.sum = 0 }
    this.last = now
    if (!this.settled) return 0
    this.sum += deltaY * (deltaMode === 1 ? 40 : deltaMode === 2 ? 800 : 1)
    if (Math.abs(this.sum) < wheelNotch) return 0
    const step = this.sum > 0 ? 1 : -1
    this.sum = 0; this.settled = false
    return step
  }
}

// Review 12-03 15:1x ① (#140 §3-2): the media grid's tile shows one item of its post — the first with a picture, else the
// first (channel-section.tsx PostTile). When that item is a video that plays here, pressing the tile opens that video
// in the viewer, where ↑/↓ go on through the channel's videos; anything else (a picture, a subscribers-only or
// unreadable item) opens the post card as before.
export function gridVideoStop(post: StepPost): VideoStop | null {
  const item = post.media.find(entry => entry.picture) ?? post.media[0]
  return item && item.kind === 'video' && item.available && item.videoAvailable ? { postId: post.id, index: item.index } : null
}

// #454 (user 12-20): a channel's video opens with its sound on; turned off, it stays off for every one after it while the app runs.
export const channelSound = { muted: false }
