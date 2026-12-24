import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StillQueue } from '../../src/renderer/src/history/sticker-still'

// #369 §6-2 2: the older mp4 stickers of one's own packs, one at a time, each once while the app runs; a failure says nothing.
test('the window offers one at a time, each once', async () => {
  let now = 0, most = 0; const sent: string[] = []
  const queue = new StillQueue(async url => { now++; most = Math.max(most, now); await new Promise(r => setTimeout(r, 2)); now--; if (url.endsWith('/bad')) throw new Error('x'); return url.endsWith('/none') ? null : new Uint8Array(1) }, async (_set, id) => { sent.push(id) })
  for (const id of ['1', 'bad', 'none', '2', '1']) queue.offer('S', id)
  await queue.idle(); assert.equal(most, 1); assert.deepEqual(sent, ['1', '2'])
})
