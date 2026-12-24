import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PhotoPreviews } from '../../src/main/media/photo-previews'
import * as previewsModule from '../../src/main/media/photo-previews'
import type { MediaResource } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import * as photoLoad from '../../src/renderer/src/history/photo-load'
import type { PhotoLoad, PhotoLoadEvent } from '../../src/renderer/src/history/photo-load'

// #515 (user 12-21: «텔레그램은 보이는 사진이 자동으로 받아지는데 우리는 왜 눌러야 하나»): one dropped line and a photo waited for a press.
// tdesktop marks a file Failed only on an answered error (download_manager_mtproto.cpp partFailed); a dropped line goes on by itself.
void previewsModule
const { nextPhotoLoad, photoLoadAsks, photoLoadStart, photoLoadView } = photoLoad
const step = (state: PhotoLoad, ...events: string[]): PhotoLoad => events.reduce((value, event) => nextPhotoLoad(value, event as PhotoLoadEvent), state)
const bubble = (state: PhotoLoad) => photoLoadView(state, true, false, false)
const delay = (state: PhotoLoad): number | null => (photoLoad as { photoRetryDelay?(state: PhotoLoad): number | null }).photoRetryDelay!(state)
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(64, 1)])
const resource: MediaResource = { path: 'chat_media/c1/m1.png', summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false } }
const credentials = (): ReadCredentials => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) }) as unknown as ReadCredentials
const request = { requestId: 'r1', messageId: 'm1', version: '1:0', index: 0 }
type Answer = 'drop' | 'cut' | number
function server(answers: Answer[]) {
  const original = globalThis.fetch; let asked = 0
  globalThis.fetch = (async () => { const answer = answers[Math.min(asked++, answers.length - 1)]!
    if (answer === 'drop') throw new TypeError('fetch failed')
    if (answer === 'cut') return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(png.subarray(0, 20))); c.close() } }), { status: 200, headers: { 'content-length': String(png.length) } })
    return new Response(answer === 200 ? new Uint8Array(png) : 'no', { status: answer, headers: answer === 200 ? { 'content-length': String(png.length) } : {} }) }) as typeof fetch
  return { asked: () => asked, restore: () => { globalThis.fetch = original } }
}
// The tile's own loop (message.tsx MediaTile): ask while the state asks, take the answer, stop when it waits.
async function ask(previews: PhotoPreviews, state: PhotoLoad): Promise<{ state: PhotoLoad; url: string | null }> {
  if (!photoLoadAsks(state)) return { state, url: null }
  try { const url = await previews.load('c1', request); return { state: url ? state : step(state, 'answered-none'), url } }
  catch (error) { if ((error as Error).constructor.name !== 'PreviewInterrupted') throw error; return { state: step(state, 'line-dropped'), url: null } }
}

test('#515: the first answer is a dropped line, the line comes back, and the photo is drawn with no press', async () => {
  const net = server(['drop', 200]), previews = new PhotoPreviews(credentials(), () => resource)
  try {
    let now = await ask(previews, photoLoadStart)
    assert.deepEqual([now.url, bubble(now.state)], [null, { loading: true, cancels: true, fetches: false }], 'still loading — the ring, not the arrow')
    assert.equal((await ask(previews, now.state)).url, null); assert.equal(net.asked(), 1, 'not asked while it waits')
    now = await ask(previews, step(now.state, 'line-back'))
    assert.ok(now.url); assert.equal(net.asked(), 2)
    previews.close()
  } finally { net.restore() }
})

test('#515: a stopped body, 429 and 5xx are the line too; 403, 404 and what is no picture wait for a press and are not asked again', async () => {
  for (const answer of ['cut', 429, 503] as Answer[]) {
    const net = server([answer]), previews = new PhotoPreviews(credentials(), () => resource)
    try { assert.equal(bubble((await ask(previews, photoLoadStart)).state).fetches, false, String(answer)); previews.close() } finally { net.restore() }
  }
  for (const answer of [403, 404] as Answer[]) {
    const net = server([answer]), previews = new PhotoPreviews(credentials(), () => resource)
    try {
      const { state } = await ask(previews, photoLoadStart), asked = net.asked()
      assert.deepEqual(bubble(state), { loading: false, cancels: false, fetches: true }, String(answer)); assert.equal(delay(state), null)
      assert.equal(step(state, 'line-back'), state); assert.equal(step(state, 'retry'), state)
      await ask(previews, state); assert.equal(net.asked(), asked); previews.close()
    } finally { net.restore() }
  }
})

test('#515: a server copy whose line dropped is the line as well, not the end', async () => {
  const net = server(['drop']), old = 1_760_000_000_000
  const sized: MediaResource = { path: 'chat_media/c1/m1.jpg', summary: resource.summary, photo: { longEdge: 4000, createdAt: old } } as MediaResource
  const previews = new PhotoPreviews(credentials(), () => sized, null, { since: async () => old - 86_400_000, now: () => old + 60_000_000 })
  try { await assert.rejects(previews.load('c1', { ...request, fit: 300 }), { message: 'Preview interrupted' }); previews.close() } finally { net.restore() }
})

test('#515: it is asked again after 1, 2, 4, 15 and 30 s; then the arrow, and the line coming back asks once more', () => {
  let state = photoLoadStart
  for (const ms of [1000, 2000, 4000, 15000, 30000]) {
    state = step(state, 'line-dropped'); assert.equal(delay(state), ms); assert.equal(photoLoadAsks(state), false); assert.equal(bubble(state).cancels, true)
    state = step(state, 'retry'); assert.equal(photoLoadAsks(state), true)
  }
  state = step(state, 'line-dropped')
  assert.deepEqual([delay(state), bubble(state)], [null, { loading: false, cancels: false, fetches: true }])
  assert.deepEqual(step(state, 'line-back'), photoLoadStart)
})

test('#515: what the person stopped is not asked again; a press keeps being a press; a locked screen keeps its own way', () => {
  for (const state of [step(photoLoadStart, 'line-dropped', 'pressed-cancel'), step(photoLoadStart, 'pressed-cancel', 'line-dropped')]) {
    assert.equal(delay(state), null); assert.equal(photoLoadAsks(step(state, 'retry', 'line-back')), false); assert.equal(bubble(state).fetches, true)
  }
  const pressed = step(photoLoadStart, 'answered-none', 'pressed-download', 'line-dropped')
  assert.equal(bubble(pressed).cancels, true); assert.equal(step(pressed, 'line-back').asked, true, 'without the room\'s limit, as pressed')
  assert.equal(photoLoadAsks(step(photoLoadStart, 'line-dropped', 'refused', 'retry', 'line-back')), false)
  assert.equal(step(photoLoadStart, 'line-back'), photoLoadStart, 'nothing waited, so the tile is not drawn again')
})
