import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #968, the user, 12-26 02:38: no shade over a story's picture, its words in a see-through bubble (contracts/968-story-words-in-bubble.md, the three apps
// alike; the picture agreed on is handoff/review-tools/call-ui/final-1226.png). Over a white picture everything written there was white on white.
const css = readFileSync('src/renderer/src/styles/stories.css', 'utf8')
const rule = (selector: string): string => { const at = css.indexOf(`\n${selector} {`); assert.ok(at >= 0, selector); return css.slice(at + 1, css.indexOf('}', at)) }
const light = (value: number): number => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
const luminance = ([red, green, blue]: readonly number[]): number => 0.2126 * light(red!) + 0.7152 * light(green!) + 0.0722 * light(blue!)
const over = (color: readonly number[], alpha: number, ground: readonly number[]): number[] => color.map((value, index) => value * alpha + ground[index]! * (1 - alpha))
const ratio = (one: readonly number[], other: readonly number[]): number => { const [a, b] = [luminance(one), luminance(other)].sort((x, y) => y - x) as [number, number]; return (a + 0.05) / (b + 0.05) }
const white = [1, 1, 1], ink = [22 / 255, 24 / 255, 28 / 255]
const written = '.story-header-person, .story-header .icon-button, .story-caption, .story-foot > :not(.story-words)'

