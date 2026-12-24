import assert from 'node:assert/strict'
import { test } from 'node:test'

// Review 12-23 (backlog #2): «전달 · 공유 상한 풂» was planned for the first app line after the server's pacing (①) is in
// production; the rejoin brought it to 1-21 from the rehearsal chain (3dab2c95 · 0653a76b, 11-27) while the shipped line,
// iOS (maxTargets 20) and Android stay bound. 1-21 takes the bound again — twenty chats for a message forward and for a
// channel post's share, the three apps' rule of 11-25/11-26 (0fc1445f · 33accb04), which fits the server as it is now
// (thirty messages a minute stops an account). The lift waits on the March line.
test('#2 a forward to twenty-one chats is refused, twenty go — a message and a channel post alike', async () => {
  const { forwardRequest, maxForwardTargets } = await import('../../src/shared/forward')
  const { channelPostForwardRequest, maxChannelForwardTargets } = await import('../../src/shared/channel-share')
  assert.equal(maxForwardTargets, 20); assert.equal(maxChannelForwardTargets, 20)
  const source = { chatId: 'c0', messageId: 'm0', version: '1:1' }
  const targets = (n: number) => Array.from({ length: n }, (_, i) => ({ chatId: `c${i + 1}`, messageId: `n${i + 1}` }))
  assert.throws(() => forwardRequest({ id: 'f1', source, targets: targets(21) }), /20개 이내/)
  assert.equal(forwardRequest({ id: 'f1', source, targets: targets(20) }).targets.length, 20)
  const share = { requestId: 'req1', channelId: 'ch1', channelVersion: '1700000000:5', post: { id: 'p1', revision: 'a'.repeat(64) } }
  assert.equal(channelPostForwardRequest({ id: 'f1', share, targets: targets(20) }).targets.length, 20)
  assert.throws(() => channelPostForwardRequest({ id: 'f1', share, targets: targets(21) }))
  assert.throws(() => channelPostForwardRequest({ id: 'f1', share, targets: targets(11), contacts: Array.from({ length: 10 }, (_, i) => ({ uid: `u${i}`, messageId: `x${i}` })) }))
})
