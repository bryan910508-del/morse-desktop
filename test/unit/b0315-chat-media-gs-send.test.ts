import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as share from '../../src/main/accounts/forward-media-share'
import { featureOn, featureSwitches } from '../../src/main/api/feature-switch'
import { storageBucket } from '../../src/main/media/media-document'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'

// #181 (review 12-04 17:3x, contracts/chat-media-token.md 끝 덧): a chat object goes named by gs:// only while
// chat_media_gs_send is on — app_config/chat_media_gs_send {enabled} for everyone, or featureAccess/state.chatMediaGsSend
// for an account (test accounts only); none, a failed read or not a bool is off. iOS 1.0.27 cannot read a gs:// chat photo.
// Two ways send one: a new attachment's address, and a forward's copies the server shares (gs:// objects). Off, a new
// attachment goes as a token link and a forward uploads the bytes again — forward_media_share on alone no longer does it.
const doc = (fields: Record<string, unknown>): FirestoreDocument => ({ name: 'x', fields } as unknown as FirestoreDocument)
const flag = (value: unknown) => typeof value === 'boolean' ? { booleanValue: value } : { stringValue: String(value) }
const names = featureSwitches as Record<string, string>
const on = (name: string, config: FirestoreDocument | null, access: FirestoreDocument | null) => featureOn(name as never, config, access)
type Read = () => Promise<boolean>
const gsCopies = (share as unknown as Record<string, unknown>).gsCopiesSwitch as ((forward: Read, gs: Read) => Read) | undefined

test('GS-1 the switch by the server\'s name: everyone or this account, a true bool only', () => {
  assert.equal(names.chat_media_gs_send, 'chatMediaGsSend')
  assert.equal(on('chat_media_gs_send', doc({ enabled: flag(true) }), null), true)
  assert.equal(on('chat_media_gs_send', null, doc({ chatMediaGsSend: flag(true) })), true)
  assert.equal(on('chat_media_gs_send', null, null), false)
  assert.equal(on('chat_media_gs_send', doc({ enabled: flag('true') }), null), false)
  assert.equal(on('chat_media_gs_send', null, doc({ forwardMediaShare: flag(true) })), false, 'forward_media_share on is not it')
})

test('GS-2 a new attachment: its address is chat_media_gs_send\'s — off a token link, on gs://', () => {
  assert.match(readFileSync('src/main/accounts/forward-media-share.ts', 'utf8'),
    /export function chatMediaGsSwitch\(auth: ReadCredentials, uid: string\): \(\) => Promise<boolean> \{ return switchReader\(auth, uid, 'chat_media_gs_send'\) \}/)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /newChatAutoDelete, async \(\) => await this\.chatMediaSwitch\(\) \? 'gs' : 'token'[,)]/)
})

test('GS-3 a forward\'s copies: only with chat_media_gs_send on — off, no share is asked and the bytes go up again', async () => {
  assert.equal(typeof gsCopies, 'function')
  const switches = (forward: boolean, gs: boolean) => gsCopies!(async () => forward, async () => gs)
  assert.equal(await switches(true, false)(), false, 'forward_media_share alone')
  assert.equal(await switches(false, true)(), false)
  assert.equal(await switches(false, false)(), false)
  assert.equal(await switches(true, true)(), true)
  assert.equal(await gsCopies!(async () => true, async () => { throw new Error('read failed') })().catch(() => false), false, 'a failed read is off')
  for (const [gs, asked] of [[false, 0], [true, 1]] as const) {
    let calls = 0
    const plan = new share.ForwardMediaShare({} as never, switches(true, gs), async () => {
      calls++; return { ok: true, shared: [{ messageId: 'm1', resourceURLs: [`gs://${storageBucket}/chat_media/fwd_a/b.jpg`] }] }
    }).plan('c1', ['c2'])
    const found = await plan.objects(['m1'], new AbortController().signal)
    assert.equal(calls, asked, `gs ${gs}: the server asked ${asked}`)
    assert.equal(found.get('c2')?.size ?? 0, asked, gs ? 'the copy names the gs:// object' : 'nothing shared: the bytes go up')
  }
})

test('GS-4 every share the account makes asks both', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.shareSwitchRead \?\?= gsCopiesSwitch\(forwardShareSwitch\(this\.credentials, this\.profile\.uid\), \(\) => this\.chatMediaSwitch\(\)\)/)
})
