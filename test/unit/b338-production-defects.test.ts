import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Backlog #338 (review 14:0x, server's finding in the B327 add-on, production 0.241.58 7dfa3018) — two Desktop defects:
// ① backlog #255 deleted every users/{uid}/settings/dialog_secret2_* once. That document is iOS's mute of a secret chat, which
//   the server's push reads (morse-secret-push.js:91 · :95-96; contracts/secret-chat-local-only.md «예외 — 알림 끔»; iOS writes
//   it with isArchived always false, MorseDialogMuteSync.swift:16-18) — a secret chat muted on iOS rang again.
// ② the reaction settings made users/{uid}/settings/notify with nothing but `reactions`. The phones and the server then read
//   the notify document as there and skip the old fields: showPreviews falls to true where users/{uid}.pushPreviewEnabled was
//   false (iOS MorseNotifySettings.account, MorseNotifySettings.swift:131-141 — the server's notifySettingsFor), so a lock
//   screen shows message text the person had hidden. The phones write the whole migrated document the first time
//   (MorseNotifySettings.migrated · write, :187-230); a commit with preconditions, no transaction (this database refuses them).

test('338-① a secret chat\'s preference document keeps its mute: only an earlier version\'s archive mark goes', async () => {
  const { secretDialogForgetWrite } = await import('../../src/main/network/firestore-rpc') as { secretDialogForgetWrite?: (uid: string, chatId: string) => Record<string, unknown> }
  assert.equal(typeof secretDialogForgetWrite, 'function', 'a masked write, not a delete')
  const write = secretDialogForgetWrite!('u1', 'secret2_abc') as { update: { name: string; fields: Record<string, unknown> }; updateMask: { fieldPaths: string[] }; currentDocument: { exists: boolean } }
  assert.ok(write.update.name.endsWith('/users/u1/settings/dialog_secret2_abc'))
  assert.deepEqual(write.updateMask.fieldPaths, ['isArchived'])
  assert.deepEqual(write.update.fields, {})
  assert.deepEqual(write.currentDocument, { exists: true })
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8')
  assert.doesNotMatch(rpc, /\{ delete: `\$\{documents\}\/users\/\$\{uid\}\/settings\/dialog_\$\{chatId\}` \}/)
})

type Wire = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const committed = (): { writes: Wire[]; client: Wire } => {
  const writes: Wire[] = []
  return { writes, client: { commit: (request: Wire, _m: unknown, _o: unknown, callback: (error: unknown, response: Wire) => void) => {
    writes.push(request.writes[0]); queueMicrotask(() => callback(null, { commitTime: { seconds: '1790121700', nanos: 0 }, writeResults: [{ updateTime: { seconds: '1790121700', nanos: 0 } }] })); return { cancel() {} } } } }
}
const user = { name: 'projects/p/databases/(default)/documents/users/u1', fields: { pushPreviewEnabled: { booleanValue: false }, pushSoundEnabled: { booleanValue: false }, pushGroupEnabled: { booleanValue: false } } }

test('338-② with no notify document, the reaction settings write the whole migrated one — the old «미리보기 끔» kept', async () => {
  const { writeReactionSettings } = await import('../../src/main/network/reaction-settings-write')
  const { writes, client } = committed()
  const read = async (path: string) => path.endsWith('/settings/notify') ? null : user
  await (writeReactionSettings as (...args: unknown[]) => Promise<void>)(client, {}, 'u1', { messages: 'everyone' }, new AbortController().signal, read)
  assert.equal(writes.length, 1)
  const write = writes[0]!
  assert.deepEqual(write.currentDocument, { exists: false }, 'made only where there is none')
  assert.equal(write.updateMask, undefined)
  const fields = write.update.fields
  for (const category of ['users', 'chats', 'broadcasts']) {
    assert.equal(fields[category]?.mapValue.fields.showPreviews.booleanValue, false, `${category}: the old preview off`)
    assert.equal(fields[category]?.mapValue.fields.sound.stringValue, 'none', `${category}: the old sound off`)
  }
  assert.equal(fields.stories?.mapValue.fields.muted.booleanValue, true, 'stories follow pushGroupEnabled')
  assert.equal(fields.version?.integerValue, '1')
  assert.equal(fields.reactions.mapValue.fields.messages.stringValue, 'everyone')
})

