import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-12 #8 (reports/desktop/2026-12-05-p2-gaps-12.md, overnight «더») @42f8a36d4: another person's username row offers its id,
// its link and its QR code (info_profile_actions.cpp:1663-1673 copy username · copy link · :1748-1761 the QR button), as one's
// own does in Settings. Only where the id shows (a mutual contact's visible profile); a press still copies the id.
test('G12E-1 the Morse ID row\'s right button: copy the ID, copy the link, the QR code', () => {
  const panel = readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8')
  assert.match(panel, /export function InfoRow\(\{ icon, value, label, onClick, onMenu \}: \{ icon: ReactNode; value: ReactNode; label: string; onClick\?\(\): void; onMenu\?\(event: ReactMouseEvent<HTMLElement>\): void \}\)/)
  assert.match(panel, /label=\{tr\('Morse ID · 눌러서 복사'\)\} onClick=\{\(\) => \{ void copyId\(\) \}\} onMenu=\{event => \{ event\.preventDefault\(\); popupMenu\.open\(pointFor\(event, event\.currentTarget\), \[/)
  assert.match(panel, /\{ label: tr\('Morse ID 복사'\), icon: <AtSign size=\{18\} \/>, onSelect: \(\) => \{ void copyId\(\) \} \}/)
  assert.match(panel, /\{ label: tr\('링크 복사'\), icon: <Link2 size=\{18\} \/>, onSelect: \(\) => controller\.toast\(copyText\(profileShareURL\(profile\.userId\)\) \? tr\('복사 완료'\) : tr\('복사하지 못했습니다\.'\)\) \}/)
  assert.match(panel, /\{ label: tr\('QR 코드'\), icon: <QrCode size=\{18\} \/>, onSelect: \(\) => showProfileShareBox\(profile\.displayName, profile\.userId, coverUrl, false\) \}/)
  const box = readFileSync('src/renderer/src/boxes/profile-share-box.tsx', 'utf8')
  assert.match(box, /title=\{own \? tr\('내 프로필 공유'\) : tr\('프로필 공유'\)\}/)
  assert.match(box, /export function showProfileShareBox\(name: string, userId: string, photo: string \| null, own = true\): void \{/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const key of ['Morse ID 복사', '프로필 공유']) assert.ok(table[key], `${file}: ${key}`)
  }
})
