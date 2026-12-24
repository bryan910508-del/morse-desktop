import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// backlog #263 (review 12-07 13:4x ③, the iOS button audit's measure for Desktop — reports/ios/2026-12-07-button-glass-audit.md
// §3): small words reach 4.5 against what they stand on, in the classic look's three modes — the menu's «삭제» red (also on
// its hover), the date chip's white words, the compose field's placeholder and the search field's. The fills in red (a
// filled button, the recording dot, the error toast) keep today's red (--danger-fill).

const tokens = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
const block = (selector: string): string => { const at = tokens.indexOf(`${selector} {`); assert.ok(at >= 0, selector); return tokens.slice(at, tokens.indexOf('}', at)) }
const modes = { light: block(':root, :root[data-theme=light]'), dark: block(':root[data-theme=dark]'), black: block(':root[data-theme=black]') }
const value = (mode: keyof typeof modes, name: string): string => {
  const own = modes[mode].match(new RegExp(`${name}:\\s*([^;]+);`))?.[1] ?? tokens.slice(0, tokens.indexOf(':root, :root[data-theme=light]')).match(new RegExp(`${name}:\\s*([^;]+);`))?.[1]
  assert.ok(own, `${mode} ${name}`); return own!.trim()
}
type RGBA = [number, number, number, number]
const colour = (text: string): RGBA => {
  const hex = text.match(/^#([0-9a-f]{6})$/i)
  if (hex) return [0, 2, 4].map(i => parseInt(hex[1]!.slice(i, i + 2), 16)).concat(1) as RGBA
  const rgb = text.match(/^rgba?\((\d+)[ ,]+(\d+)[ ,]+(\d+)(?:\s*[/,]\s*([\d.]+))?\)$/)
  assert.ok(rgb, text); return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])]
}
const over = (top: RGBA, under: RGBA): RGBA => [0, 1, 2].map(i => top[i]! * top[3] + under[i]! * (1 - top[3])).concat(1) as RGBA
const luminance = (c: RGBA): number => 0.2126 * channel(c[0]) + 0.7152 * channel(c[1]) + 0.0722 * channel(c[2])
const channel = (v: number): number => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
const contrast = (a: RGBA, b: RGBA): number => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05) }

test('CT-1 the menu\'s «삭제» red is 4.5 on the menu and on its hover, in every mode; fills keep today\'s red', () => {
  for (const mode of ['light', 'dark', 'black'] as const) for (const under of ['--card', '--card-pressed']) {
    const ratio = contrast(colour(value(mode, '--danger')), colour(value(mode, under)))
    assert.ok(ratio >= 4.5, `${mode} --danger on ${under}: ${ratio.toFixed(2)}`)
  }
  assert.equal(value('light', '--danger-fill'), '#F04452')
  const base = readFileSync('src/renderer/src/styles/base.css', 'utf8'), history = readFileSync('src/renderer/src/styles/history.css', 'utf8'), ui = readFileSync('src/renderer/src/styles/ui.css', 'utf8')
  assert.match(base, /\.button\.danger\.filled \{ background: var\(--danger-fill\); color: #fff \}/)
  assert.match(history, /\.voice-record-dot \{[^}]*background: var\(--danger-fill\)/)
  assert.match(history, /\.compose-deferred-dot \{[^}]*background: var\(--danger-fill\)/)
  assert.match(ui, /\.toast\.error \{ background: color-mix\(in srgb, var\(--danger-fill\) 90%, #000\) \}/)
})

test('CT-2 the date chip\'s white words are 4.5 in the light mode, even over white', () => {
  const ui = readFileSync('src/renderer/src/styles/ui.css', 'utf8')
  const chip = ui.match(/:root\[data-theme=light\] \.service-pill \{ background: ([^}]+?) \}/)?.[1]
  assert.ok(chip)
  for (const under of [colour('#FFFFFF'), colour(value('light', '--window-bg'))]) {
    const ratio = contrast(colour('#FFFFFF'), over(colour(chip!), under))
    assert.ok(ratio >= 4.5, `chip ${ratio.toFixed(2)}`)
  }
})

test('CT-3 the placeholders are 4.5: the compose field\'s on its fill, the search field\'s on its pressed card', () => {
  for (const mode of ['light', 'dark', 'black'] as const) {
    const field = over(colour(value(mode, '--composer-fill')), colour(value(mode, '--card')))
    const compose = contrast(over(colour(value(mode, '--composer-placeholder')), field), field)
    assert.ok(compose >= 4.5, `${mode} compose placeholder ${compose.toFixed(2)}`)
    const search = contrast(colour(value(mode, '--search-placeholder')), colour(value(mode, '--card-pressed')))
    assert.ok(search >= 4.5, `${mode} search placeholder ${search.toFixed(2)}`)
  }
  assert.match(readFileSync('src/renderer/src/styles/base.css', 'utf8'), /\.search-field input::placeholder \{ color: var\(--search-placeholder\) \}/)
})
