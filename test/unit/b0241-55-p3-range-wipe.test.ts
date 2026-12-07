import assert from 'node:assert/strict'
import { test } from 'node:test'
import { grantedRange } from '../../src/main/network/granted-range'
import { storageRange } from '../../src/main/media/download-media'
import { storageBucket } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'

// Release security pass 12-01 P3 (checklist 10, review 21:2x ③): a range answer longer than asked is refused, but the
// pieces read before the refusal were left with their bytes (granted-range.ts and download-media.ts storageRange zeroed
// them on the way that succeeds only). Now they are zeroed whichever way the read ends.
const auth = { signal: new AbortController().signal, authorize: async () => ({ idToken: 'id', appCheckToken: 'check', expiresAt: Date.now() + 60000 }) } as unknown as ReadCredentials
const path = 'channel_videos/ch1/v1.mp4'
function tooLong(grant: boolean) {
  const original = globalThis.fetch
  globalThis.fetch = (async (input: string | URL) => {
    if (grant && String(input).includes('authorizeMorseMediaRead')) return new Response(JSON.stringify({ result: { ok: true, resourceURL: `gs://${storageBucket}/${path}` } }), { status: 200 })
    const body = new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(8).fill(7)); controller.enqueue(new Uint8Array(8).fill(7)); controller.close() } })
    return new Response(body, { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': 'bytes 0-9/100', 'x-goog-generation': '42', 'x-goog-meta-postId': 'p1', etag: 'e' } })
  }) as typeof fetch
  return () => { globalThis.fetch = original }
}
// The copies the read makes of the answer's pieces (Buffer.from of the 8 marked bytes; not the grant's JSON), to look at after it ends.
async function copiesDuring(run: () => Promise<unknown>): Promise<Buffer[]> {
  const from = Buffer.from, made: Buffer[] = []
  ;(Buffer as unknown as { from: typeof Buffer.from }).from = ((...args: Parameters<typeof Buffer.from>) => { const value = (from as (...a: unknown[]) => Buffer)(...args); if (args[0] instanceof Uint8Array && args[0].length === 8 && args[0].every(byte => byte === 7)) made.push(value); return value }) as typeof Buffer.from
  try { await assert.rejects(run()) } finally { (Buffer as unknown as { from: typeof Buffer.from }).from = from }
  return made
}

test('W-1 a granted range answer longer than asked leaves nothing of what it read', async () => {
  const restore = tooLong(true)
  try {
    const made = await copiesDuring(() => grantedRange(auth, path, { label: 'Channel media', custom: { postId: 'p1' }, contentTypes: ['video/mp4'] })(0, 9, new AbortController().signal))
    assert.ok(made.length >= 1, 'a piece was read')
    assert.ok(made.every(piece => piece.every(byte => byte === 0)), 'every piece zeroed')
  } finally { restore() }
})

test('W-2 a chat media range answer longer than asked leaves nothing of what it read', async () => {
  const restore = tooLong(false)
  try {
    const made = await copiesDuring(() => storageRange(auth, 'chat_media/c1/m1.mp4', [])(0, 9, new AbortController().signal))
    assert.ok(made.length >= 1, 'a piece was read')
    assert.ok(made.every(piece => piece.every(byte => byte === 0)), 'every piece zeroed')
  } finally { restore() }
})
