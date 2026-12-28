import type { MessagePosition } from './model'
import { identifier, object } from './validation'
import { tr } from './i18n'
export interface ChannelCommentsRequest { selectionId: string; requestId: string; channelId: string; postId: string; revision: string }
export interface ChannelCommentItem { revision: string; id: string; authorId: string; authorName: string; own: boolean; text: string; position: MessagePosition | null; parent: 'none' | 'present' | 'unavailable' | 'invalid'; parentId: string | null; parentAuthorName: string; photo?: import('./group-photo').GroupPhotoImage | null
  // #447: written by the channel's owner, who is the channel here: authorName and photo are the channel's.
  channel?: true
  // #363: this account's own, not in the list from the server yet: on its way, just posted, or refused.
  waiting?: import('./channel-comment-creation').CommentCreationState }
export interface ChannelCommentsSnapshot extends ChannelCommentsRequest {
  status: 'loading' | 'ready' | 'error' | 'blocked' | 'limit'; items: ChannelCommentItem[]; message: string
  // The pane's first read could not reach the server and waits for the connection (items, if any, were received earlier).
  waiting?: boolean
  // Decide-76 C5: more comments stand after these, read with «더 보기».
  more?: boolean
}
export function channelCommentsRequest(raw: unknown): ChannelCommentsRequest {
  const value = object(raw)
  if (Object.keys(value).some(key => !['selectionId', 'requestId', 'channelId', 'postId', 'revision'].includes(key)) || typeof value.revision !== 'string' || !/^[a-f0-9]{64}$/.test(value.revision)) throw new Error(tr('최신 게시물에서 댓글을 다시 열어 주세요.'))
  return { selectionId: identifier(value.selectionId), requestId: identifier(value.requestId), channelId: identifier(value.channelId), postId: identifier(value.postId), revision: value.revision }
}
