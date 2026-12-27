import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { AccountNotifications, type NotificationContent } from '../../src/main/messaging/notifications'
import { directPictureRaw } from '../../src/main/accounts/direct-avatar'
import { defaultPreferences } from '../../src/shared/model'
import type { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { documents, type FirestoreDocument, type ReadDialog } from '../../src/main/network/firestore-values'

// P2 gaps 11-27 #6 (deep queue 11-28 Desktop 3): a chat's notification carries the chat's picture, as tdesktop's does —
// the history peer's userpic (window/notifications_manager.cpp:1614 item->history()->peer->createUserpicView(): the person
// of a 1:1, the group's own picture), attached unless the name and photo are hidden (mac_un.mm:406-428,
// hideNameAndPhoto — the app locked, or the notification set to say nothing, :1095). Here the picture is the one this
// account already holds (memory or this device's userpic cache); a notification never starts a download for it.
const name = `${documents}/chats/c1/messages/m1`
const doc = (): FirestoreDocument => ({ name, updateTime: { seconds: '2', nanos: 0 },
  fields: { createdAt: { timestampValue: { seconds: '1750000200', nanos: 0 } }, senderId: { stringValue: 'peer' }, type: { stringValue: 'text' }, text: { stringValue: '안녕' },
    status: { stringValue: 'sent' } } } as unknown as FirestoreDocument)
const dialog = () => ({ summary: { id: 'c1', version: '1:0', kind: 'direct', title: '친구', participantUids: ['me', 'peer'],
  preview: '', unreadCount: 1, markedUnread: false, readPositions: { me: { at: 1750000100_000, id: 'zz' } }, readSync: { status: 'ready' },
  pinned: false, pinVersion: '', muted: false, archived: false, top: null }, cutoff: null, participantNames: { me: '나', peer: '친구' }, accountUid: 'me' }) as unknown as ReadDialog
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])

async function shown(options: { preview: boolean; hidden?: boolean; picture?: { bytes: Buffer; mime: string } | null }) {
  const contents: NotificationContent[] = [], asked: string[] = []
  const reader = { query: async () => [doc()], watch: () => () => {} } as unknown as FirestoreReader
  const notifications = new AccountNotifications('me', new AbortController().signal, () => ({ ready: true, reader, dialogs: new Map([['c1', dialog()]]) }), {
    preferences: () => ({ ...defaultPreferences, showNotificationPreview: options.preview }), locked: () => false, hidden: () => options.hidden === true,
    foreground: () => false, appActive: () => false, show: content => { contents.push(content); return () => {} }, open: () => {}, report: () => {},
    picture: async (chatId: string) => { asked.push(chatId); return options.picture ?? null }
  } as never, async () => true)
  try {
    notifications.receive({ chatId: 'c1', id: 'm1' } as never)
    await sleep(600)
    return { contents, asked }
  } finally { await notifications.close() }
}

test('the chat\'s picture goes with its notification when the words show', async () => {
  const result = await shown({ preview: true, picture: { bytes: jpeg, mime: 'image/jpeg' } })
  assert.equal(result.contents.length, 1)
  assert.deepEqual(result.asked, ['c1'])
  assert.deepEqual(result.contents[0]!.picture, { bytes: jpeg, mime: 'image/jpeg' })
})

test('none when nothing is held for it: the app\'s own icon, as before', async () => {
  const result = await shown({ preview: true, picture: null })
  assert.equal(result.contents.length, 1)
  assert.equal(result.contents[0]!.picture, undefined)
})

test('none, and not even looked for, where the notification hides who wrote (no preview, the app locked)', async () => {
  for (const options of [{ preview: false }, { preview: true, hidden: true }]) {
    const result = await shown({ ...options, picture: { bytes: jpeg, mime: 'image/jpeg' } })
    assert.equal(result.contents.length, 1)
    assert.equal(result.contents[0]!.picture, undefined)
    assert.deepEqual(result.asked, [])
  }
})

test('a person\'s picture follows the row\'s rule: the profile\'s once answered, nothing once hidden, the remembered one before', () => {
  const binding = { uid: 'peer', reader: {} as FirestoreReader, personalURL: null, contact: true }
  const peers = (answer: { photo?: string; photoEveryone?: string } | null | undefined) => ({
    hasAnswer: () => answer !== undefined, profile: () => answer ?? null,
    photoFor: (_uid: string, contact: boolean) => (contact ? answer?.photo : answer?.photoEveryone) ?? ''
  })
  const cache = { known: (owner: string) => owner === 'user:peer' ? 'https://remembered' : '' }
  assert.equal(directPictureRaw(binding, peers({ photo: 'https://contact', photoEveryone: 'https://everyone' }) as never, cache as never), 'https://contact')
  assert.equal(directPictureRaw({ ...binding, contact: false }, peers({ photo: 'https://contact', photoEveryone: 'https://everyone' }) as never, cache as never), 'https://everyone')
  assert.equal(directPictureRaw(binding, peers(null) as never, cache as never), '', 'answered: this account may no longer see the person')
  assert.equal(directPictureRaw(binding, peers(undefined) as never, cache as never), 'https://remembered', 'not answered yet')
  assert.equal(directPictureRaw({ ...binding, personalURL: 'morse://app/__contact-personal/x' }, peers({ photo: 'https://contact' }) as never, cache as never), '',
    'a picture chosen on this device for the contact is not sent to the system')
})

test('the wiring: the session finds the picture held for the chat; the platform shows it as the notification\'s image', () => {
  const avatars = readFileSync('src/main/accounts/dialog-avatars.ts', 'utf8')
  assert.match(avatars, /noticeRaw\(chatId: string\): string \{/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /picture: \(chatId: string\) => this\.noticePicture\(chatId\)/)
  // Bundle 0315 security pass P2 (b0315-photo-rule-closed): the key is the picture the server's rule allows (signed), or raw while the rule is not in force.
  assert.match(session, /rememberedImage\(key, avatarDisplayLimits\) \?\? await this\.userpics\.read\(key, avatarDisplayLimits\.maxBytes\)/)
  const platform = readFileSync('src/main/platform/notifications.ts', 'utf8')
  assert.match(platform, /const icon = content\.picture \? nativeImage\.createFromBuffer\(content\.picture\.bytes\) : null/)
  assert.match(platform, /\.\.\.\(icon && !icon\.isEmpty\(\) \? \{ icon \} : \{\}\)/)
})
