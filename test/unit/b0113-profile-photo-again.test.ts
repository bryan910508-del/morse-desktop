import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import { mounted, settle, type Drawn, type Mounted } from './mounted'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { showPhotoViewer } from '../../src/renderer/src/ui/photo-viewer'

// The user's eyes (12-25; iOS 23:50:05 found the same on the phone): a person's past photo that could not be brought stood as «사진을 불러오지 못했습니다»
// with nothing to press, also after the line was back. The other two big views ask again by themselves and on a press.
let revision = 0
const link = (value: string): void => desktop.replace({ ...(desktop.value ?? { activeAccountUid: 'me', dialogs: [], preferences: {} }), link: value, revision: ++revision } as never)
const viewer = (show: (index: number) => Promise<unknown>, album: { accountUid: string; peerUid: string } | null = { accountUid: 'me', peerUid: 'peer' }): Mounted => {
  (globalThis as unknown as { window: Record<string, unknown> }).window.morse = new Proxy({ openProfilePhotos: async () => ({ count: 3, index: 0 }), closeProfilePhotos: async () => {}, showProfilePhoto: async (_: string, __: string, index: number) => show(index) } as Record<string, unknown>,
    { get: (all, key) => all[key as string] ?? (key === 'onEvent' ? () => () => {} : async () => null) })
  const was = controller.showLayer; let render: ((close: () => void) => unknown) | null = null
  controller.showLayer = ((draw: never) => { render = draw; return 'one' }) as never
  try { showPhotoViewer('photo-0', 'Person', album) } finally { controller.showLayer = was }
  return mounted((render!(() => {}) as Drawn).props.children)
}
const picture = (view: Mounted): unknown => view.all.find(each => typeof each.props.src === 'string')?.props.src

test('a past photo that could not be brought is asked for again on a press', async () => {
  link('ready'); let down = true; const asked: number[] = []
  const view = viewer(async index => { asked.push(index); if (down) return { count: 3, index: 0, why: 'failed' }; return { count: 3, index, url: `photo-${index}` } }); await settle()
  view.press('다음'); await settle(); assert.ok(view.text.includes('사진을 불러오지 못했어요.')); down = false; view.press('다시 시도'); await settle()
  assert.deepEqual([asked, picture(view), view.text.includes('2 / 3'), view.text.includes('못했습니다')], [[1, 1], 'photo-1', true, false]); view.end()
})

test('and by itself when the line is back, the same one', async () => {
  link('ready'); let down = false; const asked: number[] = []
  const view = viewer(async index => { asked.push(index); if (down) throw new Error('no line'); return { count: 3, index, url: `photo-${index}` } }); await settle()
  view.press('다음'); await settle(); down = true; link('connecting'); view.press('다음'); await settle(); assert.ok(view.find('다시 시도')); down = false; link('ready'); await settle()
  assert.deepEqual([asked, picture(view), view.text.includes('3 / 3')], [[1, 2, 2], 'photo-2', true]); view.end()
})

test('one that is gone says so and is not asked for again; a picture that would not draw is drawn anew', async () => {
  link('ready'); const asked: number[] = [], view = viewer(async index => { asked.push(index); return null }); await settle()
  view.press('다음'); await settle(); assert.ok(view.text.includes('더 이상 볼 수 없어요')); assert.throws(() => view.find('다시 시도')); link('connecting'); link('ready'); await settle(); assert.deepEqual(asked, [1]); view.end()
  const alone = viewer(async () => null, null); await settle(); (alone.all.find(each => each.props.src === 'photo-0')!.props.onError as () => void)(); assert.equal(picture(alone), undefined)
  alone.press('다시 시도'); assert.equal(picture(alone), 'photo-0'); alone.end()
})
