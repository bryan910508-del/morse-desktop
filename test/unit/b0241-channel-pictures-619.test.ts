import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mock, test } from 'node:test'
import './no-line'
import { registerAutoDownload } from '../../src/main/accounts/auto-download-limits'
import { ChannelPostMediaSession } from '../../src/main/accounts/channel-post-media'
import { ChannelPostPictures } from '../../src/main/accounts/channel-post-pictures'
import { ChannelPosts } from '../../src/main/accounts/channel-posts'
import { type MediaCache, registerMediaCache } from '../../src/main/accounts/media-cache'
import { forgetImages } from '../../src/main/accounts/userpic-images'
import type { FirestoreReader, ReadCredentials, WatchEvents } from '../../src/main/network/firestore-rpc'
import { storageBucket } from '../../src/main/media/media-document'
import { documents, type FirestoreDocument } from '../../src/main/network/firestore-values'

// #619 S11 · S12 · S13 and #616 (the user 12-23: «풀 화면에서는 선명하지만 그 전까지는 다 뿌옇게»): a channel's pictures that stayed blurred
// because the channel was left while they came, because they lay past the first forty, or because a setting had once held them
// back. The pictures here come from the account's cache file, slow when told to be, so no test asks a network.
const png = Buffer.alloc(64, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 40]).copy(png)
const settle = () => new Promise(resolve => setTimeout(resolve, 10))
const path = (key: string) => `channel_posts/ch1/${key.replaceAll('/', '-')}.jpg`
function account(limit = 8 << 20) {
  const credentials = { signal: new AbortController().signal, authorize: async () => { throw new TypeError('fetch failed') } } as unknown as ReadCredentials
  const state = { limit, asked: [] as string[], gate: Promise.resolve() as Promise<unknown>, has: (_path: string) => true }
  registerAutoDownload(credentials, () => ({ user: state.limit, group: state.limit, channel: state.limit }))
  registerMediaCache(credentials, { read: async (each: string) => { state.asked.push(each); await state.gate; return state.has(each) ? Buffer.from(png) : null }, write: () => {} } as unknown as MediaCache)
  return { credentials, state }
}

test('#619 S11: a channel left while its pictures come fails none of them; opened again, every one comes', async () => {
  forgetImages()
  const { credentials, state } = account(), keys = Array.from({ length: 9 }, (_, i) => `ch1/p${i}/0`)
  let open = true, go = (): void => {}
  state.gate = new Promise<void>(done => { go = done })
  const pictures = new ChannelPostPictures(credentials, key => { if (!open) throw new Error('Channel closed'); return { path: path(key), video: false, postId: 'p', blur: '', width: 0, height: 0 } }, () => {}, '__channel-post-picture')
  pictures.setWanted(keys); await settle()
  assert.equal(state.asked.length, 4, 'four at once')
  open = false; go(); await settle()
  assert.equal(state.asked.length, 4, 'nothing more is begun for a channel that is not there')
  open = true; pictures.setWanted(keys); await settle(); await settle(); await settle()
  assert.deepEqual(keys.map(key => pictures.snapshot(key)?.status), keys.map(() => 'ready'))
  pictures.close()
})

test('#638: the channels tab left keeps the pictures it shows for its first frame; what was coming goes, and comes when it is opened again', async () => {
  forgetImages()
  const { credentials, state } = account(), keys = ['ch1/a/0', 'ch1/b/0']
  const pictures = new ChannelPostPictures(credentials, key => ({ path: path(key), video: false, postId: 'p', blur: '', width: 0, height: 0 }), () => {}, '__channel-home-image')
  pictures.setWanted([keys[0]!]); await settle(); let go = (): void => {}; state.gate = new Promise<void>(done => { go = done })
  pictures.setWanted(keys); await settle(); const shown = pictures.snapshot(keys[0]!)?.url; assert.equal(pictures.snapshot(keys[1]!)?.status, 'loading')
  pictures.rest(); assert.deepEqual([pictures.snapshot(keys[0]!)?.url, pictures.snapshot(keys[1]!)?.status === 'loading'], [shown, false])
  go(); await settle(); pictures.setWanted(keys); await settle(); assert.deepEqual(keys.map(key => pictures.snapshot(key)?.status), ['ready', 'ready']); pictures.close()
})

test('#616: automatic download off holds a picture under its arrow; the press gets it, and allowing more asks for the rest', async () => {
  forgetImages()
  const { credentials, state } = account(0), keys = ['ch1/a/0', 'ch1/b/0'], net = globalThis.fetch; let line = false
  state.has = () => line
  const pictures = new ChannelPostPictures(credentials, key => ({ path: path(key), video: false, postId: 'p', blur: '', width: 0, height: 0 }), () => {}, '__channel-post-picture')
  try {
    pictures.setWanted(keys); await settle()
    assert.deepEqual(keys.map(key => pictures.snapshot(key)?.status), ['held', 'held'])
    line = true; pictures.fetch(keys[0]!); assert.equal(pictures.snapshot(keys[0]!)?.status, 'loading', 'its ring at once')
    await settle(); assert.deepEqual(keys.map(key => pictures.snapshot(key)?.status), ['ready', 'held'], 'only the one pressed')
    state.limit = 8 << 20; pictures.allowedMore(); await settle(); assert.equal(pictures.snapshot(keys[1]!)?.status, 'ready', 'without leaving the channel')
    // A line that dropped: the arrow, and the server's next list asks again by itself.
    line = false; forgetImages(); pictures.setWanted(['ch1/c/0']); await settle(); await settle()
    assert.equal(pictures.snapshot('ch1/c/0')?.status, 'held')
    line = true; pictures.setWanted(['ch1/c/0']); await settle(); assert.equal(pictures.snapshot('ch1/c/0')?.status, 'ready')
  } finally { globalThis.fetch = net; pictures.close() }
})

