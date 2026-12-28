import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { credentials, makeGenericClientConstructor } from '@grpc/grpc-js'
import { chooseRoute, fetchProxy, firestoreChannel, firestoreHost, proxyEntries, routedHosts, socketHost, SystemProxy, type ProxyWord } from '../../src/main/network/system-proxy'
import { serverContract } from '../../src/main/network/contracts'

// backlog #384 (review 12-20 14:5x; gaps-90 X1): the app followed no proxy — where only the system's proxy lets anything out, not
// even signing in worked. tdesktop follows the system's setting unless told otherwise (core_settings_proxy.h:82 · sandbox.cpp:710).
const read = (path: string) => readFileSync(path, 'utf8')
const never = async (): Promise<ProxyWord> => { throw new Error('not asked') }

test('#384 what the system says is read: the first proxy that answers, straight where it says so', async () => {
  assert.deepEqual(proxyEntries('PROXY a.corp:8080; SOCKS5 b:1080; HTTPS c:443; DIRECT'), [{ proxy: 'a.corp:8080' }, 'other', 'other', 'direct'])
  assert.equal(await chooseRoute('DIRECT', never), null)
  assert.equal(await chooseRoute('', never), null)
  assert.equal(await chooseRoute('PROXY a:8080', async () => 'silent'), 'a:8080', 'the only one is the setting\'s own word')
  assert.equal(await chooseRoute('PROXY a:8080; PROXY b:8080; DIRECT', async proxy => proxy === 'b:8080' ? 'open' : 'silent'), 'b:8080')
  assert.equal(await chooseRoute('PROXY a:8080; DIRECT', async () => 'silent'), null, 'a dead one with «else straight»')
  assert.equal(await chooseRoute('PROXY a:8080; PROXY b:8080', async () => 'silent'), 'a:8080')
  // One that asks for a name and password cannot be used: passed over, the only one too.
  assert.equal(await chooseRoute('PROXY a:8080', async () => 'password'), null)
  assert.equal(await chooseRoute('PROXY a:8080; PROXY b:8080', async proxy => proxy === 'a:8080' ? 'password' : 'silent'), 'b:8080')
  assert.equal(await chooseRoute('PROXY a:8080; PROXY b:8080', async proxy => proxy === 'a:8080' ? 'password' : 'open'), 'b:8080')
  assert.equal(await chooseRoute('SOCKS5 b:1080', never), null, 'a kind these connections cannot speak: straight, as before')
})

test('#384 fetch, the Firestore channel and the socket take the route, host by host; a change is told once', async () => {
  const said = new Map<string, string>(), told: (Record<string, string> | 'gone')[] = []
  let changes = 0
  const proxy = new SystemProxy()
  const system = { resolve: async (url: string) => said.get(new URL(url).hostname) ?? 'DIRECT', answers: async (): Promise<ProxyWord> => 'open', tell: (value: Record<string, string>) => { told.push(value); return () => { told.push('gone') } }, changed: () => { changes++ } }
  await proxy.start(system)
  assert.deepEqual([proxy.on, changes, told.length, proxy.agent(socketHost)], [false, 0, 0, false], 'no proxy: nothing is touched')
  for (const host of routedHosts) said.set(host, 'PROXY corp:3128')
  said.set(socketHost, 'DIRECT')
  await proxy.refresh(); await proxy.refresh()
  assert.equal(changes, 1)
  assert.equal(proxy.route(firestoreHost), 'corp:3128'); assert.equal(proxy.route(socketHost), null)
  assert.deepEqual(told, [{ https_proxy: 'http://corp:3128', no_proxy: `localhost,127.0.0.1,::1,${socketHost}` }])
  said.set(socketHost, 'PROXY corp:3128'); await proxy.refresh()
  assert.ok(proxy.agent(socketHost)); assert.equal(told.length, 3, 'the old one is taken away first')
  said.clear(); await proxy.refresh()
  assert.equal(told.at(-1), 'gone'); assert.equal(proxy.on, false); assert.equal(changes, 3)
})

test('#384 a system that gives no answer leaves the way as it was', async () => {
  let fails = false
  const proxy = new SystemProxy()
  await proxy.start({ resolve: async () => { if (fails) throw new Error('no'); return 'PROXY corp:3128' }, answers: async () => 'open', tell: () => {}, changed: () => {} })
  fails = true; await proxy.refresh()
  assert.equal(proxy.route(firestoreHost), 'corp:3128')
})

