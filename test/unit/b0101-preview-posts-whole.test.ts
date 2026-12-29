import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// A channel's posts before joining stood in a grid no taller than 280 px. A post is cut at its round corners (overflow: hidden), so the grid took it for one that
// may be any height and pressed all of them into the 280: with twelve posts each was a strip of 18 px. The box itself scrolls (.box-content).
test('a channel preview gives every post its own height', () => {
  const css = readFileSync('src/renderer/src/styles/channels.css', 'utf8'), rule = (name: string): string => new RegExp(`^\\.${name} \\{([^}]*)\\}`, 'm').exec(css)![1]!
  assert.match(rule('channel-post'), /overflow: hidden/); assert.doesNotMatch(rule('channel-preview-posts'), /height|overflow/)
})
