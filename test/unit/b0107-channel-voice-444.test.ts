import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import React, { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChannelInquiryPanel } from '../../src/renderer/src/channels/channel-inquiry-panel'
import { InfoPanel } from '../../src/renderer/src/info/info-panel'
import { showAllReactionPeople, showReactionPeople } from '../../src/renderer/src/history/reaction-people'
import { MessageView } from '../../src/renderer/src/history/message'
import { desktop } from '../../src/renderer/src/app/store'
import { ui, controller } from '../../src/renderer/src/app/ui'
import { decodeDialog, decodeMessage, type ReadDialog } from '../../src/main/network/firestore-values'
import { AccountSession } from '../../src/main/accounts/session'
import { noticeText } from '../../src/main/messaging/notifications'
import { forwardPreviewBase } from '../../src/shared/forward-draft'
import { forwardHeaderOf, forwardInfoFrom } from '../../src/shared/forward'
import { type ChatMessage, type DesktopSnapshot } from '../../src/shared/model'

// #444 · #445 (review 12-20 20:5x; contracts/445-channel-voice-forward.md §2): whoever speaks as a channel is the channel to everyone else — an
// operator in an inquiry room to the person who asked, a discussion room's owner to its members — also when this account saved that person as a contact.
// Markup drawn with no window reads every store as the window does.
const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get) })
const person = '개인 이름', photo = 'morse-photo://person.jpg', channelPhoto = 'morse-photo://channel.jpg', channel = '시험 채널'
const contact = { uid: 'op', displayName: person, personalPhotoURL: photo, avatar: null }
const none = (): void => {}
let revision = 0
const store = (extra: Record<string, unknown>): void => desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [contact] }, preferences: {}, inquirySends: [], ...extra } as unknown as DesktopSnapshot)
const reactions = [{ emoji: '❤️', count: 1, selected: false, users: [{ uid: 'op', name: '멤버' }] }]
const thread = (role: 'subscriber' | 'owner') => ({ requestId: 'r', inquiryId: 'ch_me', channelId: 'ch', role, title: channel, channelName: channel, status: 'ready', message: '', peerUid: '', pinnedIds: [], autoDeleteSeconds: 0,
  autoDeleteMyOnly: false, scheduled: [], outboxRead: null, unread: 0, readTill: null, hasMore: false, newerAvailable: false, items: [{ id: 'm1', own: true, senderType: 'subscriber', kind: 'text', text: '질문', label: '', createdAt: 1790121600000, edited: false, version: '1:1', reactions }] })
function room(role: 'subscriber' | 'owner'): string {
  store({ channelInquiries: { list: null, thread: thread(role) }, inquiryRows: [{ channelId: 'ch', photo: { status: 'ready', url: channelPhoto } }] })
  const real = crypto.randomUUID; Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'r' })
  try { return renderToStaticMarkup(createElement(ChannelInquiryPanel, { accountUid: 'me', channelId: 'ch', thread: 'ch_me', fromList: false })) } finally { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: real }) }
}
const chips = (html: string): string => html.slice(html.indexOf('class="bubble-reactions"'), html.indexOf('</div>', html.indexOf('class="bubble-reactions"')))
// Every element of a tree that has not been drawn: the buttons of a box and what they do.
function walk(node: ReactNode, found: ReactElement<Record<string, unknown>>[] = []): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) for (const child of node) walk(child, found)
  else if (isValidElement<Record<string, unknown>>(node)) { found.push(node); walk(node.props.children as ReactNode, found) }
  return found
}

test('an inquiry room: a reaction of the operator is the channel\'s to the person who asked — name and picture', () => {
  const asked = chips(room('subscriber'))
  assert.match(asked, /❤️ 1 · 시험 채널/); assert.match(asked, /channel\.jpg/); assert.doesNotMatch(asked, /person\.jpg|멤버/)
  assert.match(chips(room('owner')), /person\.jpg/, 'the operator\'s own screen is as it was')
})

