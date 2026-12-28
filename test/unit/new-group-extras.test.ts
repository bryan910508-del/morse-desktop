import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { groupCreateRequest, newGroupAutoDeleteChoices } from '../../src/shared/group-create'
import { groupCreatePayload } from '../../src/main/network/group-create-api'
import * as photos from '../../src/renderer/src/app/photos'
import { ui } from '../../src/renderer/src/app/ui'
import { desktop } from '../../src/renderer/src/app/store'
import type { DesktopSnapshot } from '../../src/shared/model'

// gaps-4 #13 (review 11-28 14:5x): the new-group step has a name only, where tdesktop's GroupInfoBox has a photo and an
// auto-delete period: the period goes with the create request (MTPmessages_CreateChat f_ttl_period, add_contact_box.cpp
// :740-744), the account's default unless chosen (ttlPeriod :716-720; the menu :630-652), and the photo is uploaded after
// the group is made (ChatCreateDone :100-104 peerPhoto().upload). createMorseGroup takes autoDeleteSeconds (with
// autoDeleteMyOnly) in the same create (morse-release-authority.js:638-640) from one of 3600 · 86400 · 604800 · 2592000 ·
// 31536000; the choices here are off · 1 day · 7 days · 1 month (tdesktop's auto-delete settings, auto_delete_settings.cpp
// :220-231 — its 31 days is the server's 30). The photo goes by the group photo queue once the group is listed.

const base = { chatId: '0f4c1f7e-3c2b-4e6a-9c1d-2b7a4f8e9d10', name: '친구들', participantUids: ['b', 'a'] }

test('the request takes a chosen period of the four; one without it is the request it always was', () => {
  assert.deepEqual([...newGroupAutoDeleteChoices], [0, 86400, 604800, 2592000, 31536000])
  const old = groupCreateRequest(base)
  assert.equal('autoDeleteSeconds' in old, false)
  assert.equal(groupCreateRequest({ ...base, autoDeleteSeconds: 604800 }).autoDeleteSeconds, 604800)
  assert.equal(groupCreateRequest({ ...base, autoDeleteSeconds: 0 }).autoDeleteSeconds, 0)
  assert.throws(() => groupCreateRequest({ ...base, autoDeleteSeconds: 31 * 86400 }))
  assert.throws(() => groupCreateRequest({ ...base, autoDeleteSeconds: '86400' }))
})

test('what goes to createMorseGroup: the chosen period, off as none, else the account default as before', () => {
  const plain = groupCreateRequest(base)
  assert.deepEqual(groupCreatePayload('me', plain, { seconds: 0 }), { chatId: plain.chatId, name: '친구들', participantUids: ['me', 'a', 'b'] })
  assert.deepEqual(groupCreatePayload('me', plain, { seconds: 86400 }), { chatId: plain.chatId, name: '친구들', participantUids: ['me', 'a', 'b'], autoDeleteSeconds: 86400, autoDeleteMyOnly: false })
  const chosen = groupCreateRequest({ ...base, autoDeleteSeconds: 2592000 })
  assert.equal(groupCreatePayload('me', chosen, { seconds: 86400 }).autoDeleteSeconds, 2592000)
  const off = groupCreateRequest({ ...base, autoDeleteSeconds: 0 })
  assert.equal('autoDeleteSeconds' in groupCreatePayload('me', off, { seconds: 86400 }), false)
})

test('the box: a photo and a period; the photo goes up after the group is listed, by the group photo queue', () => {
  const box = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  assert.match(box, /window\.morse\.pickNewGroupPhoto\(accountUid, chatId\)/)
  assert.match(box, /if \(photo && \(result === 'listed' \|\| result === 'done'\)\) void uploadNewGroupPhoto\(accountUid, chatId, photo, result === 'listed' \? 5000 : 60000\)/)
  assert.match(box, /newGroupAutoDeleteChoices\.map\(/)
  const photos = readFileSync('src/renderer/src/app/photos.ts', 'utf8')
  assert.match(photos, /export async function uploadNewGroupPhoto\(accountUid: string, chatId: string, photo: \{ id: string; bytes: Uint8Array \}, wait = 5000\): Promise<void> \{/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /handle\('pick-new-group-photo'/)
  assert.match(main, /handle\('queue-new-group-photo'/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /newGroupPhotoPreparation\(chatId: string\)/)
})

// #669 (review 12-24): the group's first line moves its version between the box reading it and main asking, and the photo was refused, with the
// words of the bridge («Error invoking remote method …») on screen.
let revision = 0
const show = (version: string, connection = 'ready'): void => desktop.replace({ revision: ++revision, activeAccountUid: 'me', connection, dialogStatus: 'ready', dialogs: [{ id: 'g', version, title: '친구들' }],
  groupPhotoUpload: { status: 'ready', busy: false, message: '', groups: {} } } as unknown as DesktopSnapshot)
test('#669 a new group that changed meanwhile is asked again as it is then, and a refusal is said in the app\'s words', async () => {
  const asked: string[] = [], before = (globalThis as { window?: unknown }).window
  Object.assign(globalThis, { window: Object.assign(before ?? {}, { morse: { releaseBackgroundPhoto: async () => {}, queueNewGroupPhoto: async (_uid: string, request: { version: string }) => {
    asked.push(request.version); show(`${asked.length + 1}:0`); throw new Error("Error invoking remote method 'queue-new-group-photo': Error: Changed") } } }) })
  show('1:0'); await photos.uploadNewGroupPhoto('me', 'g', { id: 'p', bytes: new Uint8Array(3) }, 50)
  assert.deepEqual(asked, ['1:0', '2:0', '3:0']); assert.deepEqual(ui().toasts.map(item => item.text).slice(-1), ['그룹 사진을 올리지 못했어요.'])
})
test('#669 the line gone meanwhile, it is asked when the line is back; refused for another reason, it is not asked over and over', async () => {
  const asked: string[] = []; let up = false; show('2:0')
  await photos.queueForNewGroup('g', async binding => { asked.push(binding.version); if (!up) { show('2:0', 'connecting'); setTimeout(() => { up = true; show('2:0') }, 5); throw new Error('line') } }, 200)
  assert.deepEqual(asked, ['2:0', '2:0']); asked.length = 0
  await assert.rejects(photos.queueForNewGroup('g', async binding => { asked.push(binding.version); throw new Error('not the owner') }, 30), /not the owner/); assert.equal(asked.length, 1)
})
