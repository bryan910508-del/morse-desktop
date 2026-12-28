import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { differenceHash, luminanceGrid, patternCopy, patternPicture, patternSize } from '../../src/shared/pattern-background'

// The user's decision 12-06 18:2x and the review's 18:4x (나): a background once chosen from the removed «Morse 패턴» goes
// back to the default and its bytes are dropped — the device's when the app starts, a chat's when the account opens. It was
// saved as a copy of the person's own photo with no mark of where it came from, so it is known by what it is: exactly the
// size the background preparation gives that picture (473 × 1024, under maxBackgroundEdge 2560 — kept as it was) and a 64-bit
// difference hash (9 × 8 area means of (R+G+B)/3) within 8 bits of the picture's. Measured 12-06 18:5x on chat_bg_9.jpg
// (af21f07c): 0x3572ac5e6d6a6a35; re-encoded at JPEG 85 · 60 · 40 it moves 0 · 1 · 0 bits.

test('PR-1 a copy of the picture is known by its exact size and a hash within 8 bits; another photo is not', () => {
  assert.deepEqual([patternPicture.width, patternPicture.height, patternPicture.hash], [473, 1024, 0x3572ac5e6d6a6a35n])
  assert.equal(patternCopy(473, 1024, patternPicture.hash), true, 'the same picture')
  assert.equal(patternCopy(473, 1024, patternPicture.hash ^ 0xffn), true, '8 bits off — a re-encoding')
  assert.equal(patternCopy(473, 1024, patternPicture.hash ^ 0x1ffn), false, 'the same size, another picture')
  assert.equal(patternCopy(474, 1024, patternPicture.hash), false, 'another size')
  assert.equal(patternCopy(1024, 473, patternPicture.hash), false, 'turned')
  assert.equal(patternSize(473, 1024), true); assert.equal(patternSize(2560, 1440), false)
})

test('PR-2 the hash: area means of 9 × 8 cells, a bit where a cell is brighter than the one to its right', () => {
  const image = (width: number, height: number, value: (x: number) => number): Uint8Array => {
    const pixels = new Uint8Array(width * height * 4)
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const at = (y * width + x) * 4, v = value(x); pixels.set([v, v, v, 255], at) }
    return pixels
  }
  assert.equal(differenceHash(luminanceGrid(image(18, 16, x => x * 10), 18, 16)), 0n, 'brighter to the right: no bit')
  assert.equal(differenceHash(luminanceGrid(image(27, 8, x => 250 - x * 9), 27, 8)), 0xffffffffffffffffn, 'darker to the right: every bit')
  const grid = luminanceGrid(image(9, 8, x => (x === 0 ? 90 : 30)), 9, 8)
  assert.deepEqual([grid.length, grid[0], grid[1]], [72, 90, 30])
})

test('PR-3 the device background at start and the chats\' as the account opens', () => {
  const main = readFileSync('src/main/index.ts', 'utf8'), session = readFileSync('src/main/accounts/session.ts', 'utf8')
  const check = readFileSync('src/main/platform/pattern-background.ts', 'utf8')
  assert.match(main, /await settings\.load\(\)\n\s+settings\.onRead\([^\n]*\n\s+\/\/ [^\n]*\n\s+await resetPatternDeviceBackground\(settings\)\.catch\(\(\) => false\)/)
  assert.match(check, /if \(match\) await settings\.update\(\{ chatBackground: defaultChatBackground \}\)/)
  assert.match(check, /if \(!patternSize\(info\.width, info\.height\)\) return false/, 'only a picture of its size is decoded')
  assert.match(session, /void this\.resetPatternBackgrounds\(\)\.catch\(\(\) => \{\}\)/)
  assert.match(session, /edit: \{ operationId: randomUUID\(\), expectedVersion: row\.version, value: null \}/)
})
