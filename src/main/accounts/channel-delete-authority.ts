import { documentVersion, documents, mapField, stringField, type FirestoreDocument } from '../network/firestore-values'

// Who may delete a channel's posts and comments (A1 contract §3-5, user decision 2026-09-30, Telegram's rule —
// telegram-refs R-1/R-2: the owner or an admin with delete_messages deletes anything, an author their own):
//   'moderator' — the channel's owner, or an admin whose permissions.canDeleteMessages is stored true (a missing flag is
//                  false, as channel-admin-values.ts reads it and the rules' channelAdminHasPerm require);
//   'author'    — anyone for what they wrote themselves (Morse keeps this for an author no longer an admin);
//   'none'      — no one else.
// `admin` is channels/{id}/admins/{uid} as read from the server, or undefined when there is none.
export type ChannelDeleteRole = 'owner' | 'moderator' | 'author' | 'none'
export function channelDeleteRole(uid: string, channel: FirestoreDocument, admin: FirestoreDocument | undefined, authorId: string): ChannelDeleteRole {
  if (stringField(channel.fields, 'ownerId', 160) === uid) return 'owner'
  if (admin && admin.name === `${channel.name}/admins/${uid}` && documentVersion(admin) &&
      (admin.fields.userId === undefined || stringField(admin.fields, 'userId', 160) === uid) &&
      mapField(admin.fields, 'permissions').canDeleteMessages?.booleanValue === true) return 'moderator'
  return authorId === uid ? 'author' : 'none'
}
// #100: whether this account pins in a channel's discussion — the channel's owner, or an admin of it with canPinMessages,
// checked as channelDeleteRole checks its admin document (tdesktop data_peer.cpp:683-695, a channel's creator or right).
export function channelPinsMessages(uid: string, channel: FirestoreDocument, admin: FirestoreDocument | undefined): boolean {
  if (stringField(channel.fields, 'ownerId', 160) === uid) return true
  return Boolean(admin && admin.name === `${channel.name}/admins/${uid}` && documentVersion(admin) &&
    (admin.fields.userId === undefined || stringField(admin.fields, 'userId', 160) === uid) &&
    mapField(admin.fields, 'permissions').canPinMessages?.booleanValue === true)
}
// #761: whether this account takes people out of a channel's discussion and lets them back — its owner, or an admin of it with canManageSubscribers stored true,
// as the server asks (morse-discussion-bans.js managerOf).
export function channelManagesPeople(uid: string, channel: FirestoreDocument, admin: FirestoreDocument | undefined): boolean {
  if (stringField(channel.fields, 'ownerId', 160) === uid) return true
  return Boolean(admin && admin.name === `${channel.name}/admins/${uid}` && documentVersion(admin) &&
    (admin.fields.userId === undefined || stringField(admin.fields, 'userId', 160) === uid) &&
    mapField(admin.fields, 'permissions').canManageSubscribers?.booleanValue === true)
}
export const adminPath = (channelId: string, uid: string): string => `${documents}/channels/${channelId}/admins/${uid}`
