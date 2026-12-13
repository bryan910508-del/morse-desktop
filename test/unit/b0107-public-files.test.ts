import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join } from 'node:path'

// Found taking the 0.241.58 pictures (12-07 17:5x): the packaged app serves its own files (out/renderer, built from
// publicDir resources/brand) through morse://app only for listed extensions — .webp was not listed, so every chat theme
// picture, its thumbnail and the motion lights answered 404 in the built app (the dev server served them, so units and the
// smoke's list check could not see it). Every picture and font the app ships must be served, with its own type.
const files = (dir: string): string[] => readdirSync(dir).flatMap(name => { const path = join(dir, name); return statSync(path).isDirectory() ? files(path) : [path] })

test('PF-1 every picture and font in publicDir is served by morse://app with its type', () => {
  const main = readFileSync('src/main/index.ts', 'utf8')
  const allowed = main.match(/!\[([^\]]+)\]\.includes\(extname\(file\)\)/)?.[1]?.match(/'\.[a-z0-9]+'/g)?.map(item => item.slice(1, -1)) ?? []
  const mimeTable = main.slice(main.indexOf('const mime: Record<string, string> = {'), main.indexOf('}', main.indexOf('const mime: Record<string, string> = {')))
  const shipped = [...new Set(files('resources/brand').map(path => extname(path).toLowerCase()).filter(ext => !['.md', '.gitkeep', ''].includes(ext)))]
  assert.ok(shipped.includes('.webp'), 'the themes ship as webp')
  for (const ext of shipped) {
    assert.ok(allowed.includes(ext), `${ext} is not served (allowed: ${allowed.join(' ')})`)
    assert.match(mimeTable, new RegExp(`'\\${ext}': '`), `${ext} has no type`)
  }
  assert.match(mimeTable, /'\.webp': 'image\/webp'/)
})
