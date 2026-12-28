import { postVisibilityRequest, type PostVisibilityRequest } from '../../../shared/channel-post-visibility'
import type { ChannelPostsSnapshot, ChannelPostText } from '../../../shared/channel-posts'
import { postAudience, storedAudience } from '../../../shared/post-audience'
import { tr } from '../../../shared/i18n'
export function visibilityEditable(snapshot: ChannelPostsSnapshot | null, postId: string): ChannelPostText | null {
  const info = snapshot?.authoring
  if (snapshot?.status !== 'ready' || !snapshot.pins?.owned || !snapshot.pins.channelVersion || !info || info.channelVersion !== snapshot.pins.channelVersion || info.publicChannel === null) return null
  return snapshot.posts.find(post => post.id === postId && post.own && post.editableText !== null) ?? null
}
// #993: with channel_post_share on, a private channel's posts are «구독자만» until «전체 공개» is chosen (post-audience.ts).
export const closedChannel = (snapshot: ChannelPostsSnapshot | null, sharing: boolean): boolean => sharing && snapshot?.authoring?.publicChannel === false
export const shownAudience = (snapshot: ChannelPostsSnapshot | null, post: ChannelPostText, sharing: boolean): 'open' | 'subscribers' =>
  postAudience(storedAudience(post), closedChannel(snapshot, sharing)) === 'subscribers' ? 'subscribers' : 'open'
// A private channel's post from before has nothing to change here: it stays «구독자만», and is shared as a card (contracts/993, last part).
export function audienceEditable(snapshot: ChannelPostsSnapshot | null, postId: string, sharing: boolean): ChannelPostText | null {
  const post = visibilityEditable(snapshot, postId)
  return post && closedChannel(snapshot, sharing) && !post.asked ? null : post
}
export function preparePostVisibility(snapshot: ChannelPostsSnapshot, postId: string, sharing: boolean): PostVisibilityRequest {
  const post = audienceEditable(snapshot, postId, sharing)
  if (!post) throw new Error(tr('현재 본인 채널과 게시물 공개 범위를 확인해 주세요.'))
  return postVisibilityRequest({ id: crypto.randomUUID(), requestId: snapshot.requestId, channelId: snapshot.channelId, channelVersion: snapshot.pins!.channelVersion, postId, revision: post.revision, previous: storedAudience(post), next: shownAudience(snapshot, post, sharing) === 'open' ? 'subscribers' : closedChannel(snapshot, sharing) ? 'open' : 'public', publicChannel: snapshot.authoring!.publicChannel })
}
export function postVisibilityCurrent(snapshot: ChannelPostsSnapshot | null, request: PostVisibilityRequest): boolean {
  const post = visibilityEditable(snapshot, request.postId)
  return Boolean(post && snapshot?.requestId === request.requestId && snapshot.channelId === request.channelId && snapshot.pins?.channelVersion === request.channelVersion && snapshot.authoring?.publicChannel === request.publicChannel && post.revision === request.revision && storedAudience(post) === request.previous)
}
