import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// #1014 (the user, 12-26 10:54): a button's ground did nothing, only its words did. Every screen was gone through with test/harness/every-screen.ts
// (`everyScreen.dead`); here, what a change could bring back unseen: a switch whose own words beside it are not pressed with it.
const files = (at: string): string[] => readdirSync(at, { withFileTypes: true }).flatMap(each => each.isDirectory() ? files(join(at, each.name)) : each.name.endsWith('.tsx') ? [join(at, each.name)] : [])

test('a switch stands in the label of its row, so its words turn it too', () => {
  let seen = 0
  for (const file of files('src/renderer/src')) {
    const code = readFileSync(file, 'utf8')
    for (const found of code.matchAll(/<Switch\b/g)) { seen++; const before = code.slice(0, found.index); assert.ok(before.lastIndexOf('<label') > before.lastIndexOf('</label>'), `${file}: ${code.slice(found.index, found.index + 80)}`) }
  }
  assert.ok(seen >= 14, String(seen))
})
