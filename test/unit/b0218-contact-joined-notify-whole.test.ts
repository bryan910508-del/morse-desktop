import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Rehearsal 2-18 (34) (review 12-23): 2-18's #113 ② «초대 알림» write (users/{uid}/settings/notify.contactJoined.muted) met
// rejoin's #338 ② — a notify document is never made in part (notify-document.ts), or the phones and the server read it as
// there and skip the old fields (a lock screen showing text the person had hidden). 2-18 made it with contactJoined alone
// when there was none; it now goes through writeNotifyChange as the reaction settings do: read first, made whole.

type Wire = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const committed = (): { writes: Wire[]; client: Wire } => {
  const writes: Wire[] = []
  return { writes, client: { commit: (request: Wire, _m: unknown, _o: unknown, callback: (error: unknown, response: Wire) => void) => {
    writes.push(request.writes[0]); queueMicrotask(() => callback(null, { commitTime: { seconds: '1790121700', nanos: 0 }, writeResults: [{ updateTime: { seconds: '1790121700', nanos: 0 } }] })); return { cancel() {} } } } }
}
const user = { name: 'projects/p/databases/(default)/documents/users/u1', fields: { pushPreviewEnabled: { booleanValue: false }, pushSoundEnabled: { booleanValue: false }, pushGroupEnabled: { booleanValue: false } } }

test('2-18 (34) with no notify document, the invite notice setting writes the whole migrated one', async () => {
  const { writeContactJoined } = await import('../../src/main/network/reaction-settings-write')
  const { writes, client } = committed()
  const read = async (path: string) => path.endsWith('/settings/notify') ? null : user
  await (writeContactJoined as (...args: unknown[]) => Promise<void>)(client, {}, 'u1', true, new AbortController().signal, read)
  assert.equal(writes.length, 1)
  const write = writes[0]!
  assert.deepEqual(write.currentDocument, { exists: false }, 'made only where there is none')
  assert.equal(write.updateMask, undefined)
  const fields = write.update.fields
  for (const category of ['users', 'chats', 'broadcasts']) assert.equal(fields[category]?.mapValue.fields.showPreviews.booleanValue, false, `${category}: the old preview off`)
  assert.equal(fields.version?.integerValue, '1')
  assert.equal(fields.contactJoined.mapValue.fields.muted.booleanValue, true)
})

test('2-18 (34) a whole notify document gets contactJoined.muted alone, with the document as its precondition', async () => {
  const { writeContactJoined } = await import('../../src/main/network/reaction-settings-write')
  const { writes, client } = committed()
  const whole = { name: 'n', fields: { users: { mapValue: { fields: {} } }, chats: { mapValue: { fields: {} } }, broadcasts: { mapValue: { fields: {} } }, stories: { mapValue: { fields: {} } }, version: { integerValue: '1' } } }
  await (writeContactJoined as (...args: unknown[]) => Promise<void>)(client, {}, 'u1', false, new AbortController().signal, async (path: string) => path.endsWith('/settings/notify') ? whole : user)
  assert.deepEqual(writes[0]!.updateMask.fieldPaths, ['contactJoined.muted'])
  assert.deepEqual(writes[0]!.currentDocument, { exists: true })
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8')
  assert.match(rpc, /writeContactJoined\(this\.writing\(\), metadata\(authorization\), uid, muted, bounded, path => this\.getDocument\(path, bounded\)\)/)
})
