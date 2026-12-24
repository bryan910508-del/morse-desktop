import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { StickerPacks } from '../../src/main/accounts/sticker-packs'
import { documents, type FirestoreDocument, type WireObject } from '../../src/main/network/firestore-values'
import { stickerPackFromDocument } from '../../src/main/network/sticker-pack-read'
import type { StickerPack, StickerPackItem } from '../../src/shared/sticker-packs'

// #369 §6 (contracts/sticker-outline-369-draft.md, review 12-21 01:1x): the server does not decode a video, so the app of a pack's owner sends the first
// frame of an mp4 sticker as a PNG — before the sticker when it is put in, and once for an older one that has no slot yet.
const me = 'owner1', setId = 'SET1'
const mp4 = (n: number): Buffer => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(40, n)])
const png = (width = 512, height = 512, size = 200): Buffer => { const b = Buffer.alloc(size); Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]).copy(b); b.write('IHDR', 12, 'latin1'); b.writeUInt32BE(width, 16); b.writeUInt32BE(height, 20); return b }
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex')
const text = (stringValue: string) => ({ stringValue })
const line = (id: string, kind = 'mp4') => ({ mapValue: { fields: { id: text(id), kind: text(kind), path: text(`sticker_sets/${setId}/${id}.${kind}`), emoji: text(''), bytes: { integerValue: '10' } } } })
const packDoc = (ids: [string, string?][], more: Record<string, WireObject> = {}, owner = me): FirestoreDocument => ({ name: `${documents}/stickerSets/${setId}`, updateTime: { seconds: '1', nanos: 0 },
  fields: { ownerUid: text(owner), ownerName: text('n'), title: text('t'), stickers: { arrayValue: { values: ids.map(([id, kind]) => line(id, kind)) } }, ...more } } as unknown as FirestoreDocument)
type Packs = StickerPacks & { addToPack(setId: string, raw: Uint8Array, still?: Uint8Array): Promise<StickerPack>; addStill(setId: string, itemId: string, still: Uint8Array): Promise<void> }
type Wanted = StickerPackItem & { needsStill?: true }

// Storage and Firestore as the app calls them, one list in the order they came.
async function rig(doc: FirestoreDocument, refuse: (path: string) => boolean, run: (packs: Packs, calls: string[], writes: WireObject[]) => Promise<void>): Promise<void> {
  const calls: string[] = [], writes: WireObject[] = [], real = globalThis.fetch
  globalThis.fetch = (async (url: string | URL, init: RequestInit = {}) => {
    const at = new URL(String(url)), name = at.searchParams.get('name')
    if (name) { if (refuse(name)) return new Response(null, { status: 403 }); calls.push(`${name} ${(JSON.parse(String(init.body)) as { contentType: string }).contentType}`); return new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': 'active', 'X-Goog-Upload-URL': 'https://firebasestorage.googleapis.com/up' } }) }
    return new Response('', { status: 200, headers: { 'X-Goog-Upload-Status': 'final' } })
  }) as typeof fetch
  const reader = { getDocument: async () => doc, query: async () => [], commitStickerPackWrites: async (all: WireObject[]) => { writes.push(...all); calls.push('document') } }
  const packs = new StickerPacks(me, { signal: new AbortController().signal, authorize: async () => ({ idToken: 'i', appCheckToken: 'a', expiresAt: Date.now() + 1e6 }) }, () => reader as never, () => {}, async () => Buffer.alloc(0)) as Packs
  try { await run(packs, calls, writes) } finally { packs.close(); globalThis.fetch = real }
}

test('putting an mp4 in: its first frame, then the sticker, then the pack\'s line', () => rig(packDoc([]), () => false, async (packs, calls) => {
  const raw = mp4(1), id = sha(raw); await packs.addToPack(setId, raw, png())
  assert.deepEqual(calls.slice(0, 3), [`sticker_sets/${setId}/${id}.still.png image/png`, `sticker_sets/${setId}/${id}.mp4 video/mp4`, 'document'])
}))
test('a first frame that cannot go up, or is no PNG of 512 and 2 MB, does not keep the sticker out', async () => {
  for (const [refuse, still] of [[(path: string) => path.endsWith('.still.png'), png()], [() => false, png(400, 300)], [() => false, png(512, 512, 2 * 1024 * 1024 + 1)], [() => false, Buffer.from('not a png')], [() => false, undefined]] as [(path: string) => boolean, Buffer | undefined][])
    await rig(packDoc([]), refuse, async (packs, calls) => { const raw = mp4(2), next = await packs.addToPack(setId, raw, still); assert.equal(next.items.length, 1); assert.deepEqual(calls.slice(0, 2), [`sticker_sets/${setId}/${sha(raw)}.mp4 video/mp4`, 'document']) })
})
test('only an mp4 takes one', () => rig(packDoc([]), () => false, async (packs, calls) => {
  const raw = Buffer.concat([png(), Buffer.from('x')]); await packs.addToPack(setId, raw, png()); assert.ok(calls.every(call => !call.includes('.still.png')), calls.join())
}))
test('the pack says which of its mp4 stickers still want one: no slot and no mark — an empty slot is an answer', () => {
  const [none, empty, marked, picture] = ['a', 'b', 'c', 'd'].map(c => c.repeat(64)) as [string, string, string, string]
  const map = (fields: Record<string, unknown>) => ({ mapValue: { fields } }) as unknown as WireObject
  const pack = stickerPackFromDocument(packDoc([[none], [empty], [marked], [picture, 'png']], { thumbs: map({ [empty]: { mapValue: { fields: {} } } }), stills: map({ [marked]: { booleanValue: true } }) }))!
  assert.deepEqual(pack.items.filter(item => (item as Wanted).needsStill).map(item => item.id), [none])
})
test('an older mp4 of one\'s own pack: the PNG, then that one mark and nothing else of the pack', async () => {
  const id = 'a'.repeat(64)
  await rig(packDoc([[id]]), () => false, async (packs, calls, writes) => {
    await packs.openPack(setId); calls.length = 0
    await packs.addStill(setId, id, png())
    assert.deepEqual(calls, [`sticker_sets/${setId}/${id}.still.png image/png`, 'document'])
    assert.deepEqual(writes, [{ update: { name: `${documents}/stickerSets/${setId}`, fields: { stills: { mapValue: { fields: { [id]: { booleanValue: true } } } } } }, updateMask: { fieldPaths: [`stills.\`${id}\``] }, currentDocument: { exists: true } }])
    await packs.addStill(setId, id, png()); assert.equal(calls.length, 2, 'once while the app runs')
  })
})
test('nothing goes up for another person\'s pack, for one that has its slot, or after a failure — and a failure marks nothing', async () => {
  const id = 'a'.repeat(64)
  for (const [doc, refuse] of [[packDoc([[id]], {}, 'someone'), () => false], [packDoc([[id]], { thumbs: { mapValue: { fields: { [id]: { mapValue: { fields: {} } } } } } as unknown as WireObject }), () => false], [packDoc([[id]]), () => true]] as [FirestoreDocument, () => boolean][])
    await rig(doc, refuse, async (packs, calls, writes) => { await packs.openPack(setId); calls.length = 0; await packs.addStill(setId, id, png()).catch(() => {}); assert.deepEqual(calls, []); assert.deepEqual(writes, []) })
})
