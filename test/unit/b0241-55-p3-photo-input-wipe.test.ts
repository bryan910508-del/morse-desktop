import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BackgroundPhotos } from '../../src/main/platform/background-photos'

// Release security pass 12-01 P3 (checklist 10, review 21:2x ③): a picture sent from the window for a group, channel,
// profile, contact or story (queue-*-photo, prepare-background-photo) is copied by BackgroundPhotos.prepare and the copy it
// was given — main's own, from IPC — stayed with the picture in it until collected. prepare zeroes it once it has its copy,
// whatever its checks said.
const jpeg = (): Uint8Array => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x05, 0x00, 0x00, 0x00,
  0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9])
const owner = { key: 'k', validate: () => {}, load: async () => null }

test('B-1 the picture given to prepare is zeroed once it is kept; what is kept is the picture', async () => {
  const photos = new BackgroundPhotos()
  const picked = await photos.pick(owner, async () => jpeg())
  assert.ok(picked)
  const input = jpeg()
  photos.prepare(picked!.id, input)
  assert.ok(input.every(byte => byte === 0), 'zeroed')
  assert.deepEqual([...photos.forSave(owner, picked!.id)!], [...jpeg()])
  photos.release(picked!.id)
})

test('B-2 refused (no such pick), the picture given is zeroed all the same', () => {
  const photos = new BackgroundPhotos(), input = jpeg()
  assert.throws(() => photos.prepare('00000000-0000-4000-8000-000000000000', input))
  assert.ok(input.every(byte => byte === 0))
})
