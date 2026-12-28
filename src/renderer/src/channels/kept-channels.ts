import type { ChannelPostsSnapshot } from '../../../shared/channel-posts'
import type { ChannelsSnapshot, ChannelSummary } from '../../../shared/channels'

// #638 (the user, 12-24: «채널 나갔다 들어올 때마다 사진 계속 다시그리는데»): what this window keeps of a channel it left — its posts, the tab, how
// far down it was and the pictures that were on screen — so the channel opened again is drawn whole in the frame it opens, where it was, as
// kept-views.ts does for a room (#294 (가)-1) and tdesktop for the History it holds. Main's answer is applied over it. In memory only, a few
// channels; the lock and an account change forget them, and so does an answer that is no longer the posts (a role lost, a channel gone).
export type ChannelViewMode = 'media' | 'text'
// `pictures` are images of their own, never the page's nodes (those would hold the whole screen that was taken down): while one is held, the
// same address drawn again is there at once, without asking main for it (main answers no-store; the document's list of available images).
export interface KeptChannel { posts: ChannelPostsSnapshot; mode: ChannelViewMode; count: number; scrollTop: number; pictures: readonly { src: string }[] }

const most = 8, mostPictures = 40
const channels = new Map<string, KeptChannel>()
// The channels tab the same way: main keeps its feed, the window how far down it was and what was on screen.
export interface KeptFeed { scrollTop: number; pictures: readonly { src: string }[] }
const feeds = new Map<string, KeptFeed>()
const keyOf = (accountUid: string, channelId: string): string => `${accountUid}\n${channelId}`

export function keepChannel(accountUid: string, channelId: string, view: KeptChannel): void {
  const key = keyOf(accountUid, channelId)
  channels.delete(key); channels.set(key, { ...view, posts: { ...view.posts, comments: null, media: null } })
  for (const oldest of channels.keys()) { if (channels.size <= most) break; channels.delete(oldest) }
}
export function keptChannel(accountUid: string, channelId: string): KeptChannel | null { return channels.get(keyOf(accountUid, channelId)) ?? null }
export function dropKeptChannel(accountUid: string, channelId: string): void { channels.delete(keyOf(accountUid, channelId)) }
export function keepFeed(accountUid: string, feed: KeptFeed): void { feeds.set(accountUid, feed) }
export function keptFeed(accountUid: string): KeptFeed | null { return feeds.get(accountUid) ?? null }
// #1025: which picture of a post the feed stood at, so the tab opened again shows it and not the first; the last hundred turned.
const pages = new Map<string, number>(), mostPages = 100
const pageKey = (accountUid: string, channelId: string, postId: string): string => `${keyOf(accountUid, channelId)}/${postId}`
export function keepPage(accountUid: string, channelId: string, postId: string, page: number): void {
  const key = pageKey(accountUid, channelId, postId)
  pages.delete(key); if (page > 0) pages.set(key, page)
  for (const oldest of pages.keys()) { if (pages.size <= mostPages) break; pages.delete(oldest) }
}
export function keptPage(accountUid: string, channelId: string, postId: string): number { return pages.get(pageKey(accountUid, channelId, postId)) ?? 0 }
export function forgetKeptChannels(): void { channels.clear(); feeds.clear(); pages.clear() }
// A picture held by one of them is painted with the frame it is put in, not one or two later.
export function decodingOf(url: string): 'sync' | 'async' {
  for (const kept of [...channels.values(), ...feeds.values()]) if (kept.pictures.some(picture => picture.src === url)) return 'sync'
  return 'async'
}

// The pictures of `root` on screen now.
export function shownPictures(root: Element): { src: string }[] {
  const place = root.getBoundingClientRect(), sources = new Set<string>()
  for (const image of root.querySelectorAll('img')) {
    if (sources.size >= mostPictures) break
    if (!image.src.startsWith('morse:') || !image.complete || !image.naturalWidth) continue
    const box = image.getBoundingClientRect()
    if (box.bottom > place.top && box.top < place.bottom && box.width > 0) sources.add(image.src)
  }
  return [...sources].map(src => { const held = new Image(); held.src = src; return held })
}

// #657: a post pressed elsewhere may be newer than the last visit, whose posts are drawn first. Only the server's own list says that it is not
// there; until that list is here, the press waits.
export function pressedPost<T extends { id: string }>(id: string, posts: readonly T[] | null, said: Pick<ChannelPostsSnapshot, 'status' | 'kept'> | null): T | 'wait' | null {
  const post = posts?.find(item => item.id === id)
  return post ?? (posts && said?.status === 'ready' && !said.kept ? null : 'wait')
}

// #996: main knows already that only the public posts are left to this account; what it saw as a subscriber is not drawn while they come.
export function narrowed(said: Pick<ChannelPostsSnapshot, 'status' | 'scope'> | null, last: Pick<ChannelPostsSnapshot, 'scope'> | null): boolean {
  return said?.status === 'loading' && said.scope === 'public' && last?.scope === 'member'
}

// The posts to draw: what main says, but while it only says it is reading them, the ones drawn last — unless the account's list, which is
// there, no longer has the channel or closes it.
export function drawnPosts(said: ChannelPostsSnapshot | null, last: ChannelPostsSnapshot | null, list: ChannelsSnapshot['status'] | null, channel: Pick<ChannelSummary, 'status' | 'restricted'> | null): ChannelPostsSnapshot | null {
  if (!last || (said && said.status !== 'loading')) return said
  if (channel ? channel.status === 'unavailable' || channel.status === 'error' || channel.restricted : list === 'ready') return said
  return last
}