test('an inquiry room: the list of who reacted names the channel, and a press opens the channel', async () => {
  const { channelReactors } = await import('../../src/shared/channel-inquiries') as unknown as { channelReactors?(list: typeof reactions, me: string, channel: { id: string; name: string; photo: string | null }): typeof reactions }
  const users = channelReactors?.([{ ...reactions[0]!, users: [{ uid: 'me', name: '나' }, { uid: 'op', name: '멤버' }] }], 'me', { id: 'ch', name: channel, photo: channelPhoto })[0]!.users ?? reactions[0]!.users
  store({}); showReactionPeople('❤️', 2, users, 'me')
  const box = ui().layers.at(-1)!.render(none) as ReactElement, html = renderToStaticMarkup(box)
  assert.match(html, /시험 채널/); assert.match(html, /channel\.jpg/); assert.match(html, />나</); assert.doesNotMatch(html, /person\.jpg/)
  const rows = walk(box).filter(element => element.type === 'button' && element.props.className === 'reaction-people-row')
  assert.equal(rows.length, 1); (rows[0]!.props.onClick as () => void)()
  assert.equal(ui().channelId, 'ch'); assert.equal(ui().right, 'info'); assert.equal(ui().person, null)
})

const stamp = { seconds: '1791700000', nanos: 0 }
const chat = (owner: string | null = 'op', flagged = true) => ({ name: 'projects/talky-a38c3/databases/(default)/documents/chats/channel_discuss_ch', updateTime: stamp, createTime: stamp, fields: {
  type: { stringValue: 'group' }, name: { stringValue: channel }, channelId: { stringValue: 'ch' }, ...(flagged ? { isChannelDiscussion: { booleanValue: true } } : {}), createdBy: { stringValue: 'op' },
  participantUids: { arrayValue: { values: [...(owner ? [owner] : []), 'me', 'm2'].map(stringValue => ({ stringValue })) } }, lastMessage: { stringValue: '안녕' }, lastMessageType: { stringValue: 'text' }, lastSenderId: { stringValue: 'op' }, lastMessageId: { stringValue: 'm1' }, lastMessageAt: { timestampValue: stamp },
  participantInfo: { mapValue: { fields: { op: { mapValue: { fields: { displayName: { stringValue: person } } } }, m2: { mapValue: { fields: { displayName: { stringValue: '멤버' } } } } } } } } }) as never
const saved = { personName: (uid: string) => uid === 'op' ? person : uid === 'm2' ? '저장한 멤버' : '', personOfficial: () => null }
const session = AccountSession.prototype as unknown as Record<string, (this: unknown, ...values: unknown[]) => never>
const dialogOf = (me: string, owner: string | null = 'op', flagged = true): ReadDialog & { summary: { topSender?: string } } => { const value = decodeDialog(chat(owner, flagged), me); session.applyNames!.call(Object.assign(Object.create(session), { profile: { uid: me }, contacts: saved, leftIn: new Map(), leftNames: { known: () => '', name: () => '' } }), value); return value as never }
const words = (dialog: ReadDialog, senderId: string): ChatMessage => decodeMessage({ name: 'projects/talky-a38c3/databases/(default)/documents/chats/channel_discuss_ch/messages/m1', updateTime: stamp, createTime: stamp,
  fields: { senderId: { stringValue: senderId }, type: { stringValue: 'text' }, text: { stringValue: '안녕' }, createdAt: { timestampValue: stamp }, reactions: { mapValue: { fields: { '❤️': { arrayValue: { values: [{ stringValue: 'op' }] } } } } } } } as never, dialog)!

