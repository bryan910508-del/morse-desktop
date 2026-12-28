import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fromJSON } from '@grpc/proto-loader'
import { DialogPreferenceWatch, dialogPreferences } from '../../src/main/accounts/dialog-preference-watch'
import { muteForever, writeDialogPreference, type DialogPreferenceWrite } from '../../src/main/network/dialog-preference-write'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// Backlog #82 (P1, review 11-28 12:3x): Desktop wrote users/{uid}/settings/dialog_{chatId} as a whole (update with no
// updateMask replaces the document), so an archive, an unarchive or a mute here dropped what the phones keep there —
// muteUntil, sound, showPreviews — and a phone's «1 hour» mute became isMuted:true alone, a mute for ever on the server
// (morse-notify-settings.js reads muteUntil before isMuted) and on both phones. The phones' shape: muteUntil in seconds,
// 0 not muted, 0x7fffffff for ever, isMuted beside it as «muted now» (iOS MorseDialogMuteSync.swift:20-24 · :329-342,
// MorseNotifySettings.swift:21 · :155-166; Android AccountDialogPreferenceSync.kt:164 · :211-231). Android drops a document
// without chatId, isMuted, isArchived or operationId (decode :222-226), so those go in every write, the first one too.

const uid = 'me1'
const definition = fromJSON(JSON.parse(readFileSync(join(process.cwd(), 'resources/firestore-v1.json'), 'utf8')), { longs: String, enums: String, bytes: Buffer, defaults: false, oneofs: true })
const service = definition['google.firestore.v1.Firestore'] as unknown as Record<string, { requestSerialize(value: unknown): Buffer; requestDeserialize(value: Buffer): any }>
const commit = service[Object.keys(service).find(key => key.toLowerCase() === 'commit')!]!
// A fake server: each commit answered in turn (null = done, a number = that gRPC code), the writes it saw kept.
async function writes(input: DialogPreferenceWrite, answers: (number | null)[] = [null]) {
  const seen: any[] = []
  const client = { commit: (value: unknown, _auth: unknown, _options: unknown, callback: (error: { code: number } | null, response: unknown) => void) => {
    seen.push(commit.requestDeserialize(commit.requestSerialize(value)).writes[0]); const code = answers.shift() ?? null
    callback(code === null ? null : { code }, {}); return { cancel() {} } } }
  let failure: unknown = null
  try { await writeDialogPreference(client as never, {} as never, uid, input, new AbortController().signal, () => {}) } catch (error) { failure = error }
  return { seen, failure }
}
// What a masked update does to a document (Firestore: a path in the mask is set from the fields, or deleted).
function applied(before: Record<string, unknown>, write: any): Record<string, unknown> {
  const after = { ...before }
  for (const path of write.updateMask.fieldPaths) { if (write.update.fields[path] !== undefined) after[path] = write.update.fields[path]; else delete after[path] }
  return after
}
const phoneDocument = { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: 'chat1' }, isMuted: { booleanValue: true }, isArchived: { booleanValue: false },
  operationId: { stringValue: 'op-phone' }, muteUntil: { integerValue: '1800003600' }, sound: { stringValue: 'none' }, showPreviews: { booleanValue: false } }

test('an archive change over the phone’s document: isArchived alone, muteUntil, sound and showPreviews stay as the phone wrote them', async () => {
  const { seen } = await writes({ chatId: 'chat1', muted: true, archived: true, operationId: 'op-1', changed: ['archived'] })
  assert.equal(seen.length, 1)
  const write = seen[0]
  assert.deepEqual([...write.updateMask.fieldPaths].sort(), ['chatId', 'isArchived', 'kind', 'operationId'])
  assert.equal(write.currentDocument.exists, true)
  assert.equal(write.updateTransforms[0].fieldPath, 'updatedAt')
  const after = applied(phoneDocument, write)
  assert.deepEqual(after.muteUntil, phoneDocument.muteUntil)
  assert.deepEqual(after.sound, phoneDocument.sound)
  assert.deepEqual(after.showPreviews, phoneDocument.showPreviews)
  assert.deepEqual(after.isMuted, phoneDocument.isMuted)
  assert.equal((after.isArchived as { booleanValue: boolean }).booleanValue, true)
})

test('a mute is the phones’ «for ever»; unmuting deletes muteUntil, or the server would keep holding the pushes back', async () => {
  assert.equal(muteForever, 0x7fffffff)
  const mute = (await writes({ chatId: 'chat1', muted: true, archived: false, operationId: 'op-2', changed: ['muted'] })).seen[0]
  assert.deepEqual([...mute.updateMask.fieldPaths].sort(), ['chatId', 'isMuted', 'kind', 'muteUntil', 'operationId'])
  assert.equal(String(mute.update.fields.muteUntil.integerValue), '2147483647')
  assert.equal(mute.update.fields.isMuted.booleanValue, true)
  const unmute = (await writes({ chatId: 'chat1', muted: false, archived: false, operationId: 'op-3', changed: ['muted'] })).seen[0]
  const after = applied(phoneDocument, unmute)
  assert.equal(after.muteUntil, undefined)
  assert.equal((after.isMuted as { booleanValue: boolean }).booleanValue, false)
  assert.deepEqual(after.sound, phoneDocument.sound)
  assert.deepEqual(after.isArchived, phoneDocument.isArchived)
})

