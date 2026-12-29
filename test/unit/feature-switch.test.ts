import assert from 'node:assert/strict'
import { test } from 'node:test'
import { featureAccessPath, featureOn, featureSwitches, type FeatureSwitchName } from '../../src/main/api/feature-switch'
import { decodeTwoStepSettings } from '../../src/main/api/two-step-settings'
import { qrSwitchOn } from '../../src/main/auth/qr-login'

// Server r35 §1 (morse-feature-switch.js decide(), MorseIOS fca81df6) and Android FeatureSwitchTest (e8ed5297): the
// same table, so the app offers what the server allows.
const doc = (fields: Record<string, unknown>) => ({ name: 'x', fields }) as never
const flag = (value: unknown) => typeof value === 'boolean' ? { booleanValue: value } : { stringValue: String(value) }
const names = Object.keys(featureSwitches) as FeatureSwitchName[]

test('a switch is on for everyone or for the account', () => {
  for (const name of names) {
    const field = featureSwitches[name]
    assert.equal(featureOn(name, doc({ enabled: flag(true) }), null), true, name)
    assert.equal(featureOn(name, doc({ enabled: flag(true) }), doc({ [field]: flag(false) })), true, name)
    assert.equal(featureOn(name, null, doc({ [field]: flag(true) })), true, name)
    assert.equal(featureOn(name, doc({ enabled: flag(false) }), doc({ [field]: flag(true) })), true, name)
  }
})

test('off unless one says true', () => {
  for (const name of names) {
    assert.equal(featureOn(name, null, null), false, 'no documents')
    assert.equal(featureOn(name, doc({ enabled: flag(false) }), null), false, 'an unread account document is none')
    assert.equal(featureOn(name, doc({ enabled: flag('true') }), doc({ [featureSwitches[name]]: flag('true') })), false, '=== true only')
    const others = Object.fromEntries(names.filter(other => other !== name).map(other => [featureSwitches[other], flag(true)]))
    assert.equal(featureOn(name, null, doc(others)), false, 'another switch\'s field')
  }
})

test('the server\'s names', () => {
  assert.deepEqual(featureSwitches, { qr_login: 'qrLogin', two_step: 'twoStep', system_notices: 'systemNotices', sticker_reference_send: 'stickerReferenceSend', server_translation: 'serverTranslation',
    forward_media_share: 'forwardMediaShare',
    // Backlog #37 ①-가: the server's table names it so (morse-feature-switch.js:22 @d0d3ed17).
    channel_forward_media: 'channelForwardMedia', channel_invite_approval: 'channelInviteApproval',
    // #171 (contracts/group-add-privacy.md §9 Desktop line): the name the server is asked to add to its table beside privacyApart
    // (morse-feature-switch.js SWITCHES — not there yet at 6ef3b4df; until it is, app_config/group_add_privacy alone turns it on).
    group_add_privacy: 'groupAddPrivacy',
    // #903: links to groups in people's messages are not offered until the server says so.
    group_invite_links: 'groupInviteLinks',
    // #477 (contracts/group-invite-link.md §10-1): group_new_member_history ↔ groupNewMemberHistory.
    group_new_member_history: 'groupNewMemberHistory',
    // #181 (contracts/chat-media-token.md 끝 덧): the server's name for gs:// chat objects.
    chat_media_gs_send: 'chatMediaGsSend',
    // #179 (server plan 2026-12-04 §3): voice_listened ↔ voiceListened.
    voice_listened: 'voiceListened',
    // #100 ③ (contracts/group-permissions.md §3): group_member_rights ↔ groupMemberRights.
    group_member_rights: 'groupMemberRights',
    // #818 (contracts/818-channel-new-post-push.md): channel_new_post_push ↔ channelNewPostPush (server morse-feature-switch.js).
    channel_new_post_push: 'channelNewPostPush', channel_post_share: 'channelPostShare',
    // #414 (contracts/414-edit-command.md): message_edit_command ↔ messageEditCommand (server morse-message-edit.js SWITCH_FIELD).
    message_edit_command: 'messageEditCommand', wider_block: 'widerBlock', inquiry_block_hide: 'inquiryBlockHide', recently_deleted: 'recentlyDeleted', recently_deleted_both: 'recentlyDeletedBoth', channel_identity: 'channelIdentity', note_checklists: 'noteChecklists', note_shelf: 'noteShelf', discussion_size: 'discussionSize', poll_making: 'pollMaking', seoul_media_upload: 'seoulMediaUpload',
    // #170 B · C (reports/desktop/2026-12-02-plan-170c-desktop.md §7): the name the server is asked to add beside profilePhotosFor.
    profile_photo_privacy: 'profilePhotoPrivacy',
    // #173 (contracts/message-privacy.md §4): the name the server is asked to add beside the messages rule.
    message_privacy: 'messagePrivacy' })
  assert.equal(featureAccessPath('u1'), 'users/u1/featureAccess/state')
})

test('two-step: a password may be set while the switch is on for this account alone', () => {
  assert.equal(decodeTwoStepSettings(null, doc({ enabled: flag(false) }), doc({ twoStep: flag(true) })).available, true)
  assert.equal(decodeTwoStepSettings(null, doc({ enabled: flag(false) }), doc({ qrLogin: flag(true) })).available, false)
  assert.equal(decodeTwoStepSettings(null, doc({ enabled: flag(false) }), null).available, false)
})

test('QR before sign-in (가): a release shows it only when on for everyone; a test build also while testing', () => {
  const testing = { fields: { enabled: { booleanValue: false }, testing: { booleanValue: true } } }
  assert.equal(qrSwitchOn(testing), false, 'release')
  assert.equal(qrSwitchOn(testing, true), true, 'Phase1 or a development run')
  assert.equal(qrSwitchOn({ fields: { enabled: { booleanValue: true } } }), true)
  assert.equal(qrSwitchOn({ fields: { testing: { stringValue: 'true' } } }, true), false)
  assert.equal(qrSwitchOn(null, true), false)
})
