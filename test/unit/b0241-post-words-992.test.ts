import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { foldingPress, PostWords, wordsCut } from '../../src/renderer/src/channels/post-words'
import { setLanguage } from '../../src/shared/i18n'

// #992 (the user, 12-26: long words cover the film; contracts/987-channel-post-viewer.md §6): the words of a channel's post seen whole are
// one line, «더 보기» at its end when there is more, and all of them — as high as 40 % of the window — after it; «접기» or a press on the film
// makes them one line again.
const viewer = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
const css = readFileSync('src/renderer/src/styles/info.css', 'utf8')
const drawn = (open: boolean): string => renderToStaticMarkup(createElement(PostWords, { accountUid: 'me', text: '첫 줄\n둘째 줄', open, setOpen: () => {} }))

test('#992 one line; whether there is more is measured, not counted in letters', () => {
  assert.deepEqual([[20, 20], [21, 20], [40, 20], [400, 20]].map(([all, seen]) => wordsCut({ scrollHeight: all!, clientHeight: seen! })), [false, false, true, true])
  assert.match(css, /\.media-viewer-post-text \{[^}]*-webkit-line-clamp: 1;[^}]*white-space: pre-wrap/, 'a line break ends the line too')
  assert.match(drawn(false), /<p class="media-viewer-post-text selectable">첫 줄\n둘째 줄<\/p>/, 'a screen reader has all of it')
  assert.doesNotMatch(drawn(false), /<button/, 'nothing to press until it is known to be cut')
})

test('#992 opened: all of the words, no higher than 40 % of the window, «접기» under them', () => {
  assert.match(drawn(true), /<button type="button" class="media-viewer-post-more" aria-expanded="true">접기<\/button>/)
  assert.match(css, /\.media-viewer-post-words\.open > \.media-viewer-post-text \{[^}]*max-height: 40vh;[^}]*overflow: auto/)
  setLanguage('ru'); try { assert.match(drawn(true), />Свернуть</) } finally { setLanguage('ko') }
  setLanguage('en'); try { assert.match(drawn(true), />Collapse</) } finally { setLanguage('ko') }
  setLanguage('ja'); try { assert.match(drawn(true), />折りたたむ</) } finally { setLanguage('ko') }
})

test('#992 a press on the film or the picture folds the words and does nothing else; the next is its own', () => {
  const held = { current: false }, folds: string[] = []
  const press = (open: boolean): string[] => {
    const taken: string[] = [], event = (name: string) => ({ preventDefault: () => taken.push(`${name}!`), stopPropagation: () => taken.push(name) }) as never
    const on = foldingPress(held, open, () => folds.push('fold'))
    on.onPointerDownCapture(event('pointerdown'))
    const after = foldingPress(held, false, () => folds.push('again')) // drawn anew: the words are folded by now
    after.onMouseDownCapture(event('mousedown')); after.onClickCapture(event('click'))
    return taken
  }
  assert.deepEqual(press(true), ['pointerdown', 'mousedown!', 'mousedown', 'click!', 'click']); assert.deepEqual(folds, ['fold'])
  assert.deepEqual(press(false), []); assert.deepEqual(folds, ['fold'])
})

test('#992 the picture and the film do not move or stop for it, and another post begins folded', () => {
  assert.match(viewer, /<div ref=\{stage\} className="media-viewer-stage" \{\.\.\.foldingPress\(wordsPress, wordsOpen, \(\) => setWordsOpen\(false\)\)\}/)
  assert.match(viewer, /data-words=\{wordsOpen \|\| undefined\}/)
  assert.match(viewer, /setPost\(next\); setIndex\(to\.index\); setSelectionId\(crypto\.randomUUID\(\)\); setWordsOpen\(false\)/)
  assert.doesNotMatch(viewer.split('const go = (step: number)')[1]!.split('\n  }')[0]!, /setWordsOpen/, 'the next picture of the same post keeps them')
  // Opened words stand over the picture: the room they had in the row below stays one line high.
  assert.match(css, /\.media-viewer\[data-words\]:not\(\[data-tall\]\) \.media-viewer-post-room \{ height: calc\(50px \+ var\(--t-body\) \* 1\.45\);/)
  assert.match(css, /\.media-viewer\[data-words\]:not\(\[data-tall\]\) \.media-viewer-post-over \{[^}]*position: absolute;[^}]*bottom: 0/)
  assert.match(css, /\.media-viewer-post-text \.bubble-link \{ color: #fff; text-decoration: underline \}/, 'read over any picture, as in one\'s own bubble')
  // The film's own controls would lie under them.
  assert.match(css, /\.media-viewer\[data-words\]:not\(\.video-fill\) \.media-viewer-stage video:not\(:fullscreen\)::-webkit-media-controls-panel \{ opacity: 0 !important \}/)
})
