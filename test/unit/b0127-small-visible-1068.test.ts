import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

// #1068 (the user, 12-27 13:54): reports/desktop/2026-12-27-small-visible.md ① – ⑩ · ⑫.
const root = join(process.cwd(), 'src'), read = (file: string): string => readFileSync(join(root, file), 'utf8')
const words = ['en', 'ru', 'ja'].map(lang => JSON.parse(read(`shared/i18n/${lang}.json`)) as Record<string, string>)

test('headings and rows stand in one line', () => {
  const info = read('renderer/src/styles/info.css')
  const heading = info.indexOf('.box .section-label { padding-inline: 22px }')
  assert.ok(heading > 0 && heading < info.indexOf(':is(.plain-headings, .folder-box, .auto-delete-box, .group-invite-box, .invite-box) .section-label { padding-inline: 0 }'), 'a box that keeps an edge of its own comes after')
  assert.match(info, /\.member-row \{[^}]*padding: 6px 20px;/)
  assert.match(info, /\.faq-question \{[^}]*padding: 10px 0;/)
  assert.match(info, /\.support-info \{[^}]*padding: 6px 0;/)
  assert.match(info, /\.support-chat \{[^}]*width: calc\(100% \+ 20px\); margin-inline: -10px; padding: 10px;/)
  assert.match(read('renderer/src/styles/notes.css'), /\.notes-widget \.section-label \{ padding: 10px 16px 6px \}/)
  assert.match(read('renderer/src/styles/dialogs.css'), /\.peer-row\.folder-pick-row \{ width: calc\(100% \+ 40px\); margin-inline: -20px \}/)
  for (const rule of ['.shared-media-text small', '.settings-radio span small', '.settings-language-text small']) assert.ok(new RegExp(`${rule.replaceAll('.', '\\.')} \\{[^}]*font-size: var\\(--t-caption\\)`).test(info), rule)
  assert.match(info, /\.group-invite-actions \{ display: flex; flex-wrap: wrap;/) // «Отозвать ссылку» in a narrow window
  assert.match(info, /\.button\.group-invite-copy \{ color: var\(--text\) \}/)
})

test('«앱 잠금» is one name everywhere, in four languages', () => {
  for (const file of ['main/index.ts', 'main/platform/app-lock.ts', 'main/platform/local-data-key.ts', 'renderer/src/settings/passcode-boxes.tsx', 'renderer/src/settings/settings-box.tsx', 'renderer/src/window/lock-screen.tsx'])
    assert.doesNotMatch(read(file), /로컬 암호/, file)
  for (const table of words) {
    assert.ok(!Object.keys(table).some(key => key.includes('로컬 암호')))
    assert.ok(!Object.values(table).some(value => /local passcode|окальн\S* код|ローカルパスコード/i.test(value)))
    for (const key of ['앱 잠금 끄기', '앱 잠금 암호를 입력하세요', '암호 다시 입력', '새 암호 다시 입력', '차단된 사용자가 없어요', '링크 취소']) assert.ok(table[key], key)
  }
  const boxes = read('renderer/src/settings/passcode-boxes.tsx')
  assert.match(boxes, /mode === 'create' \? tr\('암호 다시 입력'\) : tr\('새 암호 다시 입력'\)/)
  assert.match(read('renderer/src/boxes/group-invite-box.tsx'), /revoke\(link\) \}\}>\{tr\('링크 취소'\)\}/)
  assert.match(read('renderer/src/settings/security-boxes.tsx'), /tr\('차단된 사용자가 없어요'\)/)
})
