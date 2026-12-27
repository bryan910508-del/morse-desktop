import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import en from '../../src/shared/i18n/en.json'
import ja from '../../src/shared/i18n/ja.json'
import ru from '../../src/shared/i18n/ru.json'

// #609 (the user saw it 12-23): the picture of a video in the channel's post box was always broken — its address was a blob:, and the page's
// policy draws pictures from the app itself, data: and morse://app alone (index.html img-src). Every address the window makes is held to it here.
const root = 'src/renderer/src'
const files = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter(path => /\.(tsx?|css)$/.test(path)).map(path => [path.replaceAll('\\', '/'), readFileSync(join(root, path), 'utf8')] as const)
const policy = /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(readFileSync('src/renderer/index.html', 'utf8'))![1]!
const rule = (name: string): string[] => policy.split(';').map(part => part.trim().split(/\s+/)).find(part => part[0] === name)?.slice(1) ?? []

test('#609: no picture is given an address the window will not draw', () => {
  assert.deepEqual(rule('img-src'), ["'self'", 'data:', 'morse://app']); assert.ok(rule('media-src').includes('blob:'))
  // A blob: address is made for sound and video alone (media-src): the voice player's own copy, the video a sticker's still is taken from, and
  // the made video of a new post, played where it stands (#985).
  const made = files.filter(([, text]) => /createObjectURL/.test(text)).map(([path]) => path).sort()
  assert.deepEqual(made, ['channels/channel-post-media-step.tsx', 'history/playback-bar.tsx', 'history/sticker-editor.tsx'], 'a new one: a picture takes a data: address (channel-post-video.ts pictureURL)')
  assert.match(files.find(([path]) => path === 'history/playback-bar.tsx')![1], /new Audio\(blob \?\? ready\.url\)/)
  assert.match(files.find(([path]) => path === 'channels/channel-post-media-step.tsx')![1], /createObjectURL\(new Blob\(\[new Uint8Array\(file\)\], \{ type: 'video\/mp4' \}\)\)/)
  assert.match(files.find(([path]) => path === 'history/sticker-editor.tsx')![1], /createObjectURL\(new Blob\(\[new Uint8Array\(bytes\)\], \{ type: 'video\/mp4' \}\)\)/)
  // Every <img> and every picture in a style: a written address is one of the three, never of another site.
  let places = 0
  for (const [path, text] of files) {
    for (const [, literal, expression] of text.matchAll(/<img\b[^>]*?\bsrc=(?:"([^"]*)"|\{([^}]*\}?[^}]*)\})/g)) { places++; assert.doesNotMatch(literal ?? expression!, /blob:|https?:/, path) }
    for (const [, address] of text.matchAll(/url\(\s*['"]?((?:blob|https?):[^)'"]*)/g)) assert.fail(`${path}: ${address}`)
  }
  assert.ok(places > 40, `${places} pictures looked at`)
})

test('#609: a click beside the post box keeps what was picked', () => {
  const section = files.find(([path]) => path === 'channels/channel-post-box.tsx')![1], box = section.slice(section.indexOf('function showComposeBox('))
  assert.match(box.slice(0, box.indexOf('\n}\n')), /\{ keepOnOutsideClick: true \}/)
})

test('#602 · #608: who sees one\'s profile, and what an account deletion leaves, are said as they are in the four languages', () => {
  const code = files.map(([, text]) => text).join('\n')
  for (const gone of ['계정의 모든 데이터가 서버에서 영구 삭제', '계정과 모든 데이터를 영구 삭제', '서로 연락처인 사람에게 표시됩니다.']) {
    assert.ok(!code.includes(gone), gone); for (const table of [en, ja, ru]) assert.ok(!Object.keys(table).some(key => key.includes(gone)), gone)
  }
  const warning = '@{0} 계정을 삭제하면 프로필·연락처·저장한 메시지·채널 구독 목록과 내가 만든 채널이 영구 삭제돼요. 보낸 메시지는 상대 채팅방에 남고 이름·사진은 가려져요. 되돌릴 수 없어요.'
  const link = '링크를 연 사람은 내 이름, Morse ID, 사진, 소개를 볼 수 있어요', bio = '서로 연락처에 추가한 사람과 내 초대 링크를 연 사람에게 표시됩니다.'
  for (const key of [warning, link, bio, '계정을 영구 삭제']) { assert.ok(code.includes(key), key); for (const table of [en, ja, ru] as Record<string, unknown>[]) assert.equal(typeof table[key], 'string', key) }
  for (const table of [en, ja, ru] as Record<string, string>[]) assert.match(table[warning]!, /@\{0\}/)
  assert.equal((ru as Record<string, unknown>)['사용자 신고\u0004title'], 'Жалоба на пользователя')
})
