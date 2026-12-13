import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { chatThemeName, chatThemeOrder, modeChoices } from '../../src/shared/chat-theme-choices'
import { chatThemeIds } from '../../src/shared/chat-themes'

// Chat themes ③ (user 12-06 21:4x, review 21:5x — 1-07): Settings › Chat settings chooses the theme from a strip of cards,
// a small picture and the name each (the three clouds first, «클래식» last), then the mode. tdesktop keeps the theme cards,
// the theme settings and the wallpaper in one «Chat Settings» page, in that order (settings_chat.cpp:2599-2620 ·
// :2721-2835 · :2013-2112 — structure only). «블랙» is «클래식»'s alone (a picture theme has a light and a dark picture).
// Names: contract chat-themes-draft.md §0 «테마 이름 — 네 말» (ko · en · ru on this line).

const names: Record<string, [string, string, string]> = {
  cloud: ['구름', 'Clouds', 'Облака'], dawn: ['새벽', 'Dawn', 'Рассвет'], dusk: ['보랏빛 노을', 'Violet Dusk', 'Сумерки'],
  aurora: ['오로라', 'Aurora', 'Сияние'], aura: ['오라', 'Aura', 'Аура'], olive: ['올리브', 'Olive', 'Олива'],
  stripes: ['수채 줄', 'Watercolor', 'Акварель'], swirl: ['소용돌이', 'Swirl', 'Вихрь'], drift: ['흐름', 'Drift', 'Течение'],
  classic: ['클래식', 'Classic', 'Классика']
}

test('CP-1 the strip: «클래식» first, then the clouds and the rest, every theme once, each by its contract name in three languages', () => {
  // User 12-06 22:4x «매우 마음에 든다» (contracts/chat-themes-decisions.md 22:2x · 22:4x): 클래식 → 구름 … 흐름.
  assert.deepEqual(chatThemeOrder, ['classic', 'cloud', 'dawn', 'dusk', 'aurora', 'aura', 'olive', 'stripes', 'swirl', 'drift'])
  assert.deepEqual([...chatThemeOrder].sort(), [...chatThemeIds].sort())
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')), ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8'))
  for (const id of chatThemeOrder) {
    const [ko, english, russian] = names[id]!
    assert.equal(chatThemeName(id), ko, id)
    assert.equal(en[ko], english, `en ${id}`); assert.equal(ru[ko], russian, `ru ${id}`)
  }
  assert.equal(en['모드'], 'Mode'); assert.equal(ru['모드'], 'Режим')
})

test('CP-2 the mode: «블랙» only with «클래식» — kept in sight while it is the one chosen', () => {
  assert.deepEqual(modeChoices('classic', 'system'), ['system', 'light', 'dark', 'black'])
  assert.deepEqual(modeChoices('cloud', 'light'), ['system', 'light', 'dark'])
  assert.deepEqual(modeChoices('dawn', 'black'), ['system', 'light', 'dark', 'black'], 'the one chosen is not hidden')
})

test('CP-3 each picture theme has a small light and dark picture for its card (WebP, a few KB), and where they came from is written', () => {
  for (const id of chatThemeOrder.filter(id => id !== 'classic')) {
    for (const mode of ['light', 'dark']) {
      const path = `resources/brand/themes/${id}-${mode}-thumb.webp`
      assert.ok(existsSync(path), path)
      const bytes = readFileSync(path)
      assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF'); assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP')
      assert.ok(statSync(path).size < 8 * 1024, `${path} small`)
    }
  }
  assert.match(readFileSync('resources/brand/themes/README.md', 'utf8'), /tools\/cloud-themes\.mjs/)
})

test('CP-4 Settings › Chat settings: the strip then the mode, where the four mode radios stood; a card says which is chosen', () => {
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), picker = readFileSync('src/renderer/src/settings/chat-theme-picker.tsx', 'utf8')
  assert.match(box, /<ChatThemePicker preferences=\{preferences\} onChoose=\{chatTheme => update\(\{ chatTheme \}\)\} \/>/)
  assert.match(box, /modeChoices\(preferences\.chatTheme, preferences\.theme\)\.map\(/)
  assert.doesNotMatch(box, /\{themes\.map\(theme =>/, 'the four fixed radios are gone')
  assert.match(picker, /aria-pressed=\{chosen === id\}/)
  // As decided 22:4x (CP-5): the cards show both modes; the preview above shows the chosen one in the mode in force.
  assert.match(picker, /`url\(\/themes\/\$\{chosen\}-\$\{dark \? 'dark' : 'light'\}-thumb\.webp\)`/)
})

// User 12-06 22:4x «매우 마음에 든다» — the picker as decided (contracts/chat-themes-decisions.md 22:2x · 22:4x): a preview
// above, the strip with each card half light and half dark, «지금 모습» under «클래식» (theme.caption.classic), the modes.
test('CP-5 the decided picker: a preview above the strip, each card half light and half dark, «지금 모습» under «클래식»', () => {
  const picker = readFileSync('src/renderer/src/settings/chat-theme-picker.tsx', 'utf8'), css = readFileSync('src/renderer/src/styles/info.css', 'utf8')
  assert.match(picker, /<div className="chat-theme-preview"/)
  assert.match(picker, /backgroundImage: `url\(\/themes\/\$\{id\}-light-thumb\.webp\), url\(\/themes\/\$\{id\}-dark-thumb\.webp\)`/)
  assert.match(css, /\.chat-theme-thumb \{[^}]*background-size: 50% 100%, 50% 100%[^}]*background-position: left, right/)
  assert.match(picker, /\{id === 'classic' && <span className="chat-theme-caption">\{tr\('지금 모습'\)\}<\/span>\}/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')), ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8'))
  assert.equal(en['지금 모습'], 'Current look'); assert.equal(ru['지금 모습'], 'Текущая')
})

// «클래식» stays as it is but for the fixes told to the user (decisions 22:2x): the small text (#240 — light #636E7D ·
// dark #86939B · black #7A848F, 4.5 on cards and sheets) and the dark modes' link on a received bubble #3397FF (4.81
// where #007AFF was 3.58). The light link stays the accent (the look kept, decided as an exception).
test('CP-6 the classic fixes: small text in each mode and the dark link', () => {
  const tokens = readFileSync('src/renderer/src/styles/tokens.css', 'utf8'), history = readFileSync('src/renderer/src/styles/history.css', 'utf8')
  for (const [mode, weak] of [['light', '#636E7D'], ['dark', '#86939B'], ['black', '#7A848F']] as const) {
    assert.match(tokens, new RegExp(`data-theme=${mode}\\][^}]*--text-weak: ${weak};`), mode)
    assert.match(tokens, new RegExp(`data-theme=${mode}\\][^}]*--link: ${mode === 'light' ? 'var\\(--accent\\)' : '#3397FF'};`), `${mode} link`)
  }
  assert.match(history, /\.bubble-link \{ color: var\(--link\);/)
})

test('CP-7 the decided order of the page: preview and strip, the modes, then the chat background (one\'s own photo)', () => {
  const box = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  const picker = box.indexOf('<ChatThemePicker'), modes = box.indexOf('modeChoices(preferences.chatTheme'), background = box.indexOf("label={tr('기본 채팅 배경')}")
  const folders = box.indexOf("label={tr('채팅 폴더')}")
  assert.ok(picker > 0 && picker < modes && modes < background && background < folders, `${picker} ${modes} ${background} ${folders}`)
})
