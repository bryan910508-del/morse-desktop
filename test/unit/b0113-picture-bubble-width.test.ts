import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync('src/renderer/src/styles/history.css', 'utf8').replace(/\/\*[^]*?\*\//g, '')
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => [selector!.trim(), body!.trim()] as const)
const of = (selector: string): string => rules.filter(([name]) => name === selector).map(([, body]) => body).join('; ')

// The same conversation on the three apps (2026-12-27): a picture over words left 18 px empty on its right in a narrow chat, and up to 106 px under a long caption.
test('a picture over words is as wide as its bubble less the same edge on both sides', () => {
  const out = /margin: -4px -(\d+)px 4px/.exec(of('.media-grid'))
  assert.ok(out, 'the picture is drawn out over the padding on both sides')
  assert.equal(/max-width: calc\(100% \+ (\d+)px\)/.exec(of('.media-grid'))?.[1], String(2 * Number(out[1])))
  // Alone, with no padding to go over, it stays inside.
  assert.match(of('.bubble.media-only .media-grid, .bubble.bare .media-grid'), /max-width: 100%/)
})

test('words, a reply and reactions do not draw a picture’s bubble wider than the picture', () => {
  assert.match(of('.bubble:has(> .media-grid, > .bubble-media > .media-grid) > :not(.media-grid, .bubble-media, .bubble-meta)'), /^width: 0; min-width: max\(100%, \d+px\)$/)
  // #933: the hidden twin holds the height only when it breaks its lines where the seen words break theirs.
  assert.match(of('.bubble:has(> .media-grid) .bubble-twin'), /width: 100%; margin-left: 0/)
  const twin = rules.findIndex(([name]) => name === '.bubble-twin'), narrowed = rules.findIndex(([name]) => name === '.bubble:has(> .media-grid) .bubble-twin')
  assert.ok(twin >= 0 && narrowed > twin)
})
