import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyLink, morseWebHost } from '../../src/shared/text-links'
import { groupInviteToken } from '../../src/shared/group-invite'

// Backlog #180 on the 3월 line (overnight §Desktop 2): what only this line reads — a group's invite (#118) and a sticker pack's
// link — is read at morsemessenger.web.app too; the links made stay on the old address. b0241-57-two-hosts.test.ts holds the rest.
const fresh = 'morsemessenger.web.app', token = 'A'.repeat(11) + 'b'.repeat(11), pack = 'C'.repeat(10) + 'd'.repeat(10)

test('TH-3 a group invite and a sticker pack at the new address open inside the app; a look-alike does not', () => {
  assert.deepEqual(classifyLink(`https://${fresh}/g/${token}`), { kind: 'groupInvite', url: `https://${morseWebHost}/g/${token}`, token })
  assert.equal(groupInviteToken(`https://${fresh}/g/${token}`), token)
  assert.throws(() => groupInviteToken(`https://${fresh}.example.com/g/${token}`))
  assert.deepEqual(classifyLink(`https://${fresh}/addstickers/${pack}`), { kind: 'stickerSet', url: `https://${morseWebHost}/addstickers/${pack}`, setId: pack })
  assert.equal(classifyLink(`https://${fresh}/addstickers/${pack}?x=1`).kind, 'stickerSet', 'a query after the key, as on the old address')
  assert.equal(classifyLink(`https://${fresh}/addstickers/${pack}#x`).kind, 'external', 'a fragment straight after the key is no pack link, as on the old address')
  assert.equal(classifyLink(`https://${fresh}x/addstickers/${pack}`).kind, 'external')
  assert.equal(groupInviteToken(`https://${morseWebHost}/g/${token}`), token, 'the old address as before')
})
