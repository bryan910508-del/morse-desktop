import type { ChannelPostMediaItem, ChannelPostMediaSnapshot } from './channel-post-media'
import type { MessagePosition } from './model'
import { identifier, object } from './validation'
import { tr } from './i18n'

export interface ChannelPostsRequest { requestId: string; channelId: string }
export interface ChannelPostText {
  pinFlag: import('./channel-post-pins').ChannelPostPinFlag
  own: boolean
  // It names its channel for its writer (#564): an admin's own is known once asked (#1178).
  byChannel?: true
  editableText: string | null
  // The post was changed after it went out (its `editedAt`), written «수정됨» beside its time as Telegram writes «edited».
  edited: boolean
  likes: import('./channel-post-like').ChannelPostLikes
  // Review 11-30 18:0x ③: it can go into chats as copies (its media shared, or its words alone) — what a subscribers-only
  // post needs for «전달» (channel-posts.ts decodeChannelPost).
  forwardsAsCopy?: boolean
  // openToAll (#993): «전체 공개» chosen in a private channel (post-audience.ts); asked: its author was asked, whatever the answer.
  visibility: 'public' | 'subscribers'; openToAll: boolean; asked?: true; id: string; revision: string; mediaCount: number; media: ChannelPostMediaItem[]; position: MessagePosition; text: string; hasMedia: boolean; pinned: boolean; likeCount: number | null; commentCount: number | null
}
export interface ChannelPostsSnapshot extends ChannelPostsRequest {
  authoring: import('./channel-post-authoring').ChannelPostAuthoring | null
  pins: import('./channel-post-pins').ChannelPostPinInfo | null
  comments: import('./channel-comments').ChannelCommentsSnapshot | null
  scope: 'public' | 'member' | null
  status: 'loading' | 'ready' | 'blocked' | 'error' | 'limit'
  posts: ChannelPostText[]
  media: ChannelPostMediaSnapshot | null
  message: string
  // #657: 'ready' with the posts of the last visit; the server has not answered for this one yet.
  kept?: true
}
export function channelPostsRequest(raw: unknown): ChannelPostsRequest {
  const value = object(raw)
  if (Object.keys(value).some(key => !['requestId', 'channelId'].includes(key))) throw new Error(tr('채널을 다시 선택해 주세요.'))
  return { requestId: identifier(value.requestId), channelId: identifier(value.channelId) }
}
