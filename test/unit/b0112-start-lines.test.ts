import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { connectivityState } from '@grpc/grpc-js'
import { morseFetch } from '../../src/main/network/client-agent'
import { FirestoreReader, lineAhead, takeLine, type ReadCredentials } from '../../src/main/network/firestore-rpc'
import { reachability } from '../../src/main/network/reachability'

// An app start asks four things one after another, each on a line made for it: a token, this app's proof, the session, then the lists. Without sign-in,
// 12-25 on this Mac: 5.5–5.9 s to the lists' first answer; 2.5–2.6 s with the lines made while the token is asked and a line used again at once.
type Line = { state: number; closed: number; asked: number }
const lineOf = (client: unknown): Line => {
  const line: Line = { state: connectivityState.READY, closed: 0, asked: 0 }
  const fake = client as { getChannel(): unknown; close(): void }, close = fake.close.bind(fake)
  fake.getChannel = () => ({ getConnectivityState: () => { line.asked++; return line.state } }); fake.close = () => { line.closed++; close() }
  return line
}
// No line leaves this computer: what is made is looked at before it connects.
const quiet = (): void => {}
const auth = { signal: new AbortController().signal, authorize: async () => { throw new Error('none') } } as unknown as ReadCredentials

test('the line made while an account opens is its lists\' line, once and no other account\'s', () => {
  lineAhead('a', quiet); const line = takeLine('a'); assert.ok(line); assert.equal(takeLine('a'), null)
  lineAhead('a', quiet); assert.equal(takeLine('b'), null)
  const reader = new FirestoreReader(auth, line); assert.equal((reader as unknown as { client: unknown }).client, line); reader.close(); takeLine('a')?.close()
  const own = new FirestoreReader(auth, null); assert.ok((own as unknown as { client: unknown }).client); own.close()
})
test('it is asked for once while it is up, and one that failed is made anew and never handed on', () => {
  const made: Line[] = [], make = (client: unknown): void => { made.push(lineOf(client)) }
  lineAhead('a', make); lineAhead('a', make); assert.equal(made.length, 1)
  made[0]!.state = connectivityState.TRANSIENT_FAILURE; lineAhead('a', make); assert.equal(made.length, 2); assert.equal(made[0]!.closed, 1)
  made[1]!.state = connectivityState.TRANSIENT_FAILURE; assert.equal(takeLine('a'), null); assert.equal(made[1]!.closed, 1)
})
test('one nobody took goes by itself, and so does one made before the network or the proxy changed', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const made: Line[] = [], make = (client: unknown): void => { made.push(lineOf(client)) }
  lineAhead('a', make); t.mock.timers.tick(29000); assert.equal(made[0]!.closed, 0); t.mock.timers.tick(2000); assert.equal(made[0]!.closed, 1); assert.equal(takeLine('a'), null)
  for (const reason of ['system', 'proxy'] as const) { lineAhead('a', make); reachability.returned(reason); assert.equal(made.at(-1)!.closed, 1); assert.equal(takeLine('a'), null) }
  // One that was taken is its reader's.
  lineAhead('a', make); const line = takeLine('a'); t.mock.timers.tick(60000); reachability.returned('system'); assert.equal(made.at(-1)!.closed, 0); line!.close()
})
test('a request that follows an answer at once goes on the same line', async () => {
  let lines = 0; const server = createServer((_request, response) => { response.end('{}') }); server.on('connection', () => { lines++ })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const address = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
  try { for (let turn = 0; turn < 6; turn++) await (await morseFetch(address, { method: 'POST', body: '{}' })).arrayBuffer(); assert.equal(lines, 1) } finally { server.closeAllConnections(); server.close() }
})
test('the app makes both lines as an account opens, and the lists take theirs', () => {
  const index = readFileSync('src/main/index.ts', 'utf8'), session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(index, /opening: uid => \{ lineSoon\('asia-northeast3-talky-a38c3\.cloudfunctions\.net'\); lineAhead\(uid\) \}/)
  assert.match(session, /const reader = new FirestoreReader\(this\.credentials, takeLine\(this\.profile\.uid\)\)\n\s+this\.reader = reader/)
})
