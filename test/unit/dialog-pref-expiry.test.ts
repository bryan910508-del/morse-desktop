import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DialogPreferenceWatch } from '../../src/main/accounts/dialog-preference-watch'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// 0.241.55 delta-3 review (review 11-30 05:5x ⑧): a timed mute that ends here (backlog #82, dialog-preference-watch.ts
// scheduleExpiry) applied the whole unchanged document again — its isArchived too — so a local archive whose write had
// failed (the list's truth, session.ts syncDialogPreference) was taken back by a document nobody wrote again; and the
// timer outlived pause() (a locked account), applying rows read before the lock. tdesktop's ended mute sets the mute
// alone (data_notify_settings.cpp:476-487 unmuteByFinished → history->setMuted), and nothing of a locked account is applied.
const uid = 'me1'
const preference = (chatId: string, fields: Record<string, unknown>, seconds = 1): FirestoreDocument => ({
  name: `${documents}/users/${uid}/settings/dialog_${chatId}`, updateTime: { seconds: String(seconds), nanos: 0 },
  fields: { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: chatId }, ...fields }
} as unknown as FirestoreDocument)

function harness() {
  const now = { value: 1_800_000_000_000 }, timers: { run: () => void; cancelled: boolean }[] = []
  const applied: [string, { muted: boolean; archived?: boolean }][] = []
  const watch = new DialogPreferenceWatch(uid, { signal: new AbortController().signal } as unknown as ReadCredentials, () => { throw new Error('offline in the test') },
    (chatId, patch) => { applied.push([chatId, patch]) }, () => now.value,
    run => { const entry = { run, cancelled: false }; timers.push(entry); return () => { entry.cancelled = true } })
  const receive = (rows: FirestoreDocument[]) => (watch as unknown as { receive(rows: FirestoreDocument[]): void }).receive(rows)
  const fire = () => { for (const entry of timers.splice(0)) if (!entry.cancelled) entry.run() }
  return { now, applied, watch, receive, fire }
}
const hourMute = (nowMs: number) => ({ isMuted: { booleanValue: true }, isArchived: { booleanValue: false }, muteUntil: { integerValue: String(nowMs / 1000 + 3600) }, operationId: { stringValue: 'op-phone' } })

test('a timed mute that ends unmutes the chat and nothing else: the archive the document still holds is not applied again', () => {
  const { now, applied, watch, receive, fire } = harness()
  const rows = [preference('a', hourMute(now.value))]
  receive(rows)
  assert.deepEqual(applied, [['a', { muted: true, until: now.value / 1000 + 3600, archived: false }]])
  // Archived here while offline: the write failed, so the document still says isArchived false (session.ts writeFailed).
  watch.wrote('a', 'op-desk'); watch.writeFailed('a', 'op-desk')
  now.value += 3600_000 + 1000
  fire()
  assert.deepEqual(applied.at(-1), ['a', { muted: false }], 'only the mute ends — the unchanged document does not unarchive the chat')
  assert.equal(applied.length, 2)
})

test('a timed mute ends while the account is locked: nothing is applied until it is open again, and then the mute ends', () => {
  const { now, applied, watch, receive, fire } = harness()
  const rows = [preference('a', hourMute(now.value))]
  receive(rows)
  watch.setLocked(true)
  now.value += 3600_000 + 1000
  fire()
  assert.equal(applied.length, 1, 'no rows read before the lock are applied while it is locked')
  watch.setLocked(false)
  receive(rows) // the listener's first snapshot once open again: the same document, unchanged
  assert.deepEqual(applied.at(-1), ['a', { muted: false }], 'the mute that ended meanwhile ends now')
  assert.equal(applied.length, 2)
})

test('a document another device wrote again is still applied whole', () => {
  const { now, applied, receive } = harness()
  receive([preference('a', hourMute(now.value))])
  receive([preference('a', { ...hourMute(now.value), isArchived: { booleanValue: true }, operationId: { stringValue: 'op-phone-2' } }, 2)])
  assert.deepEqual(applied.at(-1), ['a', { muted: true, until: now.value / 1000 + 3600, archived: true }])
})

// The 2-04 rehearsal (gaps-3 #10 1d644ce1, review 11-30 06:1x ⑩): the session takes a patch without silent as «sound on again»
// (session.ts setSilent(chatId, patch.silent === true)), so the ended mute's own patch carries the document's sound off.
test('a timed mute that ends keeps the chat’s own sound off, which the unchanged document still holds', () => {
  const { now, applied, receive, fire } = harness()
  receive([preference('a', { ...hourMute(now.value), sound: { stringValue: 'none' } })])
  assert.deepEqual(applied, [['a', { muted: true, until: now.value / 1000 + 3600, archived: false, silent: true }]])
  now.value += 3600_000 + 1000
  fire()
  assert.deepEqual(applied.at(-1), ['a', { muted: false, silent: true }], 'the mute ends; the sound stays off')
})
