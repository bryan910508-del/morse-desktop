// The sizes of the app's text (styles/base.css --t-…) are sizes only: given to `font` the browser drops the line, and the text takes the size around it.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

test('no style gives a text size to «font», where it does nothing', () => {
  const folder = 'src/renderer/src/styles'
  for (const file of readdirSync(folder).filter(name => name.endsWith('.css'))) assert.doesNotMatch(readFileSync(`${folder}/${file}`, 'utf8'), /[{;]\s*font:\s*var\(--t-[a-z0-9]+\)\s*[;}]/, file)
})