test('a chat with no document yet: the masked write is NOT_FOUND, and a whole one with the five fields Android needs is made', async () => {
  const { seen, failure } = await writes({ chatId: 'chat1', muted: false, archived: true, operationId: 'op-4', changed: ['archived'] }, [5, null])
  assert.equal(failure, null)
  assert.equal(seen.length, 2)
  const create = seen[1]
  assert.equal(create.currentDocument.exists, false)
  assert.equal(create.updateMask, undefined)
  assert.deepEqual(Object.keys(create.update.fields).sort(), ['chatId', 'isArchived', 'isMuted', 'kind', 'operationId'])
  assert.equal(create.update.fields.isArchived.booleanValue, true)
  assert.equal(create.updateTransforms[0].fieldPath, 'updatedAt')
  // Muted while made: the phones' «for ever» with it.
  const muted = (await writes({ chatId: 'chat1', muted: true, archived: false, operationId: 'op-5', changed: ['muted'] }, [5, null])).seen[1]
  assert.equal(String(muted.update.fields.muteUntil.integerValue), '2147483647')
})

test('made meanwhile by another device (ALREADY_EXISTS), the masked write goes once more; a refusal is definite', async () => {
  const raced = await writes({ chatId: 'chat1', muted: false, archived: true, operationId: 'op-6', changed: ['archived'] }, [5, 6, null])
  assert.equal(raced.failure, null)
  assert.equal(raced.seen.length, 3)
  assert.equal(raced.seen[2].currentDocument.exists, true)
  const refused = await writes({ chatId: 'chat1', muted: false, archived: true, operationId: 'op-7', changed: ['archived'] }, [7])
  assert.equal((refused.failure as { uncertain: boolean }).uncertain, false)
  const lost = await writes({ chatId: 'chat1', muted: false, archived: true, operationId: 'op-8', changed: ['archived'] }, [14])
  assert.equal((lost.failure as { uncertain: boolean }).uncertain, true)
})

const preference = (chatId: string, fields: Record<string, unknown>, seconds = 1): FirestoreDocument => ({
  name: `${documents}/users/${uid}/settings/dialog_${chatId}`, updateTime: { seconds: String(seconds), nanos: 0 },
  fields: { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: chatId }, ...fields }
} as unknown as FirestoreDocument)

test('read as the phones read it: muteUntil decides — in the future muted, past or 0 not; without it isMuted is for ever', () => {
  const now = 1_800_000_000
  const rows = dialogPreferences(uid, [
    preference('later', { isMuted: { booleanValue: true }, muteUntil: { integerValue: String(now + 3600) } }),
    preference('ended', { isMuted: { booleanValue: true }, muteUntil: { integerValue: String(now - 1) } }),
    preference('zero', { isMuted: { booleanValue: true }, muteUntil: { integerValue: '0' } }),
    preference('old', { isMuted: { booleanValue: true } }),
    preference('double', { isMuted: { booleanValue: false }, muteUntil: { doubleValue: now + 60 } })
  ], now)
  assert.equal(rows.get('later')!.muted, true)
  assert.equal(rows.get('ended')!.muted, false)
  assert.equal(rows.get('zero')!.muted, false)
  assert.equal(rows.get('old')!.muted, true)
  assert.equal(rows.get('double')!.muted, true)
  assert.equal(rows.get('later')!.muteUntil, now + 3600)
})

test('a timed mute ends by itself here too: the chat is unmuted when its muteUntil passes', () => {
  const now = { value: 1_800_000_000_000 }, timers: (() => void)[] = []
  const applied: [string, { muted: boolean; archived?: boolean }][] = []
  const watch = new DialogPreferenceWatch(uid, { signal: new AbortController().signal } as unknown as ReadCredentials, () => { throw new Error('x') },
    (chatId, patch) => { applied.push([chatId, patch]) }, () => now.value, (run, _ms) => { timers.push(run); return () => {} })
  ;(watch as unknown as { receive(rows: FirestoreDocument[]): void }).receive([preference('a', { isMuted: { booleanValue: true }, muteUntil: { integerValue: String(now.value / 1000 + 3600) } })])
  assert.deepEqual(applied, [['a', { muted: true, until: now.value / 1000 + 3600 }]])
  assert.equal(timers.length, 1)
  now.value += 3600_000 + 1000
  timers[0]!()
  assert.deepEqual(applied.at(-1), ['a', { muted: false }])
})

test('the session says what changed: a mute, an archive, or both', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /const changed = \[\.\.\.\(patch\.archived !== undefined \? \['archived' as const\] : \[\]\), \.\.\.\(patch\.muted !== undefined \? \['muted' as const\] : \[\]\)/)
  // #668: what changed goes through the queue that sends it again (dialog-preference-sends.ts).
  assert.match(session, /this\.dialogPreferenceSends\.send\(chatId, changed, extra\)/)
  assert.match(session, /\{ chatId, \.\.\.preferenceState\(flags\), \.\.\.write \}/)
  assert.match(session, /this\.syncDialogPreference\(chatId, \['archived'\], \{ before \}\)/)
})
