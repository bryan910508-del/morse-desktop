import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-15 ★4 (reports/desktop/2026-12-06-p2-gaps-15.md, review 12-06 04:4x) @42f8a36d4: a group's live invite link offers its QR code
// beside its copy (edit_peer_invite_links.cpp:591-596 → InviteLinkQrBox), in the QR box the channel link uses (-63), with the group's
// name and photo and its own words.
test('G15A-1 a live invite link row has «QR»; the box names the group and says what the code does', () => {
  const box = readFileSync('src/renderer/src/boxes/group-invite-box.tsx', 'utf8')
  assert.match(box, /const group = useDesktop\(state => dialogById\(state, chatId\)\)/)
  assert.match(box, /<button type="button" className="button secondary" aria-label=\{tr\('QR 코드'\)\} title=\{tr\('QR 코드'\)\} onClick=\{\(\) => showLinkQrBox\(group\?\.title \?\? '', link\.url, group\?\.avatar\?\.status === 'ready' \? group\.avatar\.url : null, 'group'\)\}><QrCode size=\{16\} \/><\/button>/)
  const share = readFileSync('src/renderer/src/boxes/profile-share-box.tsx', 'utf8')
  assert.match(share, /export function showLinkQrBox\(name: string, url: string, photo: string \| null, kind: 'channel' \| 'group' = 'channel'\): void \{/)
  assert.match(share, /kind === 'group' \? tr\('QR 코드로 그룹에 들어올 수 있어요'\) : tr\('QR 코드로 채널을 열 수 있어요'\)/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['QR 코드로 그룹에 들어올 수 있어요'], file)
  }
})
