import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #510 (user, 0.241.61, dark): an album's photos not here, with no placeholder in the message, were holes in the bubble — black at
// 8 % on a dark ground, white at 16 % on a light one for a frameless picture of mine.
const tokens = readFileSync('src/renderer/src/styles/tokens.css', 'utf8'), history = readFileSync('src/renderer/src/styles/history.css', 'utf8')
const theme = (name: string): string => { const at = tokens.indexOf(`:root[data-theme=${name}] {`); return tokens.slice(at, tokens.indexOf('\n}', at)) }
const hex = (block: string, variable: string): number[] => { const m = new RegExp(`${variable}: #([0-9A-F]{6});`, 'i').exec(block); assert.ok(m, variable); return [0, 2, 4].map(at => parseInt(m[1]!.slice(at, at + 2), 16)) }
const light = (rgb: number[]): number => { const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4 }); return .2126 * r! + .7152 * g! + .0722 * b! }
const contrast = (a: number[], b: number[]): number => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x! + .05) / (y! + .05) }

test('#510: in every theme the empty place is a solid colour that stands off the window, with a line around it and a readable sign', () => {
  for (const name of ['light', 'dark', 'black']) {
    const block = theme(name), fill = hex(block, '--media-empty')
    assert.ok(contrast(fill, hex(block, '--window-bg')) >= 1.2, `${name} ${contrast(fill, hex(block, '--window-bg')).toFixed(2)}`)
    assert.ok(contrast(fill, hex(block, '--text-medium')) >= 4.5, `${name} sign ${contrast(fill, hex(block, '--text-medium')).toFixed(2)}`)
    assert.match(block, /--media-empty-line: rgb\(/)
  }
})

test('#510: one rule for every place — a bubble of either side, a card, the shared media grid — and none for a picture or a placeholder', () => {
  assert.match(history, /\.media-tile:not\(\.previewed\):not\(\.placeholder\) \{ background: var\(--media-empty\); box-shadow: inset 0 0 0 1px var\(--media-empty-line\); color: var\(--text-medium\) \}/)
  assert.doesNotMatch(history, /\.history-message\.own \.media-tile/, 'my side\'s see-through white is gone')
  assert.match(history, /\.media-grid:not\(:has\(\.previewed, \.placeholder\)\)::after \{[^}]*border-radius: inherit/)
  assert.match(history, /\.media-tile\.previewed \{ background: transparent \}/)
})
