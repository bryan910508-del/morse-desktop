import { desktop } from '../app/store'
import { ui } from '../app/ui'

// #1178: a post of a channel that names nobody is by the channel, an admin's own as well. Who wrote it stands beside it for the channel's admins, and is asked for
// once, when the post's menu is opened: one's own may be deleted and is not reported. Every other menu opens at once; this one within a second, as it was when
// nothing answers (Android ChannelPostWriters). tdesktop's server says it with the post (channel admins' `from_id` beside `post_author`).
let waiting = false
export function openWithWriter(accountUid: string, channelId: string, post: { id: string; own?: boolean; byChannel?: boolean }, open: (own: boolean) => void): void {
  if (post.own || !post.byChannel) { open(post.own === true); return }
  if (waiting) return
  waiting = true
  const at = ui().channelId, done = (own: boolean): void => {
    waiting = false
    if (desktop.value?.activeAccountUid === accountUid && !desktop.value.appLock?.locked && ui().channelId === at) open(own)
  }
  void window.morse.wroteChannelPost(accountUid, { channelId, postId: post.id }).then(own => done(own === true), () => done(false))
}