test('#384 nothing is asked of the proxies again while the answer is the same and requests leave', async () => {
  let asked = 0, down = false
  const proxy = new SystemProxy([firestoreHost])
  await proxy.start({ resolve: async () => 'PROXY a:1; PROXY b:1', answers: async name => { asked++; return name === (down ? 'b:1' : 'a:1') ? 'open' : 'silent' }, down: () => down, tell: () => {}, changed: () => {} })
  assert.deepEqual([asked, proxy.route(firestoreHost)], [1, 'a:1'])
  await proxy.refresh(); assert.equal(asked, 1)
  down = true; await proxy.refresh(); assert.equal(proxy.route(firestoreHost), 'b:1', 'the first one gone: the next')
})

test('#384 a proxy that asks for a name and password is asked once and left alone: everything goes straight, as before', async () => {
  for (const [answer, used] of [['HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="x"\r\n\r\n', false], ['HTTP/1.1 200 Connection Established\r\n\r\n', true], ['HTTP/1.1 502 Bad Gateway\r\n\r\n', true]] as const) {
    let asked = 0
    const server = createServer(); server.on('connect', (_request, socket) => { asked++; socket.end(answer) })
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    const address = `127.0.0.1:${(server.address() as AddressInfo).port}`, told: unknown[] = [], proxy = new SystemProxy()
    await proxy.start({ resolve: async () => `PROXY ${address}`, tell: value => { told.push(value) }, changed: () => {} })
    server.close()
    assert.deepEqual([asked, proxy.on, proxy.route(firestoreHost), told.length], [1, used, used ? address : null, used ? 1 : 0], answer.slice(0, 12))
  }
})

test('#384 a PAC file naming different proxies: requests to a host with another one do not go straight', () => {
  assert.deepEqual(fetchProxy(new Map([[firestoreHost, 'a:1'], [socketHost, 'b:1'], ['storage.googleapis.com', null]])), { https_proxy: 'http://a:1', no_proxy: 'localhost,127.0.0.1,::1,storage.googleapis.com' })
})

test('#384 every host main asks is routed', () => {
  assert.ok(routedHosts.includes(new URL(serverContract.socketURL).hostname))
  assert.equal(fetchProxy(new Map(routedHosts.map(host => [host, null]))), null)
})

const listen = async (): Promise<{ server: Server; address: string; asked: string[] }> => {
  const asked: string[] = [], server = createServer()
  server.on('connect', (request, socket) => { asked.push(request.url ?? ''); socket.destroy() })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  return { server, address: `127.0.0.1:${(server.address() as AddressInfo).port}`, asked }
}

test('#384 a Firestore channel asks the proxy for the server by name', async () => {
  const { server, address, asked } = await listen()
  const channel = firestoreChannel(address), Client = makeGenericClientConstructor({ Get: { path: '/x/Get', requestStream: false, responseStream: false,
    requestSerialize: (value: Buffer) => value, requestDeserialize: (value: Buffer) => value, responseSerialize: (value: Buffer) => value, responseDeserialize: (value: Buffer) => value } }, 'x')
  const client = new Client(channel.address, credentials.createSsl(), channel.options) as unknown as { Get(body: Buffer, options: object, done: (error: Error | null) => void): void; close(): void }
  await new Promise<void>(done => client.Get(Buffer.alloc(0), { deadline: Date.now() + 2000 }, () => done()))
  client.close(); server.close()
  assert.equal(asked[0], `${firestoreHost}:443`)
  assert.deepEqual(firestoreChannel(null), { address: `${firestoreHost}:443`, options: {} })
})

test('#384 the connections are made with it', () => {
  assert.match(read('src/main/network/firestore-rpc.ts'), /const channel = firestoreChannel\(systemProxy\.route\(firestoreHost\)\)\n\s*return new service\(channel\.address, closingSsl\(\), \{\n\s*\.\.\.channel\.options,/)
  assert.match(read('src/main/network/firestore-rpc.ts'), /const all = reason === 'proxy'[\s\S]{0,120}if \(all \|\|/, 'a change makes every channel anew')
  assert.match(read('src/main/network/socket-transport.ts'), /agent: systemProxy\.agent\(new URL\(serverContract\.socketURL\)\.hostname\)/)
  const index = read('src/main/index.ts')
  assert.match(index, /await Promise\.race\(\[systemProxy\.start\(\{\n\s*resolve: url => session\.defaultSession\.resolveProxy\(url\)/, 'before the accounts start, and not for long')
  assert.ok(index.indexOf('systemProxy.start(') < index.indexOf('if (localKey.ready) startAccounts()'))
})
