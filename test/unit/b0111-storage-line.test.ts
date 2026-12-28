import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { test, type TestContext } from 'node:test'
import { storageBucket } from '../../src/main/media/media-document'
import { morseFetch } from '../../src/main/network/client-agent'
import { grantedRange } from '../../src/main/network/granted-range'
import { readGrantedStorageObject } from '../../src/main/network/granted-storage-read'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// A story's or a channel's file is asked for in two steps: may it be read (one host), then the file (another). Node keeps a line 4 s after its last answer,
// so nearly every press made the second line after the first step: 1.36–1.76 s to the answer against 0.45–0.78 s on a line that is there (measured 12-25,
// without sign-in). The line to the files is made while the first step is asked.
const path = 'channel_images/ch1/p1.jpg', root = 'https://firebasestorage.googleapis.com/'
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) } as unknown as ReadCredentials
const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const real = { fetch: globalThis.fetch, now: Date.now }
function net(end: TestContext, line: () => Promise<Response> = async () => new Response('none', { status: 404 })) {
  const log: string[] = [], bodies: Response[] = []
  end.after(() => { globalThis.fetch = real.fetch })
  globalThis.fetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    if (url === root) { log.push(`line ${init?.method ?? 'GET'}${new Headers(init?.headers).has('authorization') ? ' signed' : ''}`); const answer = await line(); bodies.push(answer); return answer }
    if (url.includes('authorizeMorseMediaRead')) { log.push('may it'); await pause(20); return new Response(JSON.stringify({ result: { ok: true, resourceURL: `gs://${storageBucket}/${path}` } })) }
    if (log.at(-1) !== 'file') log.push('file') // Refused here, so what it is is asked too.
    return new Response('refused', { status: 400 })
  }) as typeof fetch
  return { log, bodies }
}
const read = () => readGrantedStorageObject(auth, path, { label: 'Channel media', custom: {}, contentTypes: null, maxBytes: 1024, resend: false }, new AbortController().signal, () => {}, () => {}).catch(() => {})
// Each test begins with no line heard for a while.
const later = (end: TestContext, ms: number): void => { Date.now = () => real.now() + ms; end.after(() => { Date.now = real.now }) }

test('the line to the files is made while the server is asked whether the file may be read, once, with nothing of the account on it', async end => {
  later(end, 10000); const { log, bodies } = net(end); await read(); assert.deepEqual(log, ['line GET', 'may it', 'file'])
  // Its answer is read to the end, or the line would not be given back; a HEAD's line is closed by Node.
  assert.equal(bodies[0]!.bodyUsed, true)
  // One answered a moment ago is there still; a while later it is not.
  log.length = 0; await read(); assert.deepEqual(log, ['may it', 'file'])
  log.length = 0; later(end, 20000); await read(); assert.deepEqual(log, ['line GET', 'may it', 'file'])
})
test('a video read by parts does the same; a line that cannot be made stops nothing', async end => {
  later(end, 40000); const { log } = net(end, async () => { throw new TypeError('fetch failed') })
  await grantedRange(auth, path, { label: 'Channel media', custom: {}, contentTypes: ['video/mp4'] }, undefined, [])(0, 99, new AbortController().signal).catch(() => {})
  assert.deepEqual(log.slice(0, 3), ['line GET', 'may it', 'file'])
  later(end, 60000); const slow = net(end, () => new Promise(() => {})); await read(); await read(); assert.deepEqual(slow.log, ['line GET', 'may it', 'file', 'may it', 'file'])
})
test('Node gives the line back after a GET read to its end, and closes it after a HEAD', async () => {
  let lines = 0; const server = createServer((_request, response) => { response.statusCode = 404; response.end('none') }); server.on('connection', () => { lines++ })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); const address = `http://127.0.0.1:${(server.address() as { port: number }).port}/`
  const ask = async (method: string): Promise<void> => { await (await morseFetch(address, { method })).arrayBuffer(); await pause(20) }
  try { await ask('GET'); await ask('GET'); assert.equal(lines, 1); await ask('HEAD'); await ask('GET'); assert.equal(lines, 2) } finally { server.closeAllConnections(); server.close() }
})
test('a room\'s forwarded file, read by a signed address, has its own host\'s line made', () => {
  assert.match(readFileSync('src/main/media/chat-media-grant.ts', 'utf8'), /lineSoon\('storage\.googleapis\.com'\)/)
})
