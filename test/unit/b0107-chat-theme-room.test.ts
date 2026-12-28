import assert from 'node:assert/strict'
import { test } from 'node:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { chatThemeVariables } from '../../src/shared/chat-themes'

// Chat themes ④ (user 12-06 21:4x, review 21:5x — 1-07; motion stays for a later version): the chat takes its theme —
// the picture behind the history (light or dark by the mode), the bubbles, words, links, accent, the bars and the date
// chip in the theme's colours (contract chat-themes-draft.md §0, tokens.json). Only the chat column takes them; the app
// around it keeps the mode's look (§10-2). «클래식» changes nothing. A chat with its own background keeps it (§8).

test('CR-1 a picture theme gives the chat its colours and picture for the mode; «클래식» gives none', () => {
  assert.equal(chatThemeVariables('classic', false), null); assert.equal(chatThemeVariables('classic', true), null)
  assert.deepEqual(chatThemeVariables('cloud', false), {
    '--theme-out': '#FFDFCB', '--theme-in': '#FFFCFA', '--theme-text': '#382A23', '--theme-weak': '#766358', '--theme-read': '#1F74DB' /* #997 */, '--theme-accent': '#DC4C15',
    '--theme-accent-text': '#C02F00', '--theme-on-accent': '#111214', '--theme-bar': 'rgba(255,246,241,.74)', '--theme-bar-text': '#382A23',
    '--theme-chip': 'rgba(64,46,37,.68)' /* #263 12-07 15:3x: tokens.json chip .68 */, '--chat-image': 'url(/themes/cloud-light.webp)'
  })
  const dark = chatThemeVariables('cloud', true)!
  assert.equal(dark['--theme-in'], 'rgb(30 34 39 / 0.9)', 'the dark received bubble at the contract\'s 90 %')
  assert.equal(dark['--chat-image'], 'url(/themes/cloud-dark.webp)')
})

test('CR-2 the window puts the theme on the root while it is in force and takes it off for «클래식»', () => {
  const main = readFileSync('src/renderer/src/main.tsx', 'utf8')
  assert.match(main, /const chatTheme = useDesktop\(snapshot => snapshot\?\.preferences\.chatTheme \?\? 'classic'\)/)
  assert.match(main, /const variables = chatThemeVariables\(chatTheme, root\.dataset\.theme !== 'light'\)/)
  assert.match(main, /if \(variables\) root\.dataset\.chatPicture = chatTheme; else delete root\.dataset\.chatPicture/)
  assert.match(main, /for \(const name of chatThemeVariableNames\) \{ if \(variables\) root\.style\.setProperty\(name, variables\[name\]!\); else root\.style\.removeProperty\(name\) \}/)
  assert.match(main, /import '\.\/styles\/chat-themes\.css'/)
})

