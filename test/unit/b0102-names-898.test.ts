import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// #898 (reports/marketing/2026-12-24-screen-reader-names.md §4 · §5 · §8 · §9): what a screen reader is told. A name given to a button
// is read in place of what stands in it, so a name that leaves the number out hides it.
const source = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
const words = (language: string): Record<string, string> => JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>

test('#898 §4 · §8 · §9: a name says the number it covers, and whose story it is', async () => {
  const format = await import('../../src/renderer/src/app/format') as Partial<{ withUnread(name: string, count: number): string }>
  assert.equal(typeof format.withUnread, 'function', 'the name of ↓ with its count')
  assert.equal(format.withUnread!('최근 메시지로 이동', 0), '최근 메시지로 이동')
  assert.equal(format.withUnread!('최근 메시지로 이동', 7), '최근 메시지로 이동, 읽지 않은 메시지 7개')
  assert.match(source('history/history-widget.tsx'), /className="history-down" aria-label=\{withUnread\(returnId !== null \? tr\('답장으로 돌아가기'\) : tr\('최근 메시지로 이동'\), dialog\?\.unreadCount \?\? 0\)\}/)
  assert.match(source('channels/channel-inquiry-panel.tsx'), /className="history-down" aria-label=\{withUnread\(tr\('최근 메시지로 이동'\), thread\?\.unread \?\? 0\)\}/)
  const section = source('channels/channel-section.tsx')
  assert.match(section, /className="channel-like-count" disabled=\{!onLikers\} aria-label=\{tr\('좋아요 \{0\}', \[likes\.count\.toLocaleString\(locale\(\)\)\]\)\}/)
  assert.match(section, /className="channel-post-comment-action" onClick=\{onComments\} aria-label=\{comments \? tr\('댓글 \{0\}개 모두 보기', \[comments\.toLocaleString\(locale\(\)\)\]\) : tr\('댓글'\)\}/)
  const bar = source('history/playback-bar.tsx')
  assert.match(bar, /aria-label=\{tr\('재생 속도 \{0\}배', \[Number\(rate\.toFixed\(1\)\)\]\)\} aria-haspopup="menu"/)
  assert.deepEqual(['en', 'ru', 'ja'].map(language => words(language)['재생 속도 {0}배']), ['Playback speed {0}x', 'Скорость воспроизведения: {0}x', '再生速度{0}倍'])
  // The pinned bar's own words — whose pin, «2/5», the message — are its name; where a press goes is its tip.
  assert.match(source('history/pinned-bar.tsx'), /<button type="button" className="pinned-bar" onClick=\{open\} title=\{tr\('고정된 메시지로 이동'\)\}>/)
  assert.match(source('stories/story-viewer.tsx'), /className="story-viewer" role="dialog" aria-modal="true" aria-label=\{name \? tr\('\{0\} 스토리\{1\}', \[name, ''\]\) : tr\('스토리'\)\}/)
})

test('#898 §5: what is chosen is said as chosen', () => {
  const message = source('history/message.tsx')
  assert.match(message, /\{selecting && <span className="history-check" role="checkbox" aria-checked=\{selected\} aria-label=\{tr\('선택'\)\}><RoundCheck checked=\{selected\} \/><\/span>\}/)
  const jump = source('history/date-jump-box.tsx')
  assert.match(jump, /aria-pressed=\{selected\} aria-current=\{date\.getTime\(\) === today\.getTime\(\) \? 'date' : undefined\}/)
  assert.match(jump, /aria-label=\{dayName\.format\(date\)\}/, 'the whole day, not «15» alone')
  const widget = source('history/history-widget.tsx')
  assert.match(widget, /aria-label=\{tr\('대화 안 검색'\)\} aria-pressed=\{right === 'search'\}/)
  assert.match(widget, /aria-label=\{tr\('정보'\)\} aria-pressed=\{right === 'info'\}/)
})

test('#898 §9: a box is called by its title and read with its question; a sticker, a story and the time to send have names', async () => {
  const { Box, confirmBox, informBox } = await import('../../src/renderer/src/ui/layers')
  const { ui } = await import('../../src/renderer/src/app/ui')
  const id = (html: string, attribute: string): string | undefined => new RegExp(`${attribute}="([^"]+)"`).exec(html)?.[1]
  const shown = (): string => renderToStaticMarkup(ui().layers.at(-1)!.render(() => {}) as never)
  void confirmBox({ title: '채널 삭제', text: '되돌릴 수 없어요.' }); const titled = shown()
  assert.ok(id(titled, 'aria-labelledby') && titled.includes(`<h2 id="${id(titled, 'aria-labelledby')}">채널 삭제</h2>`), titled)
  assert.ok(id(titled, 'aria-describedby') && titled.includes(`<p class="box-text" id="${id(titled, 'aria-describedby')}">되돌릴 수 없어요.</p>`), titled)
  void confirmBox({ text: '이 댓글을 삭제할까요?' }); const asked = shown()
  assert.ok(id(asked, 'aria-labelledby') && asked.includes(`<p class="box-text" id="${id(asked, 'aria-labelledby')}">`), 'with no title, the question is the name')
  assert.equal(id(asked, 'aria-describedby'), undefined, 'and is not read twice')
  informBox({ title: '알림', text: '글' }); assert.ok(id(shown(), 'aria-describedby') && id(shown(), 'aria-describedby') !== id(titled, 'aria-describedby'), 'two boxes at once keep their own')
  assert.equal(id(renderToStaticMarkup(createElement(Box, { title: '날짜로 이동' })), 'aria-describedby'), undefined)
  const panel = source('history/entity-panel.tsx')
  assert.equal([...panel.matchAll(/className="entity-sticker"[^\n]*aria-label=\{stickerName\(/g)].length, 4, 'every sticker button')
  const { stickerName } = await import('../../src/renderer/src/history/entity-panel') as unknown as { stickerName?: (emoji?: string) => string }
  assert.equal(typeof stickerName, 'function'); assert.deepEqual([stickerName!('😀'), stickerName!('')], ['스티커 😀', '스티커'])
  // A button said to be a list's item is not read as a button.
  for (const path of ['stories/stories-row.tsx', 'history/sticker-pack-sheet.tsx']) { assert.doesNotMatch(source(path), /role="listitem"/, path); assert.match(source(path), /role="group"/, path) }
  assert.match(source('history/deferred-send.tsx'), /type="datetime-local" aria-label=\{tr\('보낼 날짜와 시간'\)\}/)
  assert.deepEqual(['en', 'ru', 'ja'].map(language => words(language)['보낼 날짜와 시간']), ['Date and time to send', 'Дата и время отправки', '送信日時'])
})

test('#898 바: in Japanese a reaction is told in the server\'s words, as on the iPhone (notification texts §10)', () => {
  assert.equal(words('ja')['{0}님이 {1} 반응: “{2}”'], '{0}さんがあなたのメッセージに{1}でリアクションしました：「{2}」')
})
