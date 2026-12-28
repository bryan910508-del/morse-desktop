// #993 (the user 12-26, contracts/993-share-channel-post.md §2): who sees a channel's post. `open` is «전체 공개» chosen in a private channel:
// the post's `visibility: public` with `openToAll: true`, which alone lets a friend it is shared with see it. A private channel's `public`
// without it is a post from before, whose author chose nothing: «구독자만». In a public channel there is nothing to choose, `open` is `public`.
export type PostAudience = 'public' | 'subscribers' | 'open'
export const isPostAudience = (value: unknown): value is PostAudience => value === 'public' || value === 'subscribers' || value === 'open'

// closed: a private channel, while channel_post_share is on. With the switch off nothing is asked, and everything is as it was.
export function postAudience(stored: PostAudience, closed: boolean): PostAudience {
  return closed ? stored === 'open' ? 'open' : 'subscribers' : stored === 'open' ? 'public' : stored
}
export function storedAudience(post: { visibility: 'public' | 'subscribers'; openToAll: boolean }): PostAudience {
  return post.visibility === 'public' && post.openToAll ? 'open' : post.visibility
}
