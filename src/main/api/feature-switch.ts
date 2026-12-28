import type { FirestoreDocument, WireObject } from '../network/firestore-values'
import { boolField } from '../network/firestore-values'

// Server r35 §1 (morse-feature-switch.js decide()): a switch is on for an account when it is on for everyone —
// app_config/{name}.enabled === true — or for that account — users/{uid}/featureAccess/state[field] === true. The
// account's document is written by the operator only and read by its owner only, so no app learns which other accounts
// have a feature; with none, or a read the rules refuse, the decision is the global switch alone, as before.
// Android FeatureSwitch (e8ed5297) holds the same table.
// sticker_reference_send (B195, contract «옛 앱 호환과 켜는 시점»): a sticker goes as a reference to the server's copy
// only while it is on — an app older than the reference cannot draw sticker_files; the server refuses a reference with
// STICKER_REFERENCE_OFF while it is off.
export const featureSwitches = { qr_login: 'qrLogin', two_step: 'twoStep', system_notices: 'systemNotices', sticker_reference_send: 'stickerReferenceSend', server_translation: 'serverTranslation',
  // forward_media_share (B585 (A), iOS server report 2026-11-18-b585-server.md §1): a forward names the original's media objects
  // instead of uploading them again — only while it is on; an app older than the signed read cannot show such a copy.
  forward_media_share: 'forwardMediaShare',
  // channel_forward_media (B585 (다), contract §4 덧 — review 11-27 11:2x): a channel post's media shared into chats. The app
  // reads it only to offer «전달» on a subscribers-only post, whose link a non-subscriber cannot open (backlog #37 ①-가).
  channel_forward_media: 'channelForwardMedia',
  // channel_invite_approval (contracts/490-channel-two-types.md): an invitation link may ask the owner first.
  channel_invite_approval: 'channelInviteApproval',
  // group_add_privacy (#171, contracts/group-add-privacy.md): the server judges privacy.groupAdds and takes groupAddsPrivacy —
  // the settings row shows only while it is on (an older server would skip the field and leave everyone able to add).
  group_add_privacy: 'groupAddPrivacy',
  // profile_photo_privacy (#170 B · C): the server answers profilePhotosFor and takes photoPrivacy — other people's pictures
  // are asked of it and the «프로필 사진» row shows only while it is on (reports/desktop/2026-12-02-plan-170c-desktop.md §3).
  profile_photo_privacy: 'profilePhotoPrivacy',
  // message_privacy (#173, contracts/message-privacy.md §4): the server judges privacy.messages and takes messagesPrivacy —
  // the «메시지» row shows only while it is on.
  message_privacy: 'messagePrivacy',
  // chat_media_gs_send (#181, contracts/chat-media-token.md 끝 덧): a chat object goes named by gs:// — a new attachment's
  // address and a forward's shared copies — only while it is on (iOS 1.0.32 cannot read a gs:// chat photo).
  chat_media_gs_send: 'chatMediaGsSend',
  // voice_listened (#179, server plan 2026-12-04 §3): the «played» dot of voice and round video messages and its command —
  // drawn and sent only while it is on; app_config/voice_listened.since is the day before which everything counts as played.
  voice_listened: 'voiceListened',
  // group_member_rights (#100 ③, contracts/group-permissions.md §3): the server takes chats.memberRights — the creator's «멤버 권한»
  // row shows only while it is on (off, the server refuses every memberRights write).
  group_member_rights: 'groupMemberRights',
  // group_invite_links (#118 · #903, contracts/group-invite-link.md §9-2): a group's invite links — its owner sees the places to make and send them
  // only while it is on; until the phones open such a link it is off.
  group_invite_links: 'groupInviteLinks',
  // group_new_member_history (#477, contracts/group-invite-link.md §10): a group's owner chooses whether new members see the messages from before they
  // came — the row shows only while it is on (off, the server refuses «joined»); a group already «joined» stays so whatever it says.
  group_new_member_history: 'groupNewMemberHistory',
  // channel_new_post_push (#818, contracts/818-channel-new-post-push.md): a channel's new post told to subscribers outside its discussion
  // room — the phones by push, this window by its own listen (accounts/channel-new-posts.ts), all from the day it is on.
  channel_new_post_push: 'channelNewPostPush',
  // channel_post_share (#993, contracts/993-share-channel-post.md): a channel's post shared with a friend, as itself or as a blurred card with a way to
  // subscribe; while it is on, a private channel's post is for subscribers until «전체 공개» is chosen (shared/post-audience.ts).
  channel_post_share: 'channelPostShare',
  // message_edit_command (#414, contracts/414-edit-command.md): an edit goes to the server as one command (network/message-edit-api.ts); off, it is written
  // as before.
  message_edit_command: 'messageEditCommand',
  // wider_block (#1003, contracts/1003-block-other-accounts.md): a block may take in the person's other accounts — the boxes that block offer it
  // only while it is on.
  wider_block: 'widerBlock',
  // inquiry_block_hide (#626, contracts/626-inquiry-block.md): a channel's owner blocks a person who writes to the channel, from the channel alone —
  // the button, the bar and the list show only while it is on.
  inquiry_block_hide: 'inquiryBlockHide' } as const
export type FeatureSwitchName = keyof typeof featureSwitches
export const featureAccessPath = (uid: string): string => `users/${uid}/featureAccess/state`

export function featureOn(name: FeatureSwitchName, config: FirestoreDocument | null, access: FirestoreDocument | null): boolean {
  const fields = (document: FirestoreDocument | null): Record<string, WireObject> => (document?.fields ?? {}) as Record<string, WireObject>
  return boolField(fields(config), 'enabled') || boolField(fields(access), featureSwitches[name])
}
