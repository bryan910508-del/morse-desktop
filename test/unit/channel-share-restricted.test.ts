import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as values from '../../src/main/accounts/channel-discovery-values'
import { ChannelsSession, decodeChannelSummary } from '../../src/main/accounts/channels'
import { ChannelPublicPreview } from '../../src/main/accounts/channel-public-preview'
import * as preview from '../../src/shared/channel-public-preview'
import { documents, documentVersion, type FirestoreDocument } from '../../src/main/network/firestore-values'

// Review 11-25 11:0x ① (three apps alike): the share rule looks at the operator's closing itself (`restriction`, A10
// §3-3-5), as iOS's MorseChannelPostLink.channelOpens does (`!restricted`, ChannelShareSheet.swift:13 @5c3e5abd) and
// Android's linkOpens now does. The server's trigger also turns isPublic off when it closes a channel
// (morse-room-restriction.js:4-5), but until it runs the channel still reads as public — and its link would reach people
// who cannot open it. Every place Desktop offers a channel or its post for sharing asks the one rule: the channel's
// summary (publicSharing: «전달» · «링크 복사» · the info panel's link and share text), main's check when it is pressed
// (ChannelsSession.shareLink), and the link preview's share (ChannelPublicPreview.shareLink and its buttons).
const channel = (fields: Record<string, unknown>, id = 'c1'): FirestoreDocument => ({
  name: `${documents}/channels/${id}`, updateTime: { seconds: '1788220900', nanos: 0 },
  fields: { id: { stringValue: id }, name: { stringValue: '채널' }, ownerId: { stringValue: 'owner' }, createdAt: { timestampValue: { seconds: '1788220800', nanos: 0 } },
    isPublic: { booleanValue: true }, type: { stringValue: 'public' }, ...fields } as FirestoreDocument['fields']
})
const closings: Array<[string, Record<string, unknown>]> = [
  ['a reason', { restriction: { stringValue: 'spam' } }],
  ['the server\'s map', { restriction: { mapValue: { fields: { reason: { stringValue: 'spam' }, wasPublic: { booleanValue: true } } } } }]
]
const open = channel({}), notClosed = channel({ restriction: { nullValue: null } })

test('the one rule: a public channel the operator has not closed', () => {
  const shareable = (values as Record<string, unknown>).shareableChannelMetadata as ((doc: FirestoreDocument) => unknown) | undefined
  assert.equal(typeof shareable, 'function', 'shareableChannelMetadata')
  assert.equal((shareable!(open) as { access: string }).access, 'public')
  assert.equal((shareable!(notClosed) as { access: string }).access, 'public', 'restriction null is not closed')
  for (const [label, fields] of closings) {
    assert.throws(() => shareable!(channel(fields)), (error: Error) => error.message === '현재 공개 채널을 확인할 수 없습니다.', label)
    assert.equal(values.linkedChannelMetadata(channel(fields)).access, 'public', `${label}: still what the link shows`)
  }
  const sharable = (preview as Record<string, unknown>).channelShareable as ((metadata: unknown) => boolean) | undefined
  assert.equal(typeof sharable, 'function', 'channelShareable')
  assert.equal(sharable!(values.linkedChannelMetadata(open)), true)
  assert.equal(sharable!(values.linkedChannelMetadata(channel(closings[0]![1]))), false)
  assert.equal(sharable!(values.linkedChannelMetadata(channel({ isPublic: { booleanValue: false }, type: { stringValue: 'private' } }))), false)
  assert.equal(sharable!(null), false)
})

test('a closed channel\'s summary offers no sharing', () => {
  assert.notEqual(decodeChannelSummary(open, 'me', true).publicSharing, null)
  for (const [label, fields] of closings) assert.equal(decodeChannelSummary(channel(fields), 'me', true).publicSharing, null, label)
})

test('pressed: main refuses a closed channel\'s link, from the channel screen and from the link preview', () => {
  for (const [label, fields] of closings) {
    const doc = channel(fields), request = { requestId: 'r', channelId: 'c1', channelVersion: documentVersion(doc) }
    const listed = { postSource: () => ({ doc }), posts: { shareSource: () => {} } }
    assert.throws(() => ChannelsSession.prototype.shareLink.call(listed as never, request), /현재 공개 채널을 확인할 수 없습니다/, `${label}: channel screen`)
    const shown = { membershipSource: () => ({ doc }), owner: { request: { requestId: 'r' } } }
    assert.throws(() => ChannelPublicPreview.prototype.shareLink.call(shown as never, request), /현재 공개 채널을 확인할 수 없습니다/, `${label}: link preview`)
  }
  const request = { requestId: 'r', channelId: 'c1', channelVersion: documentVersion(open) }
  assert.match(ChannelsSession.prototype.shareLink.call({ postSource: () => ({ doc: open }), posts: { shareSource: () => {} } } as never, request), /\/channel\/c1$/)
  assert.match(ChannelPublicPreview.prototype.shareLink.call({ membershipSource: () => ({ doc: open }), owner: { request: { requestId: 'r' } } } as never, request), /\/channel\/c1$/)
})

test('the link preview\'s share buttons ask the same rule', () => {
  const box = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8')
  assert.match(box, /const shareable = publicChannel && channelShareable\(preview\.metadata\)/)
  assert.match(box, /\{shareable && <div className="channel-preview-actions">/)
})
