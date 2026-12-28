import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// #685 (user 12-24): the channel's card shows three lines of what the channel says about itself and «더 보기»; four are shown
// whole, and a channel opened again shows three. Its «채널 정보» button is gone: the name and the ⓘ in the bar above open the same window.
const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')

test('three lines and «더 보기» at the end of the third, four whole', async () => {
  const { aboutCut, aboutLines, ChannelAbout } = await import('../../src/renderer/src/channels/channel-about')
  assert.deepEqual([1, 3, 4, 5, 40].map(aboutCut), [false, false, false, true, true])
  const css = read('styles/channels.css')
  assert.match(css, new RegExp(`\\.channel-profile-about\\.cut \\{[^}]*-webkit-line-clamp: ${aboutLines};`))
  assert.match(css, new RegExp(`\\.channel-profile-about\\.cut::before \\{[^}]*float: right;[^}]*height: ${aboutLines - 1}lh`))
  assert.match(css, /\.cut > \.channel-about-more \{[^}]*float: right; clear: right/)
  // Before it is measured, and with few lines, the words alone.
  const drawn = renderToStaticMarkup(createElement(ChannelAbout, { accountUid: 'me', text: '첫 줄\n둘째 줄' } as never))
  assert.match(drawn, /<p class="channel-profile-about selectable">첫 줄\n둘째 줄<\/p>/); assert.doesNotMatch(drawn, /<button/)
})
test('the place kept for the next visit does not count what «더 보기» opened', async () => {
  const { placeWithoutAbout } = await import('../../src/renderer/src/channels/channel-about')
  const original = globalThis.getComputedStyle
  globalThis.getComputedStyle = (() => ({ lineHeight: '20px' })) as never
  try {
    // An opened description of 200 px (three lines are 60) that begins 400 px down the page.
    const page = (scrollTop: number, opened = true) => ({ scrollTop, getBoundingClientRect: () => ({ top: 50 }),
      querySelector: () => opened ? { offsetHeight: 200, getBoundingClientRect: () => ({ top: 50 + 400 - scrollTop }) } : null }) as unknown as HTMLElement
    assert.deepEqual([0, 300, 400, 450, 1000].map(top => placeWithoutAbout(page(top))), [0, 300, 400, 400, 860])
    assert.equal(placeWithoutAbout(page(1000, false)), 1000)
  } finally { globalThis.getComputedStyle = original }
  assert.match(read('channels/channel-section.tsx'), /keepChannel\(accountUid, channelId, \{ posts, \.\.\.place\.current, scrollTop: placeWithoutAbout\(element\)/)
})
test('the card: no second way to the channel\'s window, and no empty row of buttons', () => {
  const card = read('channels/channel-section.tsx').split('function ChannelProfile(')[1]!.split('\n}\n')[0]!
  assert.match(card, /<ChannelAbout key=\{channelId\} accountUid=\{accountUid\} text=/)
  assert.doesNotMatch(card, /채널 정보/)
  assert.match(card, /\{discussion && <div className="channel-profile-actions">/)
  const bar = read('channels/channel-section.tsx').split('<header className={`top-bar')[1]!.split('</header>')[0]!
  assert.equal(bar.match(/toggleRight\('info'\)/g)?.length, 3, 'the ring, the name and the ⓘ')
})
