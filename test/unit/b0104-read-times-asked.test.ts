import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fromJSON } from '@grpc/proto-loader'
import { AccountSession } from '../../src/main/accounts/session'

// Found on the emulators with the server of 1-05 (emu906/check0105.cjs, 12-25): the read times of a group were asked for with a bare number as the limit, which
// is never sent (query-limit-shape.test.ts), so no time was ever shown.
const definition = fromJSON(JSON.parse(readFileSync(join(process.cwd(), 'resources/firestore-v1.json'), 'utf8')), { longs: String, enums: String, bytes: Buffer, defaults: false, oneofs: true })
const service = definition['google.firestore.v1.Firestore'] as unknown as Record<string, { requestSerialize(value: unknown): Buffer; requestDeserialize(value: Buffer): any }>
const runQuery = service[Object.keys(service).find(key => key.toLowerCase() === 'runquery')!]!

test('the read times are asked for in a request that can be sent', async () => {
  const sent: any[] = [], owner = Object.create(AccountSession.prototype)
  Object.assign(owner, { profile: { uid: 'me' }, credentials: { signal: new AbortController().signal }, reader: { getDocument: async () => ({ name: 'x', fields: {} }), query: async (parent: string, structuredQuery: unknown) => { sent.push(runQuery.requestDeserialize(runQuery.requestSerialize({ parent, structuredQuery }))); return [] } } })
  const times = await (owner as { readTimes(chatId: string, target: unknown): Promise<Map<string, unknown> | null> }).readTimes('g1', { at: 1, id: 'm1' })
  assert.equal(times?.size, 0); assert.equal(sent[0].structuredQuery.limit.value, 100); assert.equal(sent[0].structuredQuery.from[0].collectionId, 'readTimes')
})

test('no query in the app gives its limit as a bare number', () => {
  const files = (folder: string): string[] => readdirSync(folder, { withFileTypes: true }).flatMap(each => each.isDirectory() ? files(join(folder, each.name)) : each.name.endsWith('.ts') ? [join(folder, each.name)] : [])
  const bare = files('src/main').flatMap(file => [...readFileSync(file, 'utf8').matchAll(/from: \[\{ collectionId:[\s\S]{0,900}?\blimit: (.{0,40})/g)].filter(found => !found[1]!.startsWith('{ value:')).map(found => `${file}: ${found[1]}`))
  assert.deepEqual(bare, [])
})
