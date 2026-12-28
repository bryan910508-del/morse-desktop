import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MoreButton, onPostBlank } from '../../src/renderer/src/channels/post-press'

const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')

// Review 12-25 (#927 C17): a double press on a post's empty room likes it. A line «hello» at y 10–30, 10 px a character from x 100, as b287 has it.
const text = { nodeType: 3, length: 5 }
const element = (...inside: string[]): EventTarget => ({ closest: (selector: string) => {
  const names = selector.split(',').map(name => name.trim())
  if (!names.some(name => inside.includes(name))) return null
  return names.includes('.selectable') ? { contains: (node: unknown) => node === text } : {}
} }) as unknown as EventTarget
const doc = { caretRangeFromPoint: (x: number) => ({ startContainer: text, startOffset: Math.max(0, Math.min(5, Math.round((x - 100) / 10))) }),
  createRange: () => { let from = 0; return { setStart: (_node: unknown, at: number) => { from = at }, setEnd: () => {}, getClientRects: () => [{ left: 100 + from * 10, right: 110 + from * 10, top: 10, bottom: 30 }] } }
} as unknown as Pick<Document, 'caretRangeFromPoint' | 'createRange'>

test('a post is liked by a double press on its empty room only: not on its words, a picture, a button, a link, its name or its time', () => {
  assert.equal(onPostBlank(element(), 300, 20, doc), true, 'beside the buttons')
  assert.equal(onPostBlank(element('.selectable'), 180, 20, doc), true, 'past the end of its words')
  assert.equal(onPostBlank(element('.selectable'), 120, 20, doc), false, 'a word is picked there')
  for (const place of ['a', 'button', '[role="button"]', '.channel-post-media', '.channel-post-author', 'time', '.channel-post-edited', '.channel-post-edit']) assert.equal(onPostBlank(element(place), 120, 20, doc), false, place)
  assert.equal(onPostBlank(null, 120, 20, doc), false)
})

test('it only gives the like, as on both phones: one there already, or not known yet, stays as it is', () => {
  // ChannelPostLikeView.kt addLike · ChannelDetailView.swift likeOnDoubleTap · MorseChatUIKitNativeChannelPostRow.swift handleDoubleTapLike.
  assert.match(read('channels/channel-section.tsx'), /onDoubleClick=\{event => \{ if \(likes\.selected === false && onPostBlank\(event\.target, event\.clientX, event\.clientY\)\) \{ window\.getSelection\(\)\?\.removeAllRanges\(\); onLike\(\) \} \}\}/)
})

// Review 12-25 (#898): a post's and a comment's menu opened with the right button only.
test('a post and a comment open their menu from the keyboard, by a button the mouse never sees', () => {
  const html = renderToStaticMarkup(createElement(MoreButton, { onMenu: () => {} }))
  assert.match(html, /^<button type="button" class="channel-more" aria-label="더 보기" aria-haspopup="menu">/); assert.doesNotMatch(html, /tabindex|hidden="true"[^>]*>$|title=/i)
  const css = read('styles/channels.css')
  assert.match(css, /\.channel-more \{ position: absolute;[^}]*opacity: 0; pointer-events: none \}/); assert.match(css, /\.channel-more:focus-visible \{ opacity: 1; pointer-events: auto \}/)
  assert.doesNotMatch(css, /:hover[^{]*\.channel-more|\.channel-more:hover/)
  // It takes no room, so nothing moves: its place is measured from a box that was there.
  assert.match(css, /\.channel-post-footer \{ position: relative; display: flex/); assert.match(css, /\.channel-comment \{ position: relative; display: flex/)
  assert.match(read('channels/channel-section.tsx'), /<MoreButton onMenu=\{onMenu\} \/>\n\s*<\/div>/); assert.match(read('channels/channel-comments-panel.tsx'), /<MoreButton onMenu=\{point => openMenu\(item, point\)\} \/>/)
})
