import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import './b384-dom-stub'
import { mounted, settle, type Drawn, type Mounted } from './mounted'
import { savePicture, savedPictureName } from '../../src/main/media/saved-picture'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { showPhotoViewer } from '../../src/renderer/src/ui/photo-viewer'

// #365: a profile's, a group's or a channel's photo on screen is saved and copied as a chat's photo is (tdesktop has one viewer for all of them).
const jpeg = new Uint8Array([255, 216, 255, 224, 0, 16, 1, 2, 3]), at = new Date(2026, 11, 26, 7, 5, 9)
test('it is saved whole, named by the time, beside a file of that name and never over it', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'morse-365-'))
  try {
    const name = savedPictureName(jpeg, at)!; assert.equal(name, '프로필 사진 2026-12-26 07.05.09.jpg')
    await writeFile(join(folder, name), 'mine'); let asked = 0
    const path = await savePicture(jpeg, async wanted => { assert.equal(wanted, name); return { path: join(folder, asked++ ? 'other.jpg' : name), exclusive: true } }, at)
    assert.equal(path, join(folder, 'other.jpg')); assert.deepEqual(new Uint8Array(await readFile(path!)), jpeg); assert.equal(await readFile(join(folder, name), 'utf8'), 'mine')
    assert.deepEqual((await readdir(folder)).sort(), ['other.jpg', name].sort(), 'nothing half-written stays')
  } finally { await rm(folder, { recursive: true, force: true }) }
})
test('no place chosen writes nothing; what is not a picture is not saved', async () => {
  assert.equal(await savePicture(jpeg, async () => null, at), null)
  for (const raw of [new Uint8Array(), new TextEncoder().encode('<html>'), 'text', null]) await assert.rejects(savePicture(raw, async () => { throw new Error('not asked') }, at), /저장하지 못했어요/)
})
test('the viewer saves the picture on screen by its button and by ⌘S, and has neither button while there is none', async () => {
  desktop.replace({ activeAccountUid: 'me', dialogs: [], preferences: {}, link: 'ready', platform: 'macOS', revision: 1 } as never)
  const saved: Uint8Array[] = [], said: string[] = []
  ;(globalThis as unknown as { window: Record<string, unknown> }).window.morse = new Proxy({ savePicture: async (bytes: Uint8Array) => { saved.push(bytes); return 'token' } }, { get: (all, key) => (all as Record<string, unknown>)[key as string] ?? (key === 'onEvent' ? () => () => {} : async () => null) })
  const was = { show: controller.showLayer, toast: controller.toast }; let render: ((close: () => void) => unknown) | null = null
  controller.showLayer = ((draw: never) => { render = draw; return 'one' }) as never; controller.toast = ((text: string) => { said.push(text) }) as never
  const url = `data:image/jpeg;base64,${Buffer.from(jpeg).toString('base64')}`; showPhotoViewer(url, 'Person')
  const view: Mounted = mounted((render!(() => {}) as Drawn).props.children)
  try {
    await settle(); view.press('저장'); await settle(); await new Promise(resolve => setTimeout(resolve, 20)); await settle()
    assert.deepEqual(saved, [jpeg]); assert.deepEqual(said, ['파일을 저장했어요.'])
    ;(globalThis as unknown as { window: Record<string, unknown> }).window.getSelection = () => null
    const root = view.all.find(each => each.props.role === 'dialog')!
    ;(root.props.onKeyDown as (event: object) => void)({ key: 's', code: 'KeyS', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, preventDefault: () => {}, stopPropagation: () => {} })
    await new Promise(resolve => setTimeout(resolve, 20)); await settle(); assert.equal(saved.length, 2)
    ;(view.all.find(each => each.props.src === url)!.props.onError as () => void)(); await settle(); assert.throws(() => view.find('저장')); assert.throws(() => view.find('복사'))
  } finally { view.end(); controller.showLayer = was.show; controller.toast = was.toast }
})