test('a discussion room: its owner is the channel in the row, on a message and on a reaction, saved as a contact or not', () => {
  for (const [owner, flagged] of [['op', true], [null, true], ['op', false]] as const) {
    const dialog = dialogOf('me', owner, flagged), message = words(dialog, 'op'), at = `owner in the room ${owner !== null}, marked ${flagged}`
    assert.equal(message.senderName, channel, at); assert.equal(message.reactions[0]!.users![0]!.name, channel, at); assert.equal(dialog.summary.topSender, channel, at)
    assert.equal(words(dialog, 'm2').senderName, '저장한 멤버', 'another member is as before')
  }
})

test('a discussion room: the system notice of the owner\'s message names the channel, never the saved contact', () => {
  for (const [owner, flagged] of [['op', true], [null, true], ['op', false]] as const) {
    const text = noticeText(words(dialogOf('me', owner, flagged), 'op'), { name: '', fields: {} } as never, channel, true)
    assert.deepEqual(text, { title: channel, body: `${channel}: 안녕` }, `owner in the room ${owner !== null}, marked ${flagged}`)
  }
})

test('a discussion room: the list of who reacted shows nobody\'s own picture', () => {
  store({}); showReactionPeople('❤️', 1, [{ uid: 'op', name: channel }], 'me', false)
  assert.doesNotMatch(renderToStaticMarkup(ui().layers.at(-1)!.render(none) as ReactElement), /person\.jpg/)
})

// 출시 검토 12-23 (iOS r42 found the same): March's «N명 반응» list (gaps-19 ★2) was written without #444's rules and drew the person's own picture.
test('the message menu\'s list of everyone who reacted: a discussion room\'s owner has no picture of their own, and one who speaks as a channel is the channel', () => {
  store({}); showAllReactionPeople([{ emoji: '❤️', count: 1, users: [{ uid: 'op', name: channel }] }], 'me', false)
  const discussion = renderToStaticMarkup(ui().layers.at(-1)!.render(none) as ReactElement)
  assert.match(discussion, /시험 채널/); assert.doesNotMatch(discussion, /person\.jpg/)
  store({}); showAllReactionPeople([{ emoji: '❤️', count: 1, users: [{ uid: 'op', name: channel, channel: { id: 'ch', photo: channelPhoto } }] }], 'me')
  const box = ui().layers.at(-1)!.render(none) as ReactElement, voice = renderToStaticMarkup(box)
  assert.match(voice, /channel\.jpg/); assert.doesNotMatch(voice, /person\.jpg/)
  const rows = walk(box).filter(element => element.type === 'button' && element.props.className === 'reaction-people-row')
  assert.equal(rows.length, 1); (rows[0]!.props.onClick as () => void)()
  assert.equal(ui().channelId, 'ch'); assert.equal(ui().right, 'info')
  store({}); showAllReactionPeople([{ emoji: '❤️', count: 1, users: [{ uid: 'op', name: person }] }], 'me')
  assert.match(renderToStaticMarkup(ui().layers.at(-1)!.render(none) as ReactElement), /person\.jpg/, 'any other group shows the contact as before')
})

