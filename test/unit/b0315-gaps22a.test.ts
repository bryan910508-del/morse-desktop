import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-22 ★4 (reports/desktop/2026-12-06-p2-gaps-22.md) @42f8a36d4: «스티커팩 제거» on the panel's strip took the set away at once,
// one slip and it was gone. tdesktop asks first — «Remove "{sticker_pack}"?» · «Remove» (StickersListWidget::removeSet →
// MakeConfirmRemoveSetBox, chat_helpers/stickers_list_widget.cpp:4062-4071 · :4130-4188; lang.strings:4842 · :4877).
test('G22A-1 removing a set from the panel asks first, naming it', () => {
  const actions = readFileSync('src/renderer/src/history/sticker-actions.tsx', 'utf8')
  assert.match(actions, /onSelect: \(\) => \{ void removePack\(accountUid, pack\) \}/)
  assert.match(actions, /if \(!await confirmBox\(\{ text: tr\('«\{0\}» 스티커팩을 제거할까요\?', \[pack\.title\]\), confirm: tr\('제거'\), danger: true \}\)\) return/)
  for (const locale of ['en', 'ru', 'ja']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${locale}.json`, 'utf8'))['«{0}» 스티커팩을 제거할까요?'], locale)
})
