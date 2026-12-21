import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { StickerLibrary } from '../../src/main/accounts/sticker-library'

// Review 12-14 05:06 D2 (reports/desktop/2026-12-14-ios1030-fails-parity/README.md): two faults the user met on iOS 1.0.30,
// looked for on Desktop. On the 1-07 line only ⑥ applies — its viewer has no resting bar (viewer-idle is the 3월 line's).
// ④ The viewer's «대화에서 보기» did nothing until the mouse moved: once the bar rested (1.1 s still) its buttons took no
// pointer, so the press fell through to the viewer and closed it. tdesktop hides its controls by opacity only and still
// finds the press by position (media_view_overlay_widget.cpp:8312-8392 updateOver, :3203-3218 hideControls, :3277-3283).
// ⑥ A sticker's bubble waited for the network: the send read the reference switch again (two documents, up to 15 s) and
// the sticker's registry entry before the row was drawn. tdesktop draws the local message first and sends after it
// (api/api_sending.cpp:284 addNewLocalMessage, then sendPreparedMessage).
const id = 'a'.repeat(64)
const never = { signal: new AbortController().signal, authorize: () => new Promise(() => {}) }
const legacy = { list: async () => [], read: async () => null, remove: async () => {}, clear: async () => {} }
function library(switchRead: { on: boolean; at: number } | null): StickerLibrary {
  const value = new StickerLibrary('me', never as never, async () => ({}), () => {}, () => false, legacy as never)
  ;(value as unknown as { switchRead: unknown }).switchRead = switchRead
  return value
}
async function within<T>(promise: Promise<T>): Promise<T | 'pending'> {
  let value: T | 'pending' = 'pending'
  void promise.then(result => { value = result })
  for (let turn = 0; turn < 20 && value === 'pending'; turn++) await new Promise(resolve => setImmediate(resolve))
  return value
}

test('⑥ a listed sticker goes at once by the switch last read, even an old read — the new read goes on behind', async () => {
  const stale = library({ on: true, at: Date.now() - 61_000 })
  const route = stale.route as unknown as (id: string, listed: boolean) => Promise<'reference' | 'bytes'>
  assert.equal(await within(route.call(stale, id, true)), 'reference', 'no wait for the server before the bubble')
  stale.close()
  const fresh = library({ on: true, at: Date.now() })
  assert.equal(await within((fresh.route as unknown as (id: string, listed: boolean) => Promise<string>).call(fresh, id, true)), 'reference',
    'a favourite or a recent names a registered copy: its entry is not read first')
  fresh.close()
})

test('⑥ with the switch off a sticker goes by its bytes without reading its registry entry', async () => {
  const off = library({ on: false, at: Date.now() })
  assert.equal(await within(off.route(id)), 'bytes')
  off.close()
})

test('⑥ wired: the lists\' stickers say they are listed, an entry read has its limit, and the switch is read when the library starts', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.equal((session.match(/this\.stickerLibrary\.route\(stickerId, true\)/g) ?? []).length, 2, 'sendSticker and sendInquirySticker')
  const source = readFileSync('src/main/accounts/sticker-library.ts', 'utf8')
  assert.match(source, /private start\(\): void \{[\s\S]{0,200}void this\.referenceSendOn\(\)/)
  // #479 ⑦: the route waits for nothing — no entry read is awaited before the row (it was bounded at 5 s).
  assert.doesNotMatch(source.slice(source.indexOf('async route('), source.indexOf('async route(') + 1200), /await /)
})

// #479 ⑦ (12-21, reports/desktop/2026-12-21-479-7-sticker-first.md): what still waited on 61 before the row was drawn — the
// first sticker before the switch was ever read, and a set's sticker whose registry entry was read first (up to 5 s).
// tdesktop draws first and settles the way after (api_sending.cpp:286-299 then :328-371; a refused file reference is sent
// again, :356-365) — here the refusal's B246 way sends the same message again by its bytes.
test('#479 ⑦ the first sticker before the switch was ever read goes at once by reference; the read goes on behind', async () => {
  const unread = library(null)
  assert.equal(await within((unread.route as unknown as (id: string, listed: boolean) => Promise<string>).call(unread, id, true)), 'reference',
    'no wait for the two switch documents before the bubble')
  unread.close()
})
test('#479 ⑦ a set\'s sticker whose entry is not known yet goes at once by reference; its entry is read behind', async () => {
  const on = library({ on: true, at: Date.now() })
  assert.equal(await within(on.route(id)), 'reference', 'no wait for the registry entry (up to 5 s) before the bubble')
  on.close()
})
