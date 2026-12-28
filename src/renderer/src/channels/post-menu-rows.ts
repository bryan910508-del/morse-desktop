// #451 §3: what a channel post's menu offers besides its own rows. The owner's own posts have none of them.
// `firstList`: hiding takes a post out of the first list and of nothing else (§4), so only there is it offered, as on the phones (#1090).
export type ChannelPostMenuRow = 'hide' | 'unsubscribe' | 'report'
export function channelPostMenuRows(post: { own: boolean; owned: boolean; subscribed: boolean; firstList: boolean }): ChannelPostMenuRow[] {
  return [...(post.firstList && !post.own && !post.owned ? ['hide' as const] : []), ...(post.subscribed && !post.owned ? ['unsubscribe' as const] : []), ...(!post.own ? ['report' as const] : [])]
}