test('338-② a full notify document gets the reaction field alone; a half one gets its missing parts filled', async () => {
  const { writeReactionSettings } = await import('../../src/main/network/reaction-settings-write')
  const full = { name: 'n', fields: { users: { mapValue: { fields: {} } }, chats: { mapValue: { fields: {} } }, broadcasts: { mapValue: { fields: {} } }, stories: { mapValue: { fields: {} } }, version: { integerValue: '1' } } }
  let one = committed()
  await (writeReactionSettings as (...args: unknown[]) => Promise<void>)(one.client, {}, 'u1', { showSender: false }, new AbortController().signal, async (path: string) => path.endsWith('/settings/notify') ? full : user)
  assert.deepEqual(one.writes[0]!.updateMask.fieldPaths, ['reactions.showSender'])
  assert.deepEqual(one.writes[0]!.currentDocument, { exists: true })
  const half = { name: 'n', fields: { reactions: { mapValue: { fields: { messages: { stringValue: 'nobody' } } } } } }
  one = committed()
  await (writeReactionSettings as (...args: unknown[]) => Promise<void>)(one.client, {}, 'u1', { showSender: false }, new AbortController().signal, async (path: string) => path.endsWith('/settings/notify') ? half : user)
  const write = one.writes[0]!
  assert.deepEqual([...write.updateMask.fieldPaths].sort(), ['broadcasts', 'chats', 'reactions.showSender', 'stories', 'users', 'version'])
  assert.equal(write.update.fields.users.mapValue.fields.showPreviews.booleanValue, false, 'the half document gets the old preview off back')
  assert.deepEqual(write.currentDocument, { exists: true })
})

test('338-② no profile document: nothing is written', async () => {
  const { writeReactionSettings, ReactionSettingsWriteFailure } = await import('../../src/main/network/reaction-settings-write')
  const { writes, client } = committed()
  await assert.rejects((writeReactionSettings as (...args: unknown[]) => Promise<void>)(client, {}, 'u1', { messages: 'everyone' }, new AbortController().signal, async () => null),
    (error: unknown) => error instanceof ReactionSettingsWriteFailure && !error.uncertain)
  assert.equal(writes.length, 0)
})

// #338 ② restore (review 14:3x «함»): a notify document an earlier Desktop made in part keeps reading the old «미리보기 끔» as on until
// something writes it again. Once a sign-in, a notify document with no `version` gets its missing parts from the old fields — the
// only way back for a preview already turned on. None at all is left alone (the phones migrate it themselves); a whole one too.
test('338-② once a sign-in, a notify document made in part gets its missing parts back', async () => {
  const { notifyRepairWrite } = await import('../../src/main/network/notify-document') as { notifyRepairWrite?: (existing: unknown, user: unknown) => Wire | null }
  assert.equal(typeof notifyRepairWrite, 'function')
  const half = { name: 'projects/p/databases/(default)/documents/users/u1/settings/notify', fields: { reactions: { mapValue: { fields: {} } } } }
  const write = notifyRepairWrite!(half, user)!
  assert.deepEqual([...write.updateMask.fieldPaths].sort(), ['broadcasts', 'chats', 'stories', 'users', 'version'])
  assert.equal(write.update.fields.users.mapValue.fields.showPreviews.booleanValue, false)
  assert.equal(write.update.fields.reactions, undefined, 'what is there is not touched')
  assert.deepEqual(write.currentDocument, { exists: true })
  assert.equal(notifyRepairWrite!(null, user), null, 'none: the phones migrate it')
  assert.equal(notifyRepairWrite!({ ...half, fields: { ...half.fields, version: { integerValue: '1' } } }, user), null, 'whole: nothing')
  assert.equal(notifyRepairWrite!(half, null), null, 'no profile: nothing')
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /private repairNotifyOnce\(\): void \{/)
  assert.match(readFileSync('src/main/network/firestore-rpc.ts', 'utf8'), /async repairNotifyDocument\(uid: string, signal: AbortSignal\): Promise<void> \{/)
})
