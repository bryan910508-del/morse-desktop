import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Seen beside #510 (12-21), in the pictures of the chat themes and the shared media grid.
const css = (name: string): string => readFileSync(`src/renderer/src/styles/${name}.css`, 'utf8').replace(/\/\*[^]*?\*\//g, '')
const rules = (text: string): [string, string][] => [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(match => [match[1]!.trim(), match[2]!.trim()])

test('#512: in a chat theme the time over one\'s own picture keeps the white of its dark pill — the theme\'s weak colour is for a bubble\'s own time', () => {
  const themed = rules(css('chat-themes')).filter(([selector, body]) => /\.own\b.*\.bubble-meta$/.test(selector) && /color: var\(--theme-weak\)/.test(body))
  assert.equal(themed.length, 1)
  assert.match(themed[0]![0], /\.bubble:not\(\.info-over, \.round, \.emoji-only\) \.bubble-meta$/)
  const pill = rules(css('history')).filter(([selector]) => /^\.bubble\.(info-over|round) \.bubble-meta$/.test(selector))
  assert.equal(pill.length, 2)
  for (const [, body] of pill) assert.match(body, /background: rgb\(0 0 0 \/ \.45\); color: #fff/)
})

test('#513: a blurred placeholder ends at its own cell of the shared media grid', () => {
  const cell = rules(css('info')).find(([selector]) => selector === '.shared-media-grid .media-tile')
  assert.match(cell![1], /overflow: hidden/)
  assert.match(css('history'), /\.media-tile \.media-thumb \{[^}]*filter: blur\(10px\); transform: scale\(1\.1\)/, 'what runs over the edge')
})
