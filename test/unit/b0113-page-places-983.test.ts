import './b384-dom-stub'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import { mounted } from './mounted'
import { usePagePlace } from '../../src/renderer/src/app/page-place'

// #983: the settings change their page inside one body, which kept how far it was rolled — «개인정보», pressed far down the list, opened in its
// middle, and «뒤로» left the list somewhere else. tdesktop opens a section at its top and gives the one before it back its place
// (info_content_widget.cpp scrollTopSave, info_wrap_widget.cpp showBackFromStackInternal, be80088b6).
function probe(): { body: { scrollTop: number }; go(page: string, of?: string): void; roll(to: number): void } {
  const body = { scrollTop: 0 }
  function Probe({ pages }: { pages: { page: string; of: string } }) {
    const place = usePagePlace(pages.page, pages.of); (place.ref as { current: unknown }).current = body
    return createElement('div', { onScroll: place.onScroll }, createElement('button', { onClick: () => {} }, 'x'))
  }
  const pages = { page: 'main', of: 'a' }, view = mounted(createElement(Probe, { pages }))
  // The page is a value of the parent's: drawn again as React would for a new one.
  return { body, go: (page, of = 'a') => { pages.page = page; pages.of = of; view.redraw() }, roll: to => { body.scrollTop = to; (view.all.find(each => each.type === 'div')!.props.onScroll as () => void)() } }
}
test('a page opens at its top, and the one before it comes back where it was', () => {
  const { body, go, roll } = probe()
  roll(240); go('privacy'); assert.equal(body.scrollTop, 0)
  roll(90); go('main'); assert.equal(body.scrollTop, 240)
})
test('a page opened a second time is at its top again; two pages deep, each comes back where it was', () => {
  const { body, go, roll } = probe()
  roll(300); go('notifications'); roll(120); go('reactions'); assert.equal(body.scrollTop, 0)
  roll(50); go('notifications'); assert.equal(body.scrollTop, 120)
  go('main'); assert.equal(body.scrollTop, 300)
  go('notifications'); assert.equal(body.scrollTop, 0)
})
test('another chat\'s panel begins at its top, whatever was left in the one before it', () => {
  const { body, go, roll } = probe()
  roll(200); go('main', 'b'); assert.equal(body.scrollTop, 0)
  roll(70); go('main', 'a'); assert.equal(body.scrollTop, 0)
})
test('the settings and the info panel (its shared media) use it', () => {
  assert.match(readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8'), /const place = usePagePlace\(page\)[\s\S]*<div className="settings-body" ref=\{place\.ref\} onScroll=\{place\.onScroll\}>/)
  assert.match(readFileSync('src/renderer/src/info/info-panel.tsx', 'utf8'), /const place = usePagePlace\(showMedia \? `media:\$\{mediaFilter\}:\$\{mediaAsk\}` : 'info', chatId \?\? ''\)[\s\S]*<div className="side-panel-body" ref=\{place\.ref\} onScroll=\{place\.onScroll\}>/)
})
