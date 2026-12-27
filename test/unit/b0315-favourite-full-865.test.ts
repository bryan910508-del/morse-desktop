import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import { favouritesFull, StickerLibrary } from '../../src/main/accounts/sticker-library'
import { controller } from '../../src/renderer/src/app/ui'
import { recentStickerMenu, tellFavourite } from '../../src/renderer/src/history/sticker-actions'
import { settle } from './mounted'

// #865 (marketing 12-24, screen texts 11): the server keeps five favourites, ten for a premium account, and lets the oldest go for a new one. The phones say so.
const id = (n: number): string => String(n).padStart(64, '0'), ids = (...list: number[]): string[] => list.map(id), entries = (...list: number[]): string[] => list.map(n => `${id(n)}.png`)

test('the list from before and the one answered say whether one left for the new one', () => {
  assert.equal(favouritesFull(ids(1, 2, 3, 4, 5), entries(6, 1, 2, 3, 4), id(6)), 5); assert.equal(favouritesFull(ids(...Array(10).keys()), entries(10, 0, 1, 2, 3, 4, 5, 6, 7, 8), id(10)), 10)
  assert.equal(favouritesFull(ids(1, 2, 3, 4), entries(6, 1, 2, 3, 4), id(6)), null, 'the fifth has room'); assert.equal(favouritesFull(ids(1, 2, 3, 4, 5), entries(5, 1, 2, 3, 4), id(5)), null, 'it was one already')
  assert.equal(favouritesFull(ids(1, 2, 3), entries(6, 1, 2), id(6)), null, 'another device took one out: not a limit'); assert.equal(favouritesFull(ids(...Array(10).keys()), entries(10, 0, 1, 2, 3), id(10)), 5, 'premium ended')
  assert.equal(favouritesFull(undefined, entries(6, 1, 2, 3, 4), id(6)), null, 'the list was not read yet'); assert.equal(favouritesFull(ids(1), undefined, id(6)), null)
})

test('each way of keeping one brings it to the window, which says it in place of «saved»', async () => {
  const calls: string[] = [], call = async (name: string, data: Record<string, unknown>) => { calls.push(name); return { ok: true, faved: data.unfave ? entries(1, 2) : [`${String(data.stickerId)}.png`, ...entries(1, 2, 3, 4)] } }
  const library = new StickerLibrary('me', { signal: new AbortController().signal } as never, call, () => {}, () => false, { list: async () => [], read: async () => null, remove: async () => {}, clear: async () => {} })
  Object.assign(library, { prefs: { faved: ids(1, 2, 3, 4, 5).map(each => ({ id: each, kind: 'png' })), recent: [] }, register: async () => ({ id: id(7), kind: 'png' }) })
  assert.equal(await library.fave({ id: id(6), kind: 'png' }), 5); assert.equal(await library.fave({ id: id(5), kind: 'png' }, true), null); assert.deepEqual(await library.faveBytes(new Uint8Array([1])), { id: id(7), kind: 'png', full: 5 })
  assert.deepEqual(calls, ['faveSticker', 'faveSticker', 'faveSticker']); library.close()
  const said: string[] = [], before = controller.toast; Object.assign(controller, { toast: (text: string) => { said.push(text) } })
  try {
    tellFavourite(null); tellFavourite(5); tellFavourite(null, '스티커를 저장했습니다.')
    let full: number | null = 10; (globalThis as unknown as { window: Record<string, unknown> }).window.morse = { faveSticker: async () => full }
    const press = async (): Promise<void> => { const entry = recentStickerMenu('me', { id: id(1), kind: 'png' } as never, () => {}, false).find(each => each && 'label' in each && each.label === '즐겨찾기에 추가') as { onSelect(): void }; entry.onSelect(); await settle() }
    await press(); full = null; await press()
  } finally { Object.assign(controller, { toast: before }) }
  const gone = (limit: number): string => `즐겨찾기는 최대 ${limit}개예요. 가장 오래된 것이 빠졌어요.`
  assert.deepEqual(said, ['즐겨찾기에 저장했어요', gone(5), '스티커를 저장했습니다.', gone(10), '즐겨찾기에 저장했어요'])
})
