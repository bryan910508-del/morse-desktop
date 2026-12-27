import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mounted, settle } from './mounted'

// The user's eyes (12-25), found by opening every row of the settings: «새 스토리» was the one window «Esc» did nothing in, not even with nothing made.
// It does what its «취소» does: closes, and asks first when something was made (tdesktop's own composer takes «Esc» for its «cancel» too).
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
page.morse = { onEvent: () => () => {}, readStoryComposerDraft: async () => ({}), saveStoryComposerDraft: async () => ({}) }

test('Esc in a new story: nothing made, it closes; something made, it asks, and Esc on the question keeps the story', async () => {
  const [{ showStoryComposer }, { controller, ui }] = await Promise.all([import('../../src/renderer/src/stories/story-composer'), import('../../src/renderer/src/app/ui')])
  const drawn = () => { const layer = ui().layers.at(-1)!; return layer.render(() => controller.closeLayer(layer.id)) }, open = () => { showStoryComposer('me'); return mounted(drawn()) }, top = () => { const box = drawn(); return mounted({ type: () => box, props: {} }) }
  const empty = open(); assert.equal(ui().layers.length, 1); controller.closeTopLayer(); await settle(); assert.equal(ui().layers.length, 0); empty.end()
  const made = open(); (made.all.find(each => each.props.maxLength === 2000)!.props.onChange as (value: string) => void)('여행')
  controller.closeTopLayer(); await settle(); assert.equal(ui().layers.length, 2); const asked = top(); assert.match(asked.text, /만들던 스토리를 버릴까요\?/); asked.end()
  controller.closeTopLayer(); await settle(); assert.equal(ui().layers.length, 1, 'the question alone went')
  controller.closeTopLayer(); await settle(); const again = top(); again.press('버리기'); await settle(); assert.equal(ui().layers.length, 0); again.end(); made.end()
})