test('no shade lies over the picture of a story, at the top or under the words', () => {
  assert.doesNotMatch(css.slice(css.indexOf('/* Media::Stories::View */'), css.indexOf('/* Own stories')), /gradient/)
  assert.doesNotMatch(css, /\.story-frame::before|\.story-foot[^{]*::before|text-shadow/)
})

test('all that is written on the picture stands on the ground the three apps share, and can be read over white', () => {
  const ground = rule(written)
  assert.match(ground, /background: rgb\(22 24 28 \/ \.62\); box-shadow: inset 0 1px 0 rgb\(255 255 255 \/ \.24\); backdrop-filter: blur\(\d+px\)/)
  const bright = over(ink, 0.62, white)
  assert.ok(ratio(white, bright) >= 4.5, `white words: ${ratio(white, bright).toFixed(2)}`)
  // Nothing in it is a paler white: the time, who may see it, how many saw it.
  for (const selector of ['.story-header-person small', '.story-owner-privacy']) assert.doesNotMatch(rule(selector), /opacity|color/, selector)
  assert.match(readFileSync('src/renderer/src/styles/channels.css', 'utf8'), /\n\.channel-story-owner \{[^}]*color: #fff/)
  // A reply not yet begun: its word is paler, so its field is darker.
  const field = Number(/background: rgb\(0 0 0 \/ (\.\d+)\)/.exec(rule('.story-reply-field'))?.[1] ?? 0), pale = Number(/rgb\(255 255 255 \/ (\.\d+)\)/.exec(rule('.story-reply-field::placeholder'))![1])
  const inside = over([0, 0, 0], field, bright); assert.ok(ratio(over(white, pale, inside), inside) >= 4.5, `the reply's word: ${ratio(over(white, pale, inside), inside).toFixed(2)}`)
  // «투명도 줄이기».
  const plain = css.slice(css.indexOf('@media (prefers-reduced-transparency: reduce)')); assert.ok(plain.startsWith('@media'))
  assert.ok(plain.includes(`${written} { background: rgb(22 24 28 / .92); backdrop-filter: none }`))
})

test('the caption is a bubble beside the picture of who posted it', () => {
  const bubble = rule('.story-caption')
  assert.match(bubble, /border-radius: 19px 19px 19px 6px/); assert.match(bubble, /padding: 9px 14px/); assert.match(bubble, /font-size: 15px; line-height: 21px/)
  // It grows with its words up to two fifths of the story (92vh, 860 at most), then scrolls in itself.
  assert.match(bubble, /max-height: min\(36\.8vh, 344px\)/); assert.match(bubble, /overflow-y: auto/)
  const row = rule('.story-words'); assert.match(row, /display: flex; align-items: flex-end; gap: 7px/)
  const [, right, , left] = /margin: (\d+)(?:px)? (\d+)px (\d+)px (\d+)px/.exec(row)!.slice(1).map(Number) as [number, number, number, number]; assert.equal(right + left, 40, 'at most the story less 40')
  // A press beside it is the picture's, as before.
  assert.match(rule('.story-foot'), /pointer-events: none/); assert.match(css, /\.story-foot > :not\(\.story-words\), \.story-caption \{ pointer-events: auto \}/)
  assert.match(rule('.story-caption-link'), /color: inherit/); assert.match(rule('.story-caption-link'), /text-decoration: underline/)
  for (const [file, picture, bar] of [['stories/story-viewer.tsx', 'UserAvatar', 'story-bottom'], ['stories/own-story-viewer.tsx', 'Avatar', 'story-owner-bar'], ['channels/channel-stories.tsx', 'PeerAvatar', 'story-reactions']] as const)
    assert.match(readFileSync(`src/renderer/src/${file}`, 'utf8'), new RegExp(`<div className="story-foot">\\s*\\{[^\\n]*<div className="story-words"><${picture} [^\\n]*size=\\{28\\}[^\\n]*/><p className="story-caption selectable">[\\s\\S]{0,900}?className="${bar}`), file)
})

test('the name and the time stand in one pill with the picture, the buttons in circles', () => {
  const pill = rule('.story-header-person'); assert.match(pill, /padding: 4px 14px 4px 4px/); assert.match(pill, /border-radius: 20px/); assert.match(pill, /margin: 0 auto 0 0/, 'as wide as its words')
  assert.match(rule('.story-header .icon-button'), /width: 36px; height: 36px/); assert.match(rule('.story-header .icon-button::after'), /inset: -4px/, 'pressed within 44')
  assert.match(rule('.story-header'), /gap: 8px/)
  for (const [file, picture] of [['stories/story-viewer.tsx', 'UserAvatar'], ['stories/own-story-viewer.tsx', 'Avatar'], ['channels/channel-stories.tsx', 'PeerAvatar']] as const)
    // Since the picture and the name became a button (07fc1f5f) the time stood right against the name, on one line: «상대1시간 전».
    assert.match(readFileSync(`src/renderer/src/${file}`, 'utf8'), new RegExp(`className="story-header-person"[^\\n]*\\n\\s+<${picture} [^\\n]*size=\\{32\\}[^\\n]*\\n\\s+<span><strong className="ellipsis">`), file)
  assert.match(css, /\.story-header-person > span:not\(\.avatar\) \{ min-width: 0; display: grid; gap: 1px \}/)
})

test('how far a story has gone can be seen over a white picture and over a black one', () => {
  const line = rule('.story-progress span'); assert.match(line, /box-shadow: 0 0 0 1px rgb\(0 0 0 \/ \.35\)/)
  const [, tone, alpha] = /background: rgb\((\d+) \d+ \d+ \/ (\.\d+)\)/.exec(line)!.map(Number) as [number, number, number], rest = [tone / 255, tone / 255, tone / 255]
  assert.ok(ratio(white, over(rest, alpha, white)) >= 1.6, 'what is gone against what is left, over white'); assert.ok(ratio(over(rest, alpha, [0, 0, 0]), [0, 0, 0]) >= 2.5, 'what is left, over black')
})

// Enlarged, or filling the screen, a picture lies under the viewer's arrows and its turn button: white at .6 over a white picture was not to be seen. tdesktop
// draws a shadow under each arrow (media_view.style mediaview/next_shadow, windowShadowFg).
test('the viewer\'s arrows and turn button can be seen over a white picture', () => {
  const info = readFileSync('src/renderer/src/styles/info.css', 'utf8')
  assert.match(info, /\n\.media-viewer-nav svg, \.media-viewer-rotate svg \{ filter: drop-shadow\(0 0 1px rgb\(0 0 0 \/ \.8\)\) drop-shadow\(0 0 3px rgb\(0 0 0 \/ \.6\)\) \}/)
})

// White on a blue half see-through was 2.1 : 1 over the light theme (the review, 12-25 19:54: the whole blue, the three apps alike).
test('the chosen half of «추천 채널» can be read in the light theme', () => {
  assert.match(readFileSync('src/renderer/src/styles/channels.css', 'utf8'), /\.channel-home-segments button\[aria-selected=true\] \{ background: rgb\(0 122 255\); color: #fff;/)
})
