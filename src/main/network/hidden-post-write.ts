import { identifier } from '../../shared/validation'
import { documents, type WireObject } from './firestore-values'

// #451 §4-1 (contracts/451-channel-post-menu.md): users/{uid}/private/chatSettings keeps hiddenPosts {channelId: {postId: time}}. Each change names only
// its own post's path, so the account's other settings there and what another device hid stay; an id may hold «-», so both are quoted.
export interface HiddenPostChange { channelId: string; postId: string; hide: boolean; dropped: { channelId: string; postId: string }[] }
const fieldPath = (channelId: string, postId: string): string => `hiddenPosts.\`${identifier(channelId)}\`.\`${identifier(postId)}\``

export function hidePostWrite(uid: string, change: HiddenPostChange): WireObject {
  const update = { name: `${documents}/users/${identifier(uid)}/private/chatSettings`, fields: {} }, path = fieldPath(change.channelId, change.postId)
  if (!change.hide) return { update, updateMask: { fieldPaths: [path] } }
  return { update, updateMask: { fieldPaths: change.dropped.map(item => fieldPath(item.channelId, item.postId)) }, updateTransforms: [{ fieldPath: path, setToServerValue: 'REQUEST_TIME' }] }
}
