import assert from 'node:assert/strict'
import test from 'node:test'
import { groupSkip, groupTileLeast, groupWidthMax, layoutMediaGroup } from '../../src/shared/grouped-layout'

// #1099: a wide photo, two long screenshots and a wide one: the third had a width under nothing and was not seen.
const shapes = [0.05, 0.1, 0.2, 0.33, 0.5, 0.75, 1, 1.3, 1.5, 2]
const lay = (...ratios: number[]) => layoutMediaGroup(ratios.map(ratio => ({ width: Math.round(1000 * ratio), height: 1000 })))

test('of four photos of any shape every one has its place, and together they fill the group', () => {
  for (const a of shapes) for (const b of shapes) for (const c of shapes) for (const d of shapes) {
    const tiles = lay(a, b, c, d), said = [a, b, c, d].join(' '), top = a > 1.2
    for (const tile of tiles) assert.ok(tile.width >= groupTileLeast && tile.height >= groupTileLeast, said)
    const three = tiles.slice(1).map(tile => top ? tile.width : tile.height)
    assert.equal(three[0]! + three[1]! + three[2]! + 2 * groupSkip, groupWidthMax, said)
    for (let at = 2; at < 4; at++) assert.equal(top ? tiles[at]!.x : tiles[at]!.y, (top ? tiles[at - 1]!.x + tiles[at - 1]!.width : tiles[at - 1]!.y + tiles[at - 1]!.height) + groupSkip, said)
  }
})

test('the one the review named, and ordinary photos as before', () => {
  assert.deepEqual(lay(1.5, 0.2, 0.2, 1.5).slice(1).map(tile => tile.width), [66, 58, 298])
  assert.deepEqual(lay(1.5, 0.75, 1, 1.5).slice(1).map(tile => tile.width), [100, 127, 195])
  assert.deepEqual(lay(0.75, 0.75, 1, 1.5).slice(1).map(tile => tile.height), [188, 141, 93])
})
