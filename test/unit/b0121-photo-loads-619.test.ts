import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PhotoPreviews } from '../../src/main/media/photo-previews'
import type { MediaResource } from '../../src/main/media/media-document'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import { bubbleSlack, coverEdge, pickPhotoSize, type PhotoSizeFacts } from '../../src/shared/photo-sizes'
import { nextPhotoLoad, photoLoadAsks, photoLoadStart } from '../../src/renderer/src/history/photo-load'
import { onScaleChange } from '../../src/renderer/src/app/screen-scale'

// #619 S3 · S4 · S5 (reports/desktop/2026-12-23-media-sweep-619.md): a photo that stayed blurred because its message changed under it, that took
// the whole original where the server's copy would do (or nothing, when the original was over the limit), or that stayed soft on a sharper screen.
const png = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.alloc(92, 7)])
const credentials = (): ReadCredentials => ({ signal: new AbortController().signal, authorize: async () => ({ idToken: 'token', appCheckToken: 'check' }) }) as unknown as ReadCredentials
const now = Date.UTC(2026, 11, 23, 12), path = 'chat_media/chat1/m1.jpg'
const photo = (over: { path?: string; size?: number } = {}): MediaResource => ({ path: over.path ?? path, photo: { longEdge: 1920, createdAt: now - 60_000 },
  summary: { index: 0, kind: 'image', name: '사진', available: true, blind: false, ...(over.size === undefined ? {} : { size: over.size }) } })
const ask = (version: string, fit = 1200) => ({ requestId: 'r1', messageId: 'm1', version, index: 0, fit })
const sizing = { since: async () => now - 86_400_000, now: () => now }
async function answering(answer: (name: string) => Response, run: (asked: string[]) => Promise<void>): Promise<void> {
  const net = globalThis.fetch, asked: string[] = []
  globalThis.fetch = (async (input: string | URL) => { const name = decodeURIComponent(String(input).split('/o/')[1]!.split('?')[0]!); asked.push(name); return answer(name) }) as typeof fetch
  try { await run(asked) } finally { globalThis.fetch = net }
}
const whole = (length = png.length) => new Response(new Uint8Array(png), { status: 200, headers: { 'content-length': String(length) } })

test('#619 S3: a photo on its way goes on when its message gets a reaction; one whose picture changed does not', async () => {
  for (const [name, next, drawn] of [['a reaction', path, true], ['another picture', 'chat_media/chat1/other.jpg', false]] as const) {
    let version = '1:0', send = (): void => {}
    await answering(() => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(png.subarray(0, 20))); send = () => { c.enqueue(new Uint8Array(png.subarray(20))); c.close() } } }), { status: 200 }), async () => {
      const previews = new PhotoPreviews(credentials(), (_chat, request) => request.version === version ? photo({ path: version === '1:0' ? path : next }) : null, null, null, () => version)
      const coming = previews.load('chat1', ask('1:0')); await new Promise(done => setTimeout(done, 5))
      version = '2:0'; send()
      assert.equal(Boolean(await coming), drawn, name)
      previews.close()
    })
  }
})

test('#619 S3: «no picture» said of a message before it changed is asked again; one the person stopped stays stopped', () => {
  const held = nextPhotoLoad(photoLoadStart, 'answered-none')
  assert.equal(photoLoadAsks(held), false); assert.equal(photoLoadAsks(nextPhotoLoad(held, 'message-moved')), true)
  const waiting = nextPhotoLoad(photoLoadStart, 'line-dropped')
  assert.equal(photoLoadAsks(waiting), false); assert.equal(photoLoadAsks(nextPhotoLoad(waiting, 'message-moved')), true, 'a shared forward, once the server has it')
  const stopped = nextPhotoLoad(photoLoadStart, 'pressed-cancel')
  assert.equal(nextPhotoLoad(stopped, 'message-moved'), stopped); assert.equal(nextPhotoLoad(photoLoadStart, 'message-moved'), photoLoadStart, 'a tile just drawn draws once')
  const bubble = readFileSync('src/renderer/src/history/message.tsx', 'utf8'), session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(bubble, /useEffect\(\(\) => step\('message-moved'\), \[message\.version\]\)/)
  assert.match(session, /if \(request\.version === localMediaVersion && !this\.mediaResourceFor\(chatId, request\)\) throw new PreviewInterrupted/)
})

