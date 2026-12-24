import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeInquiryMessage } from '../../src/main/accounts/channel-inquiries'
import { ChannelAdminsReader } from '../../src/main/accounts/channel-admins'
import { ChannelJoinRequestsReader } from '../../src/main/accounts/channel-join-requests'
import * as photos from '../../src/main/accounts/channel-people-photos'
import { ChannelSubscribersReader } from '../../src/main/accounts/channel-subscribers'
import { decodeDialog, decodeMessage, documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import { stickerPackCreateWrite } from '../../src/main/network/sticker-pack-write'
import type { GroupPhotoImage } from '../../src/shared/group-photo'

// #572 · #573 · #567 (the review's privacy sweep 12-23, desktop2 · desktop3 · desktop4 · desktop5): who speaks as a channel is not named as the
// person behind it — not in the auto-delete line of the discussion, not over what they forward of their own, not on a pack they made — and a
// channel's owner sees a picture of a subscriber only where that person's own rule shows it.
const person = '개인 이름', channel = '시험 채널', stamp = { seconds: '1791700000', nanos: 0 }
const text = (stringValue: string) => ({ stringValue }), map = (fields: Record<string, unknown>) => ({ mapValue: { fields } })
const room = (extra: Record<string, unknown> = {}) => decodeDialog({ name: `${documents}/chats/channel_discuss_ch`, updateTime: stamp, createTime: stamp, fields: {
  type: text('group'), name: text(channel), channelId: text('ch'), isChannelDiscussion: { booleanValue: true }, createdBy: text('op'), participantUids: { arrayValue: { values: [text('op'), text('me'), text('m2')] } },
  lastMessage: text(''), lastMessageAt: { timestampValue: stamp }, participantInfo: map({ op: map({ displayName: text(person) }), m2: map({ displayName: text('멤버') }) }), ...extra } } as never, 'me')
const message = (senderId: string, fields: Record<string, unknown>) => decodeMessage({ name: `${documents}/chats/channel_discuss_ch/messages/m1`, updateTime: stamp, createTime: stamp,
  fields: { senderId: text(senderId), type: text('text'), text: text('안녕'), createdAt: { timestampValue: stamp }, ...fields } } as never, room())!

test('#572 the discussion\'s auto-delete line names the channel, whatever name was written', () => {
  const values = (name: string, seconds: string) => ({ isSystem: { booleanValue: true }, systemKind: text('autoDeletePolicy'), text: text(`__TALKY_AUTODEL__:${name}님이 바꿨어요.`), autoDeleteActorName: text(name), autoDeleteSeconds: { integerValue: seconds } })
  assert.match(message('op', values(person, '86400')).text, /^시험 채널님이 모든 메시지를 .+ 후 자동 삭제로 설정했어요\.$/)
  assert.equal(message('op', values(person, '0')).text, '시험 채널님이 이 대화의 자동 삭제를 껐어요.')
  assert.equal(message('op', values(person, '12345')).text, '자동 삭제 설정이 바뀌었어요.', 'a period this app does not offer: not the stored sentence')
  assert.equal(message('op', { isSystem: { booleanValue: true }, text: text(`__TALKY_AUTODEL__:${person}님이 바꿨어요.`) }).text, '자동 삭제 설정이 바뀌었어요.', 'one from before the values')
  assert.match(message('m2', values('멤버', '86400')).text, /^멤버님이/, 'another member is as before')
  assert.equal(message('op', { isSystem: { booleanValue: true }, text: text('다른 줄') }).text, '다른 줄', 'another system line is as before')
})

test('#572 the row says the same as the line', () => {
  const row = (actorUid: string, actorName: string) => room({ lastMessageType: text('autoDeletePolicy'), lastSystemEvent: map({ kind: text('autoDeletePolicy'), actorUid: text(actorUid), actorName: text(actorName), seconds: { integerValue: '86400' } }) }).summary.preview
  assert.match(row('op', person), /^시험 채널님이/); assert.match(row('', person), /^시험 채널님이/, 'an event from before its actor was written'); assert.match(row('m2', '멤버'), /^멤버님이/)
})

test('#572 what the operator forwards of their own has no header, in the discussion and in an inquiry; anyone else\'s keeps it', () => {
  const header = (fromUid: string) => ({ forwardInfo: map({ v: { integerValue: '1' }, fromUid: text(fromUid), fromName: text(person) }) })
  assert.equal(message('op', header('op')).forward, undefined); assert.equal(message('op', header('m2')).forward?.fromUid, 'm2'); assert.equal(message('m2', header('m2')).forward?.fromUid, 'm2')
  const inquiry = (senderId: string, senderType: string, fromUid: string) => decodeInquiryMessage({ name: `${documents}/channelInquiries/ch_me/messages/m1`, updateTime: stamp, createTime: stamp,
    fields: { senderId: text(senderId), senderType: text(senderType), type: text('text'), text: text('안녕'), createdAt: { timestampValue: stamp }, ...header(fromUid) } } as never, { id: 'ch_me', cutoff: null }, 'me')
  assert.equal(inquiry('op', 'owner', 'op')?.forward, undefined); assert.equal(inquiry('op', 'owner', 'm2')?.forward?.fromUid, 'm2'); assert.equal(inquiry('me', 'subscriber', 'me')?.forward?.fromUid, 'me')
})

test('#573 a pack made here does not carry its maker\'s name', () => {
  assert.doesNotMatch(JSON.stringify((stickerPackCreateWrite as (...values: string[]) => unknown)('SET1', 'me', '내 팩', person)), /ownerName|개인 이름/)
  for (const path of ['src/main/network/sticker-pack-read.ts', 'src/main/accounts/sticker-packs.ts', 'src/shared/sticker-packs.ts']) assert.doesNotMatch(readFileSync(path, 'utf8'), /ownerName/, path)
})

test('#567 a subscriber, an admin and someone asking to join are drawn by their own rule: a contact by the contacts\' rule, anyone else by a letter', () => {
  const asked: string[] = [], image = (uid: string, raw: string | null): GroupPhotoImage | null => { if (raw) asked.push(`${uid} ${raw}`); return raw ? { status: 'ready', url: raw, message: '' } : null }
  const contacts: Record<string, string> = { friend: 'https://photo/friend-now', hiding: '' }
  const people = (photos as { listedPeoplePhotos?: typeof photos.listedPeoplePhotos }).listedPeoplePhotos?.('me', uid => contacts[uid], image) ?? image
  for (const [Reader, collection] of [[ChannelSubscribersReader, 'subscribers'], [ChannelJoinRequestsReader, 'joinRequests'], [ChannelAdminsReader, 'admins']] as const) {
    let answer: (rows: Map<string, FirestoreDocument>) => void = () => {}
    const reader = { watch: (_target: unknown, _signal: unknown, events: { snapshot: typeof answer }) => { answer = events.snapshot; return () => {} } }
    const doc = { name: `${documents}/channels/c1`, updateTime: '2026-12-23T00:00:00Z', fields: { ownerId: text('me'), isPublic: { booleanValue: false } } }
    const list = new Reader('me', { signal: new AbortController().signal } as never, () => ({ doc, reader }) as never, () => {})
    list.people = people; list.open({ requestId: 'r1', channelId: 'c1' }); asked.length = 0
    const row = (uid: string): [string, FirestoreDocument] => { const name = `${documents}/channels/c1/${collection}/${uid}`
      return [name, { name, updateTime: '2026-12-23T00:00:00Z', fields: { status: text('pending'), displayName: text(uid), photoURL: text(`https://photo/${uid}`), requestedAt: { timestampValue: '2026-12-23T00:00:00Z' }, subscribedAt: { timestampValue: '2026-12-23T00:00:00Z' }, addedAt: { timestampValue: '2026-12-23T00:00:00Z' } } } as unknown as FirestoreDocument] }
    answer(new Map([row('friend'), row('hiding'), row('stranger'), row('me')]))
    const shown = Object.fromEntries((list.snapshot?.rows ?? []).map(item => [item.uid, (item as { photo?: GroupPhotoImage | null }).photo?.url ?? null]))
    assert.deepEqual(shown, { friend: 'https://photo/friend-now', hiding: null, stranger: null, me: 'https://photo/me' }, collection)
    assert.ok(!asked.some(line => /stranger|hiding/.test(line)), `${collection}: a picture not drawn is not read either`)
  }
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /this\.channelInquiries\.people = this\.channels\.admins\.people = this\.channels\.subscribers\.people = this\.channels\.joinRequests\.people = listedPeoplePhotos\(this\.profile\.uid, uid => this\.contacts\.contactPhoto\(uid\), people\)/)
})
