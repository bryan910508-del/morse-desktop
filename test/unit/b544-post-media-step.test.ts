import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pageAfterAdd, pageAfterRemove } from '../../src/renderer/src/channels/channel-post-media-step'

// #544 (the user 12-22 «좋다» to the mock, review 21:3x «1-21 에 넣음»; iOS d897e2e69 · 624a2523f, after Instagram's new
// post): picked media open a step of their own before the words — each large on its own page, fitted and never cut, a ✕
// on the picture's own corner that takes it out, ‹ › and dots, and the strip with the one shown outlined, «+» for more
// and «다음» in the send colour. «다음» goes back to the words with the media small above them, as Desktop's write line
// already holds them; a click on one of those opens its page again. Desktop has no photo editor, so the step has no
// tool row. Closing the step keeps what was picked (it is still there, small, with its own ✕).
const step = readFileSync('src/renderer/src/channels/channel-post-media-step.tsx', 'utf8')
const section = readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8')
const css = readFileSync('src/renderer/src/styles/channels.css', 'utf8')

test('#544 the page shown after one is taken out, and after more are added', () => {
  assert.equal(pageAfterRemove(0, 0, 0), -1, 'the last one out closes the step')
  assert.equal(pageAfterRemove(2, 0, 3), 1, 'one before the shown page: the same picture stays shown')
  assert.equal(pageAfterRemove(1, 1, 2), 1, 'the shown one out: the next one comes in its place')
  assert.equal(pageAfterRemove(2, 2, 2), 1, 'the shown last one out: the one before it')
  assert.equal(pageAfterRemove(0, 2, 2), 0, 'one after the shown page: nothing moves')
  assert.equal(pageAfterAdd(3, 5, 1), 3, 'added ones are shown from the first of them')
  assert.equal(pageAfterAdd(3, 3, 1), 1, 'nothing added: the page stays')
})

test('#544 picking opens the step at the first new picture; a small picture on the write line opens its page', () => {
  assert.match(section, /if \(large && prepared\.length && !mediaStep\.current\) openMediaStep\(before\)/)
  assert.match(section, /mediaStep\.current = showPostMediaStep\(media, start, \(\) => \{ mediaStep\.current = null; requestAnimationFrame\(\(\) => field\.current\?\.focus\(\{ preventScroll: true \}\)\) \}\)/)
  assert.match(section, /<button type="button" className="channel-compose-photo-open" aria-label=\{tr\('게시물 사진 \{0\}', \[index \+ 1\]\)\} disabled=\{sending\} onClick=\{\(\) => openMediaStep\(index\)\} aria-keyshortcuts/)
})

test('#544 the step: «새 게시물», the picture fitted with its ✕ on it, ‹ › and dots, the strip with «+» and «다음»', () => {
  assert.match(step, /<h2>\{tr\('새 게시물'\)\}<\/h2>/)
  // #545: a video's page holds its picture (a dark box while it is made) and its mark, the ✕ on it all the same.
  assert.match(step, /<div className="post-media-fit"><span className="post-media-page">\s*\{item\.url \? <img src=\{item\.url\} alt=\{tr\('게시물 사진 \{0\}', \[page \+ 1\]\)\} draggable=\{false\} \/> : <span className="post-media-making"[^\n]*\n\s*\{item\.video\?\.file [^\n]*\n\s*: item\.video && <PostVideoMark[^\n]*\n\s*<button type="button" className="post-media-remove" aria-label=\{tr\('사진 빼기'\)\}/)
  assert.match(step, /aria-label=\{tr\('이전 사진'\)\}/)
  assert.match(step, /aria-label=\{tr\('다음 사진'\)\}/)
  assert.match(step, /className=\{`post-media-dot\$\{index === page \? ' current' : ''\}`\}/)
  assert.match(step, /className=\{`post-media-thumb\$\{index === page \? ' current' : ''\}\$\{piece\.className\}`\}/)
  assert.match(step, /className="post-media-add" aria-label=\{tr\('사진 추가'\)\} disabled=\{state\.picking \|\| state\.items\.length >= state\.max\}/)
  assert.match(step, /<button type="button" className="post-media-next" data-autofocus onClick=\{next\}>\{tr\('다음'\)\}<\/button>/)
  assert.match(step, /event\.key === 'ArrowLeft'[\s\S]*?event\.key === 'ArrowRight'/)
})

test('#544 never cut: the picture keeps its own shape inside the stage; the ✕ sits on its corner; «다음» in the send colour', () => {
  assert.match(css, /\.post-media-fit \{[^}]*container-type: size/)
  assert.match(css, /\.post-media-page img \{[^}]*max-width: 100cqw;[^}]*max-height: 100cqh;[^}]*object-fit: contain/)
  assert.match(css, /\.post-media-remove \{[^}]*position: absolute;[^}]*top: 8px;[^}]*right: 8px/)
  assert.match(css, /\.post-media-next \{[^}]*background: var\(--accent\);[^}]*color: #fff/)
  assert.match(css, /\.post-media-thumb\.current \{[^}]*outline: 2px solid/)
  for (const file of ['src/shared/i18n/en.json', 'src/shared/i18n/ru.json', 'src/shared/i18n/ja.json']) {
    const words = JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>
    for (const key of ['새 게시물', '이전 사진', '다음 사진', '게시물 사진 {0}', '사진 빼기', '다음']) assert.ok(words[key], `${file}: ${key}`)
  }
})
