import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fromJSON } from '@grpc/proto-loader'
import { muteForChoices, muteUntilFor, validMuteFor } from '../../src/shared/mute-for'
import { dialogPreferences } from '../../src/main/accounts/dialog-preference-watch'
import { muteForever, writeDialogPreference, type DialogPreferenceWrite } from '../../src/main/network/dialog-preference-write'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// gaps-3 #10 (review 11-28 13:0x 1): a chat is muted for ever or not at all here, where tdesktop's mute menu has the
// periods, «Disable / Enable sound» and the mute for ever or unmute (menu/menu_mute.cpp:305-374 FillMuteMenu; ToggleMuteForever
// :296-303). The phones write a period as muteUntil = now + its length (iOS MorseNotifySettings.MuteFor :329-355 — an
// hour, 8 hours, a day, a week, for ever; Android NotifySettings.MuteFor :128) and the chat's own silence as sound "none",
// removed to enable it again (iOS soundToggle :320-327, Sound.silent = "none" :37-40; Android Sound :28-31). Written
// through #82's masked write; the server reads muteUntil and sound already (mute-until-read.md).

test('the periods: an hour, 8 hours, a day, a week; for ever when none is given', () => {
  assert.deepEqual(muteForChoices.map(choice => choice.seconds), [3600, 28800, 86400, 604800])
  assert.deepEqual(muteForChoices.map(choice => choice.label), ['1시간', '8시간', '1일', '7일'])
  assert.equal(muteUntilFor(3600, 1_800_000_000), 1_800_003_600)
  assert.equal(muteUntilFor(undefined, 1_800_000_000), muteForever)
  assert.equal(validMuteFor(3600), true)
  assert.equal(validMuteFor(5), false)
  assert.equal(validMuteFor('3600'), false)
})

const definition = fromJSON(JSON.parse(readFileSync(join(process.cwd(), 'resources/firestore-v1.json'), 'utf8')), { longs: String, enums: String, bytes: Buffer, defaults: false, oneofs: true })
const service = definition['google.firestore.v1.Firestore'] as unknown as Record<string, { requestSerialize(value: unknown): Buffer; requestDeserialize(value: Buffer): any }>
const commit = service[Object.keys(service).find(key => key.toLowerCase() === 'commit')!]!
async function written(input: DialogPreferenceWrite) {
  const seen: any[] = []
  const client = { commit: (value: unknown, _a: unknown, _o: unknown, callback: (error: null, response: unknown) => void) => { seen.push(commit.requestDeserialize(commit.requestSerialize(value)).writes[0]); callback(null, {}); return { cancel() {} } } }
  await writeDialogPreference(client as never, {} as never, 'me1', input, new AbortController().signal, () => {})
  return seen[0]
}

test('a period goes as its muteUntil; the chat’s sound off is "none", on again removes it; nothing else moves', async () => {
  const hour = await written({ chatId: 'chat1', muted: true, archived: false, operationId: 'op-1', changed: ['muted'], muteUntil: 1_800_003_600 })
  assert.equal(String(hour.update.fields.muteUntil.integerValue), '1800003600')
  assert.equal(hour.update.fields.isMuted.booleanValue, true)
  const quiet = await written({ chatId: 'chat1', muted: false, archived: false, operationId: 'op-2', changed: ['sound'], silent: true })
  assert.deepEqual([...quiet.updateMask.fieldPaths].sort(), ['chatId', 'kind', 'operationId', 'sound'])
  assert.equal(quiet.update.fields.sound.stringValue, 'none')
  const loud = await written({ chatId: 'chat1', muted: false, archived: false, operationId: 'op-3', changed: ['sound'], silent: false })
  assert.ok(loud.updateMask.fieldPaths.includes('sound'))
  assert.equal(loud.update.fields.sound, undefined)
})

test('the chat’s silence is read back from the document', () => {
  const doc = (chatId: string, fields: Record<string, unknown>) => ({ name: `${documents}/users/me1/settings/dialog_${chatId}`, updateTime: { seconds: '1', nanos: 0 },
    fields: { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: chatId }, ...fields } }) as unknown as FirestoreDocument
  const rows = dialogPreferences('me1', [doc('a', { sound: { stringValue: 'none' } }), doc('b', { sound: { stringValue: 'default' } }), doc('c', {})], 1_800_000_000)
  assert.equal(rows.get('a')!.silent, true)
  assert.equal(rows.get('b')!.silent, false)
  assert.equal(rows.get('c')!.silent, false)
})

test('one rule for the row, the header and the info switch; a silent chat notifies without sound', () => {
  const menu = readFileSync('src/renderer/src/dialogs/chat-flag-menu.tsx', 'utf8')
  assert.match(menu, /muteForChoices\.map\(choice => \(\{ label: tr\('\{0\} 동안', \[choice\.label\]\)/)
  assert.match(menu, /\{ label: tr\('영구'\)/)
  assert.match(menu, /dialog\.soundOff \? tr\('알림 소리 켜기'\) : tr\('알림 소리 끄기'\)/)
  // #810: the info panel's switch is the profile's «알림» button now.
  const info = readFileSync('src/renderer/src/info/profile-actions.tsx', 'utf8')
  assert.match(info, /void setChatFlag\(accountUid, dialog\.id, \{ muted: !muted \}\)/)
  const ipc = readFileSync('src/main/index.ts', 'utf8')
  assert.match(ipc, /if \(patch\.muteFor !== undefined && \(patch\.muted !== true \|\| !validMuteFor\(patch\.muteFor\)\)\) throw new Error/)
  const notices = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.match(notices, /silent: message\.silent === true \|\| !this\.host\.preferences\(\)\.notificationSound \|\| this\.context\(\)\.dialogs\.get\(hint\.chatId\)\?\.summary\.soundOff === true/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['1시간', '8시간', '1일', '7일', '{0} 동안', '영구', '알림 소리 켜기', '알림 소리 끄기']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
