import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-12 #9 (reports/desktop/2026-12-05-p2-gaps-12.md, overnight «더») @42f8a36d4: a public channel's link row offers its QR code
// beside the copy (info_profile_actions.cpp:1841-1854 → Ui::DefaultShowFillPeerQrBoxCallback). Here on the row's right button, with
// the copy (main's checked copy) — a press still copies.
test('G12F-1 the channel link row\'s right button: copy the link, its QR code', () => {
  const panel = readFileSync('src/renderer/src/channels/channel-info-panel.tsx', 'utf8')
  assert.match(panel, /label=\{tr\('링크 · 눌러서 복사'\)\} onClick=\{copyLink\} onMenu=\{event => \{ event\.preventDefault\(\); popupMenu\.open\(pointFor\(event, event\.currentTarget\), \[/)
  assert.match(panel, /\{ label: tr\('링크 복사'\), icon: <Copy size=\{18\} \/>, onSelect: copyLink \}/)
  assert.match(panel, /\{ label: tr\('QR 코드'\), icon: <QrCode size=\{18\} \/>, onSelect: \(\) => showLinkQrBox\(ready\.name, link, ready\.avatar\?\.status === 'ready' \? ready\.avatar\.url : null\) \}/)
  const box = readFileSync('src/renderer/src/boxes/profile-share-box.tsx', 'utf8')
  assert.match(box, /export function showLinkQrBox\(name: string, url: string, photo: string \| null(?:, kind: 'channel' \| 'group' = 'channel')?\): void \{/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['QR 코드로 채널을 열 수 있어요'], file)
  }
})
