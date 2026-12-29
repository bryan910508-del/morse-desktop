import type { CommentDraftRecord } from '../../shared/channel-comment-drafts'
import { documents, type FirestoreDocument } from '../network/firestore-values'

// #1146: a post deleted on another device, or by another person, is never opened again, so nothing here would let go of the comment begun under it.
// Its deletion record says so (channels/{id}/deletedPosts); one that cannot be read says nothing, and the words stay.
export async function forgetDeletedPostDrafts(drafts: readonly CommentDraftRecord[], read: (path: string) => Promise<FirestoreDocument | null>,
  forget: (channelId: string, postId: string) => Promise<void> | void): Promise<void> {
  for (const { channelId, postId } of drafts) {
    let gone = false
    try { gone = Boolean(await read(`${documents}/channels/${channelId}/deletedPosts/${postId}`)) } catch { continue }
    if (gone) await forget(channelId, postId)
  }
}
