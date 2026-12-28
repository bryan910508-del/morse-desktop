import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { mounted, settle } from './mounted'

// #865 (marketing 12-24, screen texts 32 · 42 · 46 · 49).
const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {} }, hidden: false, hasFocus: () => true })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia

test('«취소» asks before what was made of a story goes, and only then; how long it is seen is said', async () => {
  const [{ showStoryComposer }, { controller }] = await Promise.all([import('../../src/renderer/src/stories/story-composer'), import('../../src/renderer/src/app/ui')])
  const layers: { drawn: unknown; closed: boolean; options?: { onClose?: () => void } }[] = []
  Object.assign(controller, { showLayer: (render: (close: () => void) => unknown, options?: { onClose?: () => void }) => { const layer: (typeof layers)[number] = { drawn: null, closed: false, options }; layer.drawn = render(() => { layer.closed = true; options?.onClose?.() }); layers.push(layer); return 'x' } })
  page.morse = { onEvent: () => () => {}, readStoryComposerDraft: async () => ({}), saveStoryComposerDraft: async () => ({}) }
  const open = () => { showStoryComposer('me'); const layer = layers.at(-1)!; return { layer, composer: mounted(layer.drawn) } }
  const empty = open(); assert.match(empty.composer.text, /스토리는 24시간 동안 보여요\./); empty.composer.press('취소'); await settle(); assert.equal(empty.layer.closed, true); assert.equal(layers.length, 1, 'nothing made, nothing asked'); empty.composer.end()
  const made = open(); (made.composer.all.find(each => each.props.maxLength === 2000)!.props.onChange as (value: string) => void)('여행')
  const asked = (): ReturnType<typeof mounted> => { const box = layers.at(-1)!; return mounted({ type: () => box.drawn, props: {} }) }
  made.composer.press('취소'); await settle(); assert.equal(made.layer.closed, false); let box = asked(); assert.match(box.text, /만들던 스토리를 버릴까요\?/); box.press('취소'); await settle(); assert.equal(made.layer.closed, false, 'kept'); box.end()
  made.composer.press('취소'); await settle(); box = asked(); box.press('버리기'); await settle(); assert.equal(made.layer.closed, true); box.end(); made.composer.end()
})

test('without a camera the button does not promise a video message; one let go of too soon is told of the video it was', async () => {
  const { RecordButton, recordTips } = await import('../../src/renderer/src/history/record-button')
  const title = (choice: object): unknown => { const button = mounted(createElement(RecordButton, { choice: choice as never, disabled: false, area: () => null, onHold() {} })); const said = button.all.find(each => each.type === 'button')!.props.title; button.end(); return said }
  assert.equal(title({ mode: 'voice', recordVideoMessages: false, availability: 'audio' }), '길게 눌러 음성을 녹음하세요.')
  assert.equal(title({ mode: 'voice', recordVideoMessages: false, availability: 'videoAndAudio' }), '길게 눌러 음성을 녹음하세요. 한 번 누르면 영상 메시지로 바뀌어요.'); assert.equal(title({ mode: 'video', recordVideoMessages: true, availability: 'videoAndAudio' }), recordTips.video)
  assert.equal(recordTips.holdVideo, '영상 메시지를 녹화하려면 마우스 버튼을 누르고 있으세요.')
  const round = readFileSync('src/renderer/src/history/round-video-record.tsx', 'utf8'); assert.equal(round.split('recordTips.holdVideo').length - 1, 2); assert.doesNotMatch(round, /recordTips\.hold\)/)
})
