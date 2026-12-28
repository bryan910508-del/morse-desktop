import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { test } from 'node:test'

// Backlog #423 (contracts/secret-chat-look.md, decided by the user 12-19 18:10): a secret chat's name and lock are purple — #7C3AED on
// light, #A78BFA on dark, white on the chosen row — and the lock, 9 × 12 with a keyhole, stands right of the name in all three apps.
const read = (name: string): string => readFileSync(`src/renderer/src/${name}`, 'utf8')
const tokens = read('styles/tokens.css')
const block = (head: string): string => { const at = tokens.indexOf(head); assert.ok(at >= 0, head); return tokens.slice(at, tokens.indexOf('\n}', at)) }
const value = (head: string, name: string): string => { const found = block(head).match(new RegExp(`${name}: (#[0-9A-Fa-f]{6});`)); assert.ok(found, `${head} ${name}`); return found[1]!.toUpperCase() }
const light = (hex: string): number => { const [r, g, b] = [1, 3, 5].map(at => { const c = parseInt(hex.slice(at, at + 2), 16) / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4 }) as [number, number, number]; return .2126 * r + .7152 * g + .0722 * b }
const contrast = (a: string, b: string): number => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p) as [number, number]; return (x + .05) / (y + .05) }
const themes = [[':root, :root[data-theme=light] {', '#7C3AED'], [':root[data-theme=dark] {', '#A78BFA'], [':root[data-theme=black] {', '#A78BFA']] as const

test('the pair of purples, 4.5 on every ground a name stands on', () => {
  for (const [theme, colour] of themes) {
    assert.equal(value(theme, '--secret'), colour, theme)
    for (const ground of ['--window-bg', '--card', '--card-pressed', '--sheet']) assert.ok(contrast(colour, value(theme, ground)) >= 4.5, `${theme} on ${ground}: ${contrast(colour, value(theme, ground)).toFixed(2)}`)
  }
  assert.doesNotMatch(tokens, /8B5CF6|139 92 246/i)
  // The picture's ground keeps one purple: white letters stand on it in every theme.
  assert.match(read('styles/ui.css'), /\.avatar\.secret \{ background: #7C3AED \}/); assert.ok(contrast('#FFFFFF', '#7C3AED') >= 4.5)
})

test('the lock: our own drawing, 9 × 12 with a keyhole, read «비밀 대화»', async () => {
  const { SecretLock } = await import('../../src/renderer/src/ui/secret-lock')
  const drawn = renderToStaticMarkup(createElement(SecretLock, {}))
  assert.match(drawn, /viewBox="0 0 27 36"/); assert.match(drawn, /role="img" aria-label="비밀 대화"/); assert.match(drawn, /fill="currentColor"/); assert.match(drawn, /fill-rule="evenodd"/)
  assert.match(drawn, /M4 14\.5V9\.5a9\.5 9\.5 0 0 1 19 0v5h\.2/); assert.match(drawn, /M13\.5 19\.2a3\.1 3\.1 0 0 1 1\.5 5\.8v4\.2/)
  assert.match(read('styles/ui.css'), /\.secret-lock \{ flex: none; font-size: var\(--t-body\); width: \.6em; height: \.8em; color: var\(--secret\) \}/)
  assert.match(tokens, /--t-body: 15px/, '9 × 12 beside a name')
})

test('right of the name — the list (and its search), the open chat, its info — then the official mark; white on the chosen row', () => {
  const list = read('dialogs/dialogs-widget.tsx'), css = read('styles/dialogs.css')
  assert.match(list, /<span className=\{`dialog-row-name ellipsis\$\{secret \? ' secret' : ''\}`\}>\{dialog\.title\}<\/span>\}\n\s+\{secret && <SecretLock \/>\}\n\s+\{dialog\.official && /)
  assert.doesNotMatch(list, /<Lock size=\{13\}/); assert.doesNotMatch(css, /dialog-row-kind\.secret/)
  assert.match(css, /\.dialog-row-name\.secret \{ color: var\(--secret\) \}/)
  const chosen = css.match(/\.dialog-row\.active :is\(([^)]*)\) \{ color: #fff \}/)!; assert.ok(chosen[1]!.includes('.dialog-row-name') && chosen[1]!.includes('.secret-lock'))
  assert.ok(css.indexOf('.dialog-row-name.secret') < css.indexOf(chosen[0]), 'the chosen row wins')
  const history = read('history/history-widget.tsx')
  assert.match(history, /<strong className=\{`top-bar-name\$\{secret \? ' secret' : ''\}`\}>\{saved \? <SelfName name=\{title\} \/> : <span className="ellipsis">\{title\}<\/span>\}\{secret && <SecretLock \/>\}\{titleOfficial && /)
  assert.match(read('styles/window.css'), /\.top-bar-title \.top-bar-name\.secret \{ color: var\(--secret\) \}/)
  assert.match(read('info/info-panel.tsx'), /<h2 className=\{`selectable\$\{dialog\?\.kind === 'secret' \? ' secret' : ''\}`\}>\{dialog\?\.title \?\? pending\?\.displayName \?\? ''\}\{dialog\?\.kind === 'secret' && <SecretLock \/>\}\{peerOfficial && /)
})

// Review 12-20 06:4x ①: on a screen under 1.5 times the keyhole is a blurred T, so it is left out there, the lock the same size. The
// screen's own scale says which (a media query), so a window moved to another screen draws the other at once.
test('no keyhole on a screen under 1.5 times, and the stylesheet alone decides it', async () => {
  const { SecretLock } = await import('../../src/renderer/src/ui/secret-lock'), drawn = renderToStaticMarkup(createElement(SecretLock, {})), css = read('styles/ui.css')
  const [holed, plain] = ['holed', 'plain'].map(name => drawn.match(new RegExp(`<path class="${name}"[^>]* d="([^"]+)"`))?.[1]) as [string, string]
  assert.ok(holed && plain); assert.ok(holed.startsWith(plain), 'one body'); assert.match(holed.slice(plain.length), /^M13\.5 19\.2/, 'the keyhole apart')
  assert.match(css, /\.secret-lock \.plain \{ display: none \}\n@media \(resolution < 1\.5dppx\) \{ \.secret-lock \.holed \{ display: none \} \.secret-lock \.plain \{ display: inline \} \}/)
})
