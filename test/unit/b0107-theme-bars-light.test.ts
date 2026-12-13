import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// Review 12-07 12:3x (the user on iOS: «입력 칸이 칠처럼 보인다»; iOS went the neutral way, TF4 8ceb3e58 for the light), three
// apps alike: (1) the compose bar is the mode's in every theme, as the title bar — no theme tint — and the «맨 아래로» button
// a neutral base with only its unread count in the accent; (3) marketing's words (contract §0 theme.chat.followGlobal ·
// sheetTitle). (2), the sunset glow's blend, waits for the user's look at iOS 1.0.29 (3) (review 12:3x — no change here).

test('TB-1 the compose bar and the down button are not painted with the theme; the unread count keeps the accent', () => {
  const css = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(css, /--theme-bar\b(?!-text)/, 'no theme glass anywhere')
  assert.doesNotMatch(css.replace(/:not\(\.top-bar, \.compose\)/g, ''), /\.compose\b|\.compose-send|\.compose-bar-text/, 'no theme rule reaches the compose bar')
  assert.match(css, /\.history-widget\[data-chat-picture\] > :not\(\.top-bar, \.compose\) \{[^}]*--accent: var\(--theme-accent\);/)
  assert.doesNotMatch(css, /\.history-down \{/)
  assert.match(css, /\.history-widget\[data-chat-picture\] \.history-down span \{ background: var\(--theme-accent\); color: var\(--theme-on-accent\) \}/)
})

test('TB-3 the room theme words are marketing\'s', () => {
  const words = { en: ['App theme', 'Theme for this chat'], ru: ['Общая тема', 'Тема этого чата'] } as const
  for (const [lang, [follow, title]] of Object.entries(words)) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8'))
    assert.equal(table['전체 테마 따름'], follow, lang); assert.equal(table['이 대화 테마'], title, lang)
  }
  assert.match(readFileSync('src/renderer/src/boxes/chat-background-box.tsx', 'utf8'), /\{chatId && <div className="section-label">\{tr\('이 대화 테마'\)\}<\/div>\}/)
})
