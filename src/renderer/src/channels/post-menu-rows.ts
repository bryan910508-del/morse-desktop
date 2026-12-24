// #451 §3: what a channel post's menu offers besides its own rows. The owner's own posts have none of them.
export type ChannelPostMenuRow = 'hide' | 'unsubscribe' | 'report'
export function channelPostMenuRows(post: { own: boolean; owned: boolean; subscribed: boolean }): ChannelPostMenuRow[] {
  return [...(!post.own && !post.owned ? ['hide' as const] : []), ...(post.subscribed && !post.owned ? ['unsubscribe' as const] : []), ...(!post.own ? ['report' as const] : [])]
}
