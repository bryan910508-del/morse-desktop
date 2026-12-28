import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classifyLink } from '../../src/shared/text-links'
import { groupInviteToken, readGroupInviteLink, readGroupInviteLinks } from '../../src/shared/group-invite'
import { stickerPackLinkURL } from '../../src/shared/sticker-pack-link'

// Backlog #180 on the 3월 line (overnight §Desktop 2): what only this line reads — a group's invite (#118) and a sticker pack's
// link — is read at morsemessenger.web.app too; these two stay on the first
// address until the phones' minimum versions take the new one (12-26 08:37). b0241-57-two-hosts.test.ts holds the rest.
const fresh = 'morsemessenger.web.app', first = 'talky-a38c3.web.app', token = 'A'.repeat(11) + 'b'.repeat(11), pack = 'C'.repeat(10) + 'd'.repeat(10)

test('TH-3 a group invite and a sticker pack at the new address open inside the app; a look-alike does not', () => {
  assert.deepEqual(classifyLink(`https://${fresh}/g/${token}`), { kind: 'groupInvite', url: `https://${first}/g/${token}`, token })
  assert.equal(groupInviteToken(`https://${fresh}/g/${token}`), token)
  assert.throws(() => groupInviteToken(`https://${fresh}.example.com/g/${token}`))
  assert.deepEqual(classifyLink(`https://${fresh}/addstickers/${pack}`), { kind: 'stickerSet', url: `https://${first}/addstickers/${pack}`, setId: pack })
  assert.equal(classifyLink(`https://${fresh}/addstickers/${pack}?x=1`).kind, 'stickerSet', 'a query after the key, as on the old address')
  assert.equal(classifyLink(`https://${fresh}/addstickers/${pack}#x`).kind, 'external', 'a fragment straight after the key is no pack link, as on the old address')
  assert.equal(classifyLink(`https://${fresh}x/addstickers/${pack}`).kind, 'external')
  assert.equal(groupInviteToken(`https://${first}/g/${token}`), token, 'the old address as before')
})

test('TH-5 the link the server gives for a group is taken at either address, for its own token only, and shown as given; a pack\'s stays', () => {
  const answer = (url: string) => ({ token, url, title: '친구들', createdAt: 1000, expiresAt: null, usageLimit: 0, usedCount: 0, revoked: false })
  for (const host of [first, fresh]) {
    const url = `https://${host}/g/${token}`
    assert.equal(readGroupInviteLink(answer(url)).url, url, host)
    assert.equal(readGroupInviteLinks({ links: [answer(url)] })[0]!.url, url, host)
  }
  for (const url of [`https://${fresh}/g/${'C'.repeat(22)}`, `https://${fresh}.example.com/g/${token}`, `http://${fresh}/g/${token}`, `https://${fresh}/g/${token}?x=1`, ''])
    assert.throws(() => readGroupInviteLink(answer(url)), url)
  assert.equal(stickerPackLinkURL('Cd'.repeat(10)), `https://${first}/addstickers/${'Cd'.repeat(10)}`)
})