test('CR-3 inside the chat column only: own bubble, words, links, accent fills with their icons, bars and the date chip', () => {
  const css = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8')
  assert.match(css, /\.history-widget\[data-chat-picture\] > :not\(\.top-bar, \.compose\) \{[^}]*--accent: var\(--theme-accent\);[^}]*--bubble-in: var\(--theme-in\);[^}]*--text: var\(--theme-text\);[^}]*--text-weak: var\(--theme-weak\)/)
  assert.match(css, /\.history-widget\[data-chat-picture\] \.history-message\.own \.bubble \{ background: var\(--theme-out\); color: var\(--theme-text\) \}/)
  assert.match(css, /\.history-widget\[data-chat-picture\] :is\(\.bubble-link, \.bubble-forward, \.bubble-quote strong\)[^{]*\{ color: var\(--theme-accent-text\) \}/)
  // Review 12-07 12:3x (b0107-theme-bars-light): the compose bar is the mode's — its send button keeps the mode's accent.
  assert.match(css, /\.voice-message-play[^{]*\{[^}]*color: var\(--theme-on-accent\)/)
  assert.match(css, /\.history-widget\[data-chat-picture\] \.service-pill \{ background: var\(--theme-chip\); color: #fff \}/)
  assert.doesNotMatch(css, /\.history-widget\[data-chat-picture\] \.compose \{/)
  // #259 (b259-room-theme): the column itself carries the theme — the room's, else the app's; nothing hangs on :root.
  assert.doesNotMatch(css, /:root\[data-chat-picture\]/, 'nothing outside the chat column')
})

test('CR-4 the picture lies where «테마 기본» is; a chat\'s own photo or colour stays; the colour presets are «클래식»\'s', () => {
  const background = readFileSync('src/renderer/src/history/background.tsx', 'utf8'), box = readFileSync('src/renderer/src/boxes/chat-background-box.tsx', 'utf8')
  assert.match(background, /theme: \{ color: 'var\(--window-bg\)', image: 'var\(--chat-image, none\)' \}/)
  assert.match(background, /backgroundSize: 'cover', backgroundPosition: 'center'/)
  // #259: in a room, the room's theme decides.
  assert.match(box, /const pictureTheme = \(chatId \? theme \?\? appTheme : appTheme\) !== 'classic'/)
  assert.match(box, /backgroundPresets\.filter\(preset => preset\.group === group && \(!pictureTheme \|\| preset\.id === 'theme'\)\)/)
})

test('CR-5 the eighteen pictures are in the app as WebP, all together under a megabyte', () => {
  let total = 0
  for (const id of ['cloud', 'dawn', 'dusk', 'aurora', 'aura', 'olive', 'stripes', 'swirl', 'drift']) for (const mode of ['light', 'dark']) {
    const path = `resources/brand/themes/${id}-${mode}.webp`
    assert.ok(existsSync(path), path)
    assert.equal(readFileSync(path).subarray(8, 12).toString('latin1'), 'WEBP')
    total += statSync(path).size
  }
  assert.ok(total < 1024 * 1024, `${total} bytes`)
})

// Review 12-06 22:0x 정함(권장): an accent fill never lies straight on the sky — on bare sky it is under 3:1 in four
// pictures (cloud light 2.95 · dark 2.32 · dusk light 2.79 · aura light 2.94); on the glass it is 3.43 or more
// (marketing out/cloud-themes/desktop/check.json accent_vs_bar, bad []). So what floats over the history — the
// «맨 아래로» button with its unread count — stands on the theme's glass too, its count's words in the icon colour.
test('CR-6 a floating accent is on glass: the scroll-down button is the theme\'s glass, its count the accent with its icon colour', () => {
  const css = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8')
  // Review 12-07 12:3x: the button is the mode's neutral base; only its count is the accent.
  assert.doesNotMatch(css, /\.history-down \{/)
  assert.match(css, /\.history-widget\[data-chat-picture\] \.history-down span \{ background: var\(--theme-accent\); color: var\(--theme-on-accent\) \}/)
  for (const id of ['cloud', 'dawn', 'dusk', 'aurora', 'aura', 'olive', 'stripes', 'swirl', 'drift']) for (const mode of ['light', 'dark']) {
    const bytes = readFileSync(`resources/brand/themes/${id}-${mode}.webp`)
    assert.equal(bytes.readUInt32LE(4) > 0, true)
    // VP8/VP8L/VP8X: the wide Desktop cut (2560 × 1600, review 12-06 22:0x) — read the canvas size from the header.
    const chunk = bytes.subarray(12, 16).toString('latin1')
    const [w, h] = chunk === 'VP8X' ? [1 + bytes.readUIntLE(24, 3), 1 + bytes.readUIntLE(27, 3)]
      : chunk === 'VP8 ' ? [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff]
      : [1 + (bytes.readUInt32LE(21) & 0x3fff), 1 + ((bytes.readUInt32LE(21) >> 14) & 0x3fff)]
    assert.deepEqual([w, h], [2560, 1600], `${id}-${mode}`)
  }
})