test('#619 S4: a phone\'s portrait in a bubble takes the server\'s copy; the channel feed keeps its own rule', () => {
  const need = coverEdge(315, 420, 3 / 4, 2), facts = (over: Partial<PhotoSizeFacts>): PhotoSizeFacts => ({ path, need, longEdge: 1920, createdAt: now - 60_000, since: now - 86_400_000, now, ...over })
  assert.equal(need, 840)
  assert.equal(pickPhotoSize(facts({ bubble: true })), 'x'); assert.equal(pickPhotoSize(facts({})), null)
  assert.equal(pickPhotoSize(facts({ bubble: true, need: Math.floor(800 * bubbleSlack) + 1 })), null, 'no further than a little')
  assert.doesNotMatch(readFileSync('src/main/accounts/channel-post-pictures.ts', 'utf8'), /bubble: true/)
})

test('#619 S4: an original over the limit is drawn from the server\'s copy, when there is one', async () => {
  const limit = 1024 * 1024
  // The message says the size; the answer says it; there is no copy.
  await answering(() => whole(), async asked => {
    const previews = new PhotoPreviews(credentials(), () => photo({ size: 5 * limit }), null, sizing)
    assert.ok(await previews.load('chat1', ask('1:0'), limit)); assert.deepEqual(asked, ['chat_media/chat1/m1@x.jpg'], 'the original is not asked for'); previews.close()
  })
  await answering(name => name.includes('@') ? whole() : whole(5 * limit), async asked => {
    const previews = new PhotoPreviews(credentials(), () => photo(), null, sizing)
    assert.ok(await previews.load('chat1', ask('1:0'), limit)); assert.deepEqual(asked, [path, 'chat_media/chat1/m1@x.jpg']); previews.close()
  })
  await answering(() => new Response(null, { status: 404 }), async asked => {
    const previews = new PhotoPreviews(credentials(), () => photo({ size: 5 * limit }), null, sizing)
    assert.equal(await previews.load('chat1', ask('1:0'), limit), null); assert.deepEqual(asked, ['chat_media/chat1/m1@x.jpg'], 'once'); previews.close()
  })
  // Automatic download off still asks nothing.
  await answering(() => whole(), async asked => {
    const previews = new PhotoPreviews(credentials(), () => photo({ size: 5 * limit }), null, sizing)
    assert.equal(await previews.load('chat1', ask('1:0'), 0), null); assert.deepEqual(asked, []); previews.close()
  })
})

test('#619 S4: the setting that says which photos have copies is read again after a failed read', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), body = session.slice(session.indexOf('private photoSizesSince()'), session.indexOf('discardDirectDraft(chatId'))
  assert.match(body, /\.catch\(\(\) => \{ this\.photoSizesRead = null; return null \}\)/)
})

test('#619 S5: a move to a screen of another scale is heard each time, until nobody listens', () => {
  const kept = { matchMedia: globalThis.matchMedia, window: globalThis.window }, listeners = new Map<string, Set<() => void>>()
  const screen = { devicePixelRatio: 1 }
  Object.assign(globalThis, { window: screen, matchMedia: (text: string) => { const of = listeners.get(text) ?? new Set(); listeners.set(text, of); return { addEventListener: (_: string, each: () => void) => of.add(each), removeEventListener: (_: string, each: () => void) => of.delete(each) } } })
  const move = (scale: number): void => { const before = `(resolution: ${screen.devicePixelRatio}dppx)`; screen.devicePixelRatio = scale; for (const each of [...listeners.get(before) ?? []]) each() }
  try {
    let heard = 0; const stop = onScaleChange(() => heard++)
    move(2); move(1); assert.equal(heard, 2)
    stop(); move(2); assert.equal(heard, 2); assert.deepEqual([...listeners.values()].map(of => of.size), [0, 0])
  } finally { Object.assign(globalThis, kept) }
  const bubble = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(bubble, /const grown = new ResizeObserver\(look\), stop = onScaleChange\(look\)/)
  assert.match(bubble, /if \(!drawnFit\.current \|\| fit <= drawnFit\.current \* bubbleSlack\) return/)
})
