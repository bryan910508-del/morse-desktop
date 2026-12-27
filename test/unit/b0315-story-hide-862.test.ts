import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { mounted, settle, type Drawn } from './mounted'

// #862 (marketing 12-24, screen texts 25): who a story is hidden from could be chosen only once it was up, when those people had already been told of it.
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia

test('the story being made carries who it is hidden from, whichever way it is saved', async () => {
  const [{ showStoryComposer }, { controller }, { PeerPicker }] = await Promise.all([import('../../src/renderer/src/stories/story-composer'), import('../../src/renderer/src/app/ui'), import('../../src/renderer/src/boxes/peer-picker')])
  const layers: unknown[] = [], saved: { hiddenFrom: string[]; privacy: string }[] = []
  ;(controller as unknown as { showLayer(render: (close: () => void) => unknown): string }).showLayer = render => { layers.push(render(() => {})); return 'x' }
  page.morse = { onEvent: () => () => {}, readStoryComposerDraft: async () => ({}), pickStoryComposerPhoto: async () => null, pickStoryComposerVideo: async () => null,
    saveStoryComposerDraft: async (_uid: string, write: { draft: { hiddenFrom: string[]; privacy: string } | null; revision: string }) => { if (write.draft) saved.push(write.draft); return { revision: write.revision } } }
  showStoryComposer('me'); const composer = mounted(layers[0])
  composer.press('사진'); await settle(); assert.deepEqual(saved.at(-1)!.hiddenFrom, [], 'nobody, until chosen'); assert.ok(!composer.text.includes('명'))
  const picker = (shown: { all: Drawn[] }) => shown.all.find(each => each.type === PeerPicker)!.props as { selected: string[]; max: number; onToggle(uid: string): void }
  composer.press('숨길 사람'); const box = mounted(layers[1]); picker(box).onToggle('u2'); picker(box).onToggle('u3'); picker(box).onToggle('u2'); picker(box).onToggle('u4')
  assert.deepEqual(picker(box).selected, ['u3', 'u4']); assert.equal(picker(box).max, 1000); assert.match(composer.text, /숨길 사람2명/)
  composer.press('영상'); await settle(); assert.deepEqual(saved.at(-1), { caption: '', privacy: 'contacts', hiddenFrom: ['u3', 'u4'] })
  // Everyone may see it but them; opened again, they are still checked.
  composer.press('전체 공개'); composer.press('사진'); await settle(); assert.deepEqual(saved.at(-1), { caption: '', privacy: 'everyone', hiddenFrom: ['u3', 'u4'] })
  composer.press('숨길 사람'); const again = mounted(layers[2]); assert.deepEqual(picker(again).selected, ['u3', 'u4']); picker(again).onToggle('u3'); picker(again).onToggle('u4'); assert.ok(!composer.text.includes('명'))
  box.end(); again.end(); composer.end()
})

test('it goes up with the story, not after it', () => {
  const composer = readFileSync('src/renderer/src/stories/story-composer.tsx', 'utf8')
  assert.equal(composer.split('saveDraft({ caption, privacy, hiddenFrom })').length - 1, 4); assert.ok(!composer.includes('hiddenFrom: []'))
  for (const path of ['src/main/network/story-publication-write.ts', 'src/main/network/story-video-publication-write.ts']) assert.match(readFileSync(path, 'utf8'), /hiddenFrom: \{ arrayValue: \{ values: intent\.hiddenFrom\.map\(str\) \} \}/)
})
