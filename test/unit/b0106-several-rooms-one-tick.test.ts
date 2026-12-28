import assert from 'node:assert/strict'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { io } from 'socket.io-client'
// @ts-expect-error Socket.IO's own websocket package, which brings no types.
import { WebSocketServer } from 'ws'
import { RoomTurns, markReadWithFallback, sendWithFallback, type CallablePath, type SocketPath } from '../../src/main/messaging/send-fallback'
import { SocketMessageTransport } from '../../src/main/network/socket-transport'
import type { TextSendWire } from '../../src/shared/model'

// What was written in several rooms while the line was away is let go by the same word, «registered», in one tick. The websocket takes one frame a tick
// (engine.io-client transports/websocket.js:60 · 79-81: not writable from the frame it takes until the next tick), so the first room's message went on the
// line that had just come back and every other one, and the reads with them, was told the line could not carry it and went by the callable — a function
// that may be asleep. Here Socket.IO's real client on a real websocket, with a server that speaks its protocol by hand.
interface Socket { on(event: string, told: (data: Buffer) => void): void; send(text: string): void; terminate(): void }
const until = async (ready: () => boolean, what: string, limitMs = 9000): Promise<void> => { const end = Date.now() + limitMs; while (!ready()) { if (Date.now() > end) throw new Error(`not in ${limitMs} ms: ${what}`); await new Promise(resolve => setTimeout(resolve, 5)) } }
const wire = (id: string, chatId: string): TextSendWire => ({ id, chatId, senderId: 'me', type: 'text', text: id, isSilent: false, isEncrypted: false, protocolVersion: 3 })
const online = { online: true, onlineSince: 0, whenOnline: async () => {} }

async function line(t: TestContext) {
  const http = createServer(), sockets = new WebSocketServer({ noServer: true }), heard: string[] = [], state = { away: false }, lines = new Set<Socket>()
  http.on('upgrade', (request: IncomingMessage, raw: Duplex, head: Buffer) => { if (state.away) { raw.destroy(); return } sockets.handleUpgrade(request, raw, head, (socket: Socket) => {
    lines.add(socket); socket.on('close', () => lines.delete(socket))
    socket.send(`0${JSON.stringify({ sid: 'e', upgrades: [], pingInterval: 25000, pingTimeout: 20000, maxPayload: 1000000 })}`)
    socket.on('message', (data: Buffer) => { const text = String(data)
      if (text.startsWith('40')) { socket.send('40{"sid":"s"}'); return }
      const part = /^42(\d*)(\[.*)$/s.exec(text); if (!part) return
      const [event, body] = JSON.parse(part[2]!) as [string, Record<string, unknown>]
      if (event === 'register') { socket.send(`42${JSON.stringify(['registered', { ok: true, uid: 'me', clientProtocolVersion: 2, capabilities: ['durable-message-ack', 'session-bound-registration'] }])}`); return }
      heard.push(`${event} ${String(body.id ?? body.messageId)}`)
      socket.send(`43${part[1]}${JSON.stringify([event === 'sendMessage'
        ? { ok: true, persistedByServer: true, serverOwnedMessage: true, id: body.id, chatId: body.chatId, senderId: 'me', createdAt: 1700000000000, alreadyExisted: false }
        : { ok: true, persistedByServer: true, chatId: body.chatId, readerId: 'me', messageId: body.messageId, lastReadAt: 1700000000000, unreadCount: 0, alreadyExisted: false }])}`) }) }) })
  await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve))
  const port = (http.address() as AddressInfo).port
  const transport = new SocketMessageTransport('test', { state: () => {}, message: () => {}, needsReconciliation: () => {} }, ((_url: string, options: object) => io(`http://127.0.0.1:${port}`, { ...options, agent: false as never, forceNew: true })) as never)
  t.after(async () => { transport.stop(); for (const one of lines) one.terminate(); sockets.close(); http.closeAllConnections(); await new Promise<void>(resolve => http.close(() => resolve())) })
  transport.connect({ uid: 'me', sessionId: 's1', idToken: async () => 'a.b.c' }); await until(() => transport.ready, 'registered')
  const byCallable: string[] = [], callable: CallablePath = async (_name, data) => { byCallable.push(String(data.id ?? data.messageId)); return new Promise(() => {}) }
  const path: SocketPath = { turns: new RoomTurns(), whenSendable: (ms, stop) => transport.whenSendable(ms, stop), notSendableSince: () => transport.notSendableSince(), quiet: stop => transport.quiet(stop), silent: () => transport.silent(), again: stop => transport.again(stop),
    inOrder: () => transport.inOrder(), send: (body, stop, after) => transport.send(body, stop, after), markRead: (chatId, target, stop) => transport.markRead(chatId, 'me', target, stop) }
  const lost = async (): Promise<void> => { state.away = true; for (const one of lines) one.terminate(); await until(() => !transport.ready, 'lost') }
  return { transport, heard, byCallable, callable, path, lost, back: () => { state.away = false } }
}

test('written in four rooms and read in one while the line was away: all of it goes on the line that came back, none by the callable', async t => {
  const q = await line(t), stop = new AbortController(); t.after(() => stop.abort()); await q.lost()
  const sent = ['a', 'b', 'c', 'd'].map(room => sendWithFallback(wire(`m-${room}`, room), stop.signal, q.path, q.callable, undefined, online))
  const read = markReadWithFallback('a', 'me', { id: 'r1', at: 1700000000000, seconds: 1700000000, nanoseconds: 0 } as never, stop.signal, q.path, q.callable, undefined, online)
  q.back(); await Promise.race([Promise.all([...sent, read]), new Promise((_, reject) => setTimeout(() => reject(new Error(`by the callable: ${q.byCallable.join(' ')}`)), 9000).unref())])
  assert.deepEqual(q.byCallable, []); assert.deepEqual([...q.heard].sort(), ['markRead r1', 'sendMessage m-a', 'sendMessage m-b', 'sendMessage m-c', 'sendMessage m-d'])
})

test('asked for in the very tick another frame goes: on its way at once, not five seconds later', async t => {
  const q = await line(t), stop = new AbortController(); t.after(() => stop.abort())
  const first = q.transport.send(wire('m1', 'a'), stop.signal), at = Date.now(), second = sendWithFallback(wire('m2', 'b'), stop.signal, q.path, q.callable, undefined, online)
  await Promise.all([first, second]); assert.ok(Date.now() - at < 3000, `${Date.now() - at} ms`); assert.deepEqual(q.byCallable, []); assert.deepEqual(q.heard, ['sendMessage m1', 'sendMessage m2'])
})

test('one waiting its turn is not passed by the next of its room, asked for when the line takes a frame again', async t => {
  const q = await line(t), stop = new AbortController(); t.after(() => stop.abort())
  const asked = [q.transport.send(wire('x', 'b'), stop.signal), q.transport.send(wire('m1', 'a'), stop.signal)]
  await new Promise<void>(resolve => process.nextTick(() => { asked.push(q.transport.send(wire('m2', 'a'), stop.signal, 'm1')); resolve() }))
  await Promise.all(asked); assert.deepEqual(q.heard, ['sendMessage x', 'sendMessage m1', 'sendMessage m2'])
})
