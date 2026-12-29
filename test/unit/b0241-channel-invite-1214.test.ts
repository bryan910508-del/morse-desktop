import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './electron-stub'
import { ChannelMembershipApi } from '../../src/main/api/channel-membership'
import { ChannelsSession } from '../../src/main/accounts/channels'
import { documents } from '../../src/main/network/firestore-values'
import { FirestoreReader } from '../../src/main/network/firestore-rpc'
import { channelInvitable, channelInviteLetters, channelInviteURL, publicChannelLinkTarget } from '../../src/shared/channel-share'

// #1214 (user 12-28): the owner of a private channel had nothing to share here. The phones' document (iOS ChannelService.createInvite).
type World = { on?: boolean | 'fails'; refused?: boolean; closed?: boolean }
const api = (world: World) => {
  const made: unknown[][] = []; let open = 0
  const reader = () => ({ close() { open-- }, getDocument: async (path: string) => {
    if (path.endsWith('app_config/channel_invite_approval')) { if (world.on === 'fails') throw new Error('net'); return world.on === undefined ? null : { name: path, fields: { enabled: { booleanValue: world.on } } } }
    return null
  }, createChannelInvite: async (...args: unknown[]) => { if (world.refused) throw new Error('refused'); made.push(args.slice(0, 4)) } })
  const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 't', appCheckToken: 'a' }) }
  const it = new ChannelMembershipApi('me', auth as never, () => { if (world.closed) throw new Error('다른 계정') }, (() => { open++; return reader() }) as never)
  return { it, made, open: () => open }
}
test('a link is given out once the server has it: a new code each time, and one its own link reader opens', async () => {
  const { it, made, open } = api({}), first = await it.makeInvite('ch_1', false), second = await it.makeInvite('ch_1', false)
  assert.notEqual(first, second); assert.deepEqual(made.map(([uid, channelId, , asks]) => [uid, channelId, asks]), [['me', 'ch_1', false], ['me', 'ch_1', false]])
  const code = made[0]![2] as string; assert.match(code, /^[A-Za-z2-9]{6}$/); assert.ok([...code].every(letter => channelInviteLetters.includes(letter)))
  assert.equal(first, channelInviteURL('ch_1', code)); assert.deepEqual(publicChannelLinkTarget(first), { channelId: 'ch_1', postId: null, inviteCode: code }); assert.equal(open(), 0)
})
test('refused, or on another account, there is no link; one that is to ask the owner is never made as one that does not', async () => {
  await assert.rejects(api({ refused: true }).it.makeInvite('ch_1', false), /초대 링크를 만들지 못했/)
  const other = api({ closed: true }); await assert.rejects(other.it.makeInvite('ch_1', false)); assert.equal(other.made.length, 0)
  for (const on of [undefined, false, 'fails'] as const) { const { it, made, open } = api({ on }); if (on === 'fails') await assert.rejects(it.offersApproval(), 'not known is not off'); else assert.equal(await it.offersApproval(), false); await assert.rejects(it.makeInvite('ch_1', true)); assert.equal(made.length, 0); assert.equal(open(), 0) }
  const { it, made } = api({ on: true }); assert.equal(await it.offersApproval(), true); await it.makeInvite('ch_1', true); assert.equal(made[0]![3], true)
})
test('the document is the one the rules take and the server reads: the owner\'s, unused, active, and saying whether it asks', async () => {
  const writes: { update: { name: string; fields: Record<string, unknown> }; currentDocument: unknown; updateTransforms: unknown }[] = []
  const reader = Object.create(FirestoreReader.prototype) as FirestoreReader; Object.assign(reader, { commitWrites: async (list: typeof writes) => { writes.push(...list) } })
  const signal = new AbortController().signal; await reader.createChannelInvite('me', 'ch_1', 'Ab3dEf', false, signal); await reader.createChannelInvite('me', 'ch_1', 'Ab3dEg', true, signal)
  assert.ok(writes[0]!.update.name.endsWith('/documents/channelInvites/Ab3dEf')); assert.deepEqual(writes[0]!.currentDocument, { exists: false })
  assert.deepEqual(writes[0]!.update.fields, { channelId: { stringValue: 'ch_1' }, creatorId: { stringValue: 'me' }, usedCount: { integerValue: '0' }, isActive: { booleanValue: true }, requiresApproval: { booleanValue: false } }, 'what it does is always said')
  assert.deepEqual(writes[1]!.update.fields.requiresApproval, { booleanValue: true }); assert.deepEqual(writes[0]!.updateTransforms, [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }])
})
test('only its owner, only a private channel, and not one the operator closed: by the document main has, whatever the window says', () => {
  const base = { status: 'ready', owned: true, restricted: false, type: 'private' }
  assert.equal(channelInvitable(base), true); assert.equal(channelInvitable({ ...base, type: 'invite' }), true)
  for (const change of [{ owned: false }, { restricted: true }, { type: 'public' }, { type: 'unknown' }, { status: 'loading' }]) assert.equal(channelInvitable({ ...base, ...change }), false, JSON.stringify(change))
  const doc = (fields: Record<string, unknown>) => ({ name: `${documents}/channels/ch_1`, fields: { name: { stringValue: '채널' }, ownerId: { stringValue: 'me' }, type: { stringValue: 'private' }, isPublic: { booleanValue: false }, createdAt: { timestampValue: { seconds: '1', nanos: 0 } }, ...fields } })
  const asked = (value: unknown): boolean => { const session = Object.create(ChannelsSession.prototype) as ChannelsSession; Object.assign(session, { uid: 'me', currentDocument: () => value }); return session.invitable('ch_1') }
  assert.equal(asked(doc({})), true); assert.equal(asked(doc({ ownerId: { stringValue: 'other' } })), false); assert.equal(asked(doc({ type: { stringValue: 'public' }, isPublic: { booleanValue: true } })), false); assert.equal(asked(null), false)
  const main = readFileSync('src/main/index.ts', 'utf8'); assert.match(main, /if \(!session\.channels\.invitable\(channelId\)\) throw/)
})