const at = { seconds: '1790121600', nanos: 0 }, root = `${documents}/channels/ch1`
const channel = { name: root, updateTime: at, createTime: at, fields: { ownerId: { stringValue: 'me' }, name: { stringValue: '채널' } } } as unknown as FirestoreDocument
const post = (index: number, media: number): FirestoreDocument => { const id = `p${String(index).padStart(2, '0')}`; return { name: `${root}/posts/${id}`, updateTime: at, createTime: at, fields: { channelId: { stringValue: 'ch1' }, authorId: { stringValue: 'me' },
  text: { stringValue: id }, visibility: { stringValue: 'public' }, createdAt: { timestampValue: { seconds: String(1790121600 - index), nanos: 0 } }, likedBy: { arrayValue: { values: [] } }, likeCount: { integerValue: '0' }, commentCount: { integerValue: '0' },
  mediaKeys: { arrayValue: { values: Array.from({ length: media }, (_, i) => ({ stringValue: `gs://${storageBucket}/channel_posts/ch1/${id}-${i}.jpg` })) } } } } as unknown as FirestoreDocument }

test('#619 S12: the window says which posts are on screen, and theirs are read, however far down; an opened post has all of its own', async () => {
  forgetImages()
  const { credentials, state } = account(), watches: WatchEvents[] = []
  const reader = { watch: (_target: unknown, _signal: AbortSignal, events: WatchEvents) => { watches.push(events); return () => {} } } as unknown as FirestoreReader
  const posts = new ChannelPosts('me', credentials, () => ({ doc: channel, reader }), () => {})
  const list = new Map(Array.from({ length: 60 }, (_, i) => post(i, i === 50 ? 7 : 4)).map(doc => [doc.name, doc]))
  const show = () => { posts.open({ requestId: 'r1', channelId: 'ch1' }); watches.at(-1)!.snapshot(new Map([[root, channel]])); watches.at(-1)!.snapshot(list) }
  const status = (id: string) => posts.snapshot?.posts.find(each => each.id === id)?.media.map(item => item.picture?.status)
  show(); assert.equal(posts.snapshot?.status, 'ready'); await settle(); await settle(); await settle()
  assert.equal(status('p00')?.[0], 'ready'); assert.equal(status('p45')?.[0], 'idle'); assert.equal(state.asked.length, 12, 'one picture a tile, not four')
  posts.showPictures('another', [{ id: 'p45', all: false }]); assert.equal(status('p45')?.[0], 'idle', 'not this opening')
  posts.showPictures('r1', [{ id: 'p45', all: false }, { id: 'p46', all: false }]); await settle(); await settle()
  assert.deepEqual([status('p45')?.slice(0, 2), status('p46')?.[0]], [['ready', 'idle'], 'ready'])
  posts.showPictures('r1', [{ id: 'p50', all: true }]); await settle(); await settle()
  assert.deepEqual(status('p50'), Array(7).fill('ready')); assert.equal(status('p45')?.[0], 'ready', 'what was shown stays')
  // Left and opened again: nothing is left over, and what is on screen comes at once.
  posts.clear(); show(); assert.equal(status('p00')?.[0], 'ready')
  posts.clear()
  const source = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(source, /useShownPosts\(accountUid, requestId, scroller, Boolean\(posts\?\.length\), viewing\)/)
})

test('#619 S13: a picture open in the viewer stays until it is closed, not a minute', async () => {
  const { credentials } = account()
  mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const media = new ChannelPostMediaSession(credentials, () => path('ch1/a/0'), () => {})
    const request = { requestId: 'r1', channelId: 'ch1', postId: 'a', revision: 'x', index: 0, presentation: 'image' as const, selectionId: 's1' }
    await media.load(request); assert.equal(media.snapshot?.status, 'ready')
    mock.timers.tick(11 * 60_000); assert.equal(media.snapshot?.status, 'ready')
    const token = media.snapshot!.url!.split('/').at(-1)!; assert.equal(media.response(token, new Request(media.snapshot!.url!)).status, 200)
    media.dismiss('s1'); assert.equal(media.snapshot, null)
  } finally { mock.timers.reset() }
  // Taken away for another reason (the posts read anew under it), the viewer opens it once more by itself.
  assert.match(readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8'), /again\.current = index; setSelectionId\(crypto\.randomUUID\(\)\)/)
})

test('#616 · #620: a held photo draws the download arrow and its press gets it; a video draws a play mark, not a film strip', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8'), home = readFileSync('src/renderer/src/channels/channel-home.tsx', 'utf8')
  assert.match(section, /if \(held && item\) fetchPicture\(accountUid, channelId, post\.id, item\.index\); else onOpen\(\)/)
  assert.match(section, /if \(heldPicture\(item\.picture\)\) onFetch\(item\.index\); else onMedia\(item\.index\)/)
  assert.match(home, /if \(held\) void window\.morse\.fetchChannelPicture\(accountUid, 'home'/)
  for (const source of [section, home]) assert.doesNotMatch(source, /(?:channel-tile-play|channel-post-play|channel-home-post-video)">\s*<Film/)
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(main, /if \('autoDownload' in update\) for \(const session of accounts\.all\) \{ session\.channelHome\.images\.allowedMore\(\); session\.channels\.posts\.pictures\.allowedMore\(\); session\.postCards\.pictures\.allowedMore\(\) \}/)
  const tab = readFileSync('src/main/accounts/channel-home.ts', 'utf8'); assert.match(tab, /this\.visible = false\n    this\.images\.rest\(\)/)
})
