import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pageAfterMove } from '../../src/renderer/src/channels/channel-post-media-step'
import { closestPiece, heldPiece, pieceMoved } from '../../src/renderer/src/channels/piece-order'

// #609, #1205 (the user 12-24): the pictures and videos of a new post are put in another order by dragging one onto another, whose place it takes, as on
// both phones (iOS ChannelPostComposeView dropDestination: remove, insert at its index; Android ChannelPostMediaOrder.move).
const items = ['a', 'b', 'c', 'd'].map(id => ({ id })), ids = (list: { id: string }[] | null): string | undefined => list?.map(item => item.id).join('')
const places = [{ id: 'a', left: 0, top: 0, width: 200, height: 300 }, { id: 'b', left: 204, top: 0, width: 100, height: 98 }, { id: 'c', left: 204, top: 102, width: 100, height: 198 }]
test('one takes the other\'s place, and those between step aside; nothing moves onto itself or for one that is gone', () => {
  assert.equal(ids(pieceMoved(items, 'a', 'c')), 'bcad'); assert.equal(ids(pieceMoved(items, 'd', 'a')), 'dabc')
  assert.equal(pieceMoved(items, 'b', 'b'), null); assert.equal(pieceMoved(items, 'x', 'a'), null); assert.equal(pieceMoved(items, 'a', 'x'), null); assert.equal(ids(items), 'abcd')
})
test('it goes to the one it is over, or else the nearest', () => {
  assert.equal(closestPiece(places, 250, 50), 'b'); assert.equal(closestPiece(places, 250, 101), 'c'); assert.equal(closestPiece(places, 900, 290), 'c'); assert.equal(closestPiece(places, -50, -50), 'a'); assert.equal(closestPiece([], 1, 1), null)
})
test('held, it is small under the pointer and stays where the pieces are', () => {
  const press = { x: 100, y: 150 }, held = heldPiece(places, 'a', press, 150, -100)!, scale = 140 / 300
  assert.deepEqual([held.scale, held.originX, held.originY], [scale, 100, 150]); assert.deepEqual([held.x, held.y], [150, -80], 'its top at theirs')
  assert.equal(heldPiece(places, 'a', press, 900, 0)!.x, 304 - (100 - 100 * scale) - 200 * scale); assert.equal(heldPiece(places, 'gone', press, 1, 1), null)
})
test('the step goes on showing the picture it shows', () => {
  for (const [from, to] of [[0, 2], [3, 1], [1, 2]] as const) for (let page = 0; page < 4; page++) assert.equal(pieceMoved(items, items[from]!.id, items[to]!.id)![pageAfterMove(page, from, to)]!.id, items[page]!.id)
})
test('in both places, while nothing is read or on its way; what is sent is in the order shown', () => {
  const box = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8'), step = readFileSync('src/renderer/src/channels/channel-post-media-step.tsx', 'utf8')
  assert.match(box, /pickingRef\.current \|\| onItsWay\.current \? null : pieceMoved\(photosRef\.current, id, target\)/); assert.match(box, /usePieceOrder\(mosaic, mosaicScroll, loaded && !sending && !picking && photos\.length > 1, movePhoto\)/)
  assert.match(box, /items = photosRef\.current\n[\s\S]{0,1600}items\.map\(photo => photo\.kind === 'image' \? photo\.bytes/); assert.match(step, /usePieceOrder\(strip, strip, !state\.picking && state\.items\.length > 1,/)
  assert.match(box, /className="post-box-tools" data-piece-tools/)
})
