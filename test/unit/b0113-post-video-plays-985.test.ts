import './b384-dom-stub'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { mounted, type Drawn } from './mounted'
import { PostVideoPlayer } from '../../src/renderer/src/channels/channel-post-media-step'

// #985 (the user 12-26 on the phone: «동영상 재생이 안된다», the same step here): a made video plays where it stands in «새 게시물», with its
// sound — the file that is sent, once pressed; a press on it holds it, a second goes on, and at its end the picture and ▶ are back.
const made: string[] = [], freed: string[] = [], create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL)
URL.createObjectURL = (blob: Blob) => { const url = create(blob as never); made.push(url); return url }
URL.revokeObjectURL = (url: string) => { freed.push(url); revoke(url) }
const listeners = new Map<string, () => void>()
const page = document as unknown as { hidden: boolean; addEventListener(name: string, run: () => void): void; removeEventListener(name: string, run: () => void): void }
const add = page.addEventListener?.bind(page), take = page.removeEventListener?.bind(page)
page.addEventListener = (name, run) => { if (name === 'visibilitychange') listeners.set(name, run); else add?.(name, run) }
page.removeEventListener = (name, run) => { if (name === 'visibilitychange') { if (listeners.get(name) === run) listeners.delete(name) } else take?.(name, run) }

function opened(playing = false) {
  const view = mounted(createElement(PostVideoPlayer, { file: new Uint8Array([1, 2, 3]) }))
  const film = (): Drawn | undefined => view.all.find(each => each.type === 'video')
  const element = { paused: false, muted: true, volume: .2, calls: [] as string[], play() { this.paused = false; this.calls.push('play'); return Promise.resolve() }, pause() { this.paused = true; this.calls.push('pause') } }
  const marks = (): number => view.all.filter(each => (each.props as { progress?: unknown }).progress === null).length
  const start = (): void => {
    view.press('재생')
    const props = film()!.props as Record<string, any>
    if (typeof props.ref === 'function') props.ref(element); else props.ref.current = element
    props.onPlay({ currentTarget: element })
  }
  if (playing) start()
  return { view, film, element, marks, start }
}

test('nothing is opened until it is pressed: the picture stays, ▶ on it is a button', () => {
  const before = made.length, { view, film, marks } = opened()
  assert.equal(film(), undefined); assert.equal(made.length, before); assert.equal(marks(), 1); assert.ok(view.find('재생'))
  view.end()
})
test('a press plays the file that is sent, once, with its sound; ▶ leaves when it plays', () => {
  const before = made.length, { view, film, element, marks, start } = opened(true)
  assert.equal(made.length, before + 1); assert.equal(film()!.props.src, made.at(-1)); assert.equal(film()!.props.autoPlay, true)
  assert.equal(film()!.props.loop, undefined); assert.equal(element.muted, false); assert.equal(marks(), 0); void start
  view.end()
})
test('a press on it holds it, ▶ again; another goes on from there, the same file', () => {
  const { view, film, element, marks } = opened(true), url = film()!.props.src
  view.press('일시 정지'); assert.deepEqual(element.calls, ['pause']);
  (film()!.props.onPause as (event: unknown) => void)({ currentTarget: element }); assert.equal(marks(), 1)
  view.press('재생'); assert.deepEqual(element.calls, ['pause', 'play']); assert.equal(film()!.props.src, url)
  view.end()
})
test('at its end, and when it cannot play, the picture and ▶ are back and the file is let go', () => {
  for (const event of ['onEnded', 'onError']) {
    const { view, film, marks } = opened(true), url = String(film()!.props.src);
    (film()!.props[event] as (event: unknown) => void)({ currentTarget: {} })
    assert.equal(film(), undefined, event); assert.equal(marks(), 1); assert.ok(freed.includes(url)); view.end()
  }
})
test('the window put away stops it; the page left lets it go, and nothing listens any more', () => {
  const one = opened(true), url = String(one.film()!.props.src)
  page.hidden = true; listeners.get('visibilitychange')!(); page.hidden = false
  assert.equal(one.film(), undefined); assert.ok(freed.includes(url)); one.view.end()
  const two = opened(true), second = String(two.film()!.props.src)
  two.view.end(); assert.ok(freed.includes(second)); assert.equal(listeners.size, 0); assert.equal(made.length, freed.length)
})
test('the step gives it the made file, begins anew for another page, and stops it for «+»; the ✕ stays over it', () => {
  const step = readFileSync('src/renderer/src/channels/channel-post-media-step.tsx', 'utf8'), box = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8')
  assert.match(box, /item\.made \? \{ width: item\.made\.width, height: item\.made\.height, file: item\.made\.video \} : \{\}/)
  assert.match(step, /item\.video\?\.file && !state\.picking \? <PostVideoPlayer key=\{item\.id\} file=\{item\.video\.file\} \/>[\s\S]{0,220}<button type="button" className="post-media-remove"/)
  assert.match(step, /pausePlayback\(\)/); assert.match(step, /applyStoredLevel\(/)
  assert.match(readFileSync('src/renderer/src/styles/channels.css', 'utf8'), /\.post-video-film \{[^}]*position: absolute;[^}]*inset: 0;[^}]*object-fit: contain/)
})