test('a forward of the owner\'s message names the channel in the bar and in the preview, its own author too, as the server\'s header will', async () => {
  for (const me of ['me', 'op']) {
    const dialog = dialogOf(me), message = words(dialog, 'op'), self = { profile: { uid: me }, account: { displayName: me === 'op' ? person : '나의 이름' } }
    assert.equal((session.forwardDraftItem!.call(self, message, dialog) as { sender: string }).sender, channel, me)
    const shown = await (session.forwardDraftPreview!.call({ ...self, index: new Map([['channel_discuss_ch', dialog]]), credentials: { signal: new AbortController().signal }, forwardDrafts: { get: () => ({ revision: 1, sourceChatId: 'channel_discuss_ch' }) },
      forwardPreview: { begin: () => 1, open: none }, readForwardDraft: async () => [{ message, resources: [] }], forwardDraftItem: session.forwardDraftItem }, 'c9') as unknown as Promise<ChatMessage[]>)
    assert.deepEqual(shown[0]!.forward, { fromName: channel, fromChannelId: 'ch', date: null, hidden: false }, me)
    store({ activeAccountUid: me })
    const html = renderToStaticMarkup(createElement(MessageView, { accountUid: me, chatId: 'x', message: shown[0]!, own: true, layout: { date: false, unread: false, top: false, bottom: false, name: false, photo: false, gutter: false, roomOnly: false }, read: 'sent', selecting: false, selected: false,
      highlighted: false, autoTranslate: false, onMenu: none, onReply: none, onJumpReply: none, onOpenMedia: none, onToggle: none, onReaction: none }))
    assert.match(html, /bubble-forward-kind">전달됨<.*시험 채널</); assert.doesNotMatch(html, /개인 이름/)
  }
  const member = words(dialogOf('me'), 'm2'); assert.equal(forwardPreviewBase(member, 'me', '저장한 멤버', 0).forward?.fromUid, 'm2', 'another member is named by their own name')
})

test('the server\'s new header, a channel with no post, names the channel and a press opens the channel itself', () => {
  const forward = forwardInfoFrom({ v: 1, fromChannelId: 'ch', fromName: channel, date: 5 })!
  assert.deepEqual(forwardHeaderOf(forward, { self: 'me', contactName: person }), { name: channel, action: { kind: 'channel', channelId: 'ch', postId: null } })
  controller.openChannel('ch', null); assert.equal(ui().channelId, 'ch'); assert.equal(ui().channelPostId, null)
})

test('a discussion room\'s owner is not written to as a person from the room', async () => {
  const dialog = dialogOf('me'); let opened = false
  await assert.rejects(session.startMemberChat!.call({ profile: { uid: 'me' }, connection: 'ready', status: 'ready', index: new Map([['channel_discuss_ch', dialog]]), contacts: saved, openUnlisted: () => { opened = true; return 'x' },
    delivery: { findDirect: async () => 'direct', openDirect: async () => 'direct' } }, 'channel_discuss_ch', 'op') as unknown as Promise<string>)
  assert.equal(opened, false)
})

test('a discussion room\'s member list: the owner\'s row, drawn as the channel, neither shows nor asks for the person\'s last seen and official mark', () => {
  const member = (uid: string, displayName: string) => ({ uid, displayName, self: uid === 'me', owner: uid === 'op', withdrawn: false })
  const online = { s: 'online' }, dialog = { ...dialogOf('me').summary, id: 'channel_discuss_ch' }
  store({ dialogs: [dialog], pendingDirects: [], presence: { op: online, m2: online }, contacts: { items: [contact], marks: { op: 'official', m2: 'official' } },
    participants: { requestId: 'r', chatId: 'channel_discuss_ch', status: 'ready', message: '', version: '1:1', discussion: true, groupName: channel, groupAnnouncement: null, canEditGroupAnnouncement: false, groupPhoto: null, members: [member('op', channel), member('me', '나의 이름'), member('m2', '멤버')] } })
  const real = crypto.randomUUID; Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: () => 'r' })
  let html = ''; try { html = renderToStaticMarkup(createElement(InfoPanel, { accountUid: 'me', chatId: 'channel_discuss_ch' })) } finally { Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: real }) }
  const rows = html.split('class="member-row"').slice(1).map((part, index, all) => index === all.length - 1 ? part.slice(0, part.indexOf('</button>')) : part)
  const row = (name: string): string => rows.find(part => part.includes(`>${name}<`) || part.includes(name)) ?? ''
  assert.equal(rows.length, 3); assert.match(row('멤버'), /온라인/, 'another member is as before'); assert.doesNotMatch(row(channel), /온라인/)
  // The rows asked for are the ones that carry a uid (useRowsOnScreen).
  const asked = [...html.matchAll(/data-uid="([^"]+)"/g)].map(match => match[1]); assert.ok(asked.includes('m2')); assert.ok(!asked.includes('op'), 'the owner is not asked for')
  assert.match(row('멤버'), /official/); assert.doesNotMatch(row(channel), /official/)
})
