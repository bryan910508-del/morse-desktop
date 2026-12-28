import type { ChannelPinReference, ChannelPostPinFlag, ChannelPostPinInfo } from '../../shared/channel-post-pins'
import type { ChannelPostText } from '../../shared/channel-posts'
import { documentVersion, stringField, type FirestoreDocument } from '../network/firestore-values'
import { identifier } from '../../shared/validation'
export function channelPostPinFlag(post: FirestoreDocument): ChannelPostPinFlag {
  const field = post.fields.isPinned
  return field === undefined ? 'missing' : field.booleanValue === true ? 'pinned' : field.booleanValue === false ? 'unpinned' : 'unknown'
}
export function channelPinReference(channel: FirestoreDocument): ChannelPinReference {
  const field = channel.fields.pinnedPostId
  if (field === undefined) return { status: 'none', postId: null, source: 'missing' }
  if (field.nullValue !== undefined) return { status: 'none', postId: null, source: 'null' }
  if (field.stringValue === '') return { status: 'none', postId: null, source: 'empty' }
  try { return { status: 'known', postId: identifier(field.stringValue), source: 'value' } }
  catch { return { status: 'unknown', postId: null, source: 'invalid' } }
}
export function channelPostPinInfo(channel: FirestoreDocument, posts: ChannelPostText[], uid: string): ChannelPostPinInfo {
  const reference = channelPinReference(channel), flagged = posts.filter(post => post.pinFlag === 'pinned')
  const target = reference.postId ? posts.find(post => post.id === reference.postId) : null
  const info: ChannelPostPinInfo = { owned: stringField(channel.fields, 'ownerId', 160) === uid, channelVersion: documentVersion(channel) || null, reference, targetFlag: reference.status === 'known' ? target?.pinFlag ?? 'unobserved' : null,
    flaggedCount: flagged.length, missingCount: posts.filter(post => post.pinFlag === 'missing').length, unknownCount: posts.filter(post => post.pinFlag === 'unknown').length, comparison: 'unknown' }
  if (reference.status === 'unknown') return info
  if (flagged.some(post => post.id !== reference.postId)) info.comparison = 'inconsistent'
  else if (reference.status === 'known' && !target) info.comparison = 'unresolved'
  else if (target?.pinFlag === 'unpinned') info.comparison = 'inconsistent'
  else if (!info.missingCount && !info.unknownCount) info.comparison = 'compatible'
  return info
}
