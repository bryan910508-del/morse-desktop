import type { FirestoreDocument } from '../network/firestore-values'
import type { ChannelPostSend } from '../storage/forward-table'
import { storedAudience } from '../../shared/post-audience'
import { outgoingText } from '../../shared/validation'
import { decodeChannelPost } from './channel-posts'
import { channelPostCopies, channelPostWords, maxChannelCopyCaption, type ChannelPostAnswer, type ChannelShared } from './forward-media-share'

// #993 (contracts/993-share-channel-post.md §2 · «서버 답» ㉠): while channel_post_share is on, a post of a channel this account is in goes into chats as
// itself when everyone may see it — a public channel's «전체 공개», or a private channel's whose author chose it — and else as a card its reader
// subscribes from. A private channel's link opens for nobody it is shared with, so it never stands in for either.
export interface PostToShare { channelId: string; postId: string; channelName: string; publicChannel: boolean; open: boolean; doc: FirestoreDocument; text: string }
export function postToShare(uid: string, channel: { id: string; name: string; isPublic: boolean }, doc: FirestoreDocument): PostToShare {
  const post = decodeChannelPost(doc, channel.id, 'member', uid)
  return { channelId: channel.id, postId: post.id, channelName: channel.name, publicChannel: channel.isPublic, open: channel.isPublic ? post.visibility === 'public' : storedAudience(post) === 'open', doc, text: post.text }
}
// A post of words alone that everyone may see: the server has nothing to share for it, and writes the post's words into the message itself.
export const openWords = (post: PostToShare): string | null => post.open ? channelPostWords(post.doc, post.text) : null

// The post's photos and videos; words too long for a caption (1024) follow as a message of their own.
function copiesOf(post: PostToShare, shared: ChannelShared): ChannelPostSend | null {
  const words = post.text.trim(), apart = words.length > maxChannelCopyCaption
  if (apart) try { if (outgoingText(words) !== words) return null } catch { return null }
  const copies = channelPostCopies(post.doc, post.channelId, shared, apart ? '' : post.text)
  return copies && { copies, ...(apart ? { words } : {}) }
}
// What each chat gets. A chat with neither gets the link of a post it can open, and nothing (unsent) of one it cannot.
// #1050: a server whose switch went off a moment before this app read it so answers a subscribers-only post with its photos, as before there were
// cards. They do not go: the person was shown that the post is for subscribers.
export function planPostShare(post: PostToShare, chats: readonly string[], answers: ReadonlyMap<string, ChannelPostAnswer>): { sends: Record<string, ChannelPostSend>; link: boolean; unsent: string[] } {
  const words = openWords(post), link = post.open && post.publicChannel, sends: Record<string, ChannelPostSend> = {}, unsent: string[] = []
  for (const chatId of chats) {
    const answer = answers.get(chatId), send = words !== null ? { words } : answer?.card ? { card: answer.card } : answer?.shared && post.open ? copiesOf(post, answer.shared) : null
    if (send) sends[chatId] = send
    else if (!link) unsent.push(chatId)
  }
  return { sends, link, unsent }
}
