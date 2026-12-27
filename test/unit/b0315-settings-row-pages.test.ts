import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 12-03 18:2x: rehearsal 0315 (1)'s hand-join (237d7af2) put #174 «하드웨어 가속» at the end of the automatic
// download page instead of the Data page its branch (16b981ff) had — the two functions end alike, and nothing checked
// where a row is drawn. This table pins each row of the next bundle's settings to the page it belongs on (and the parts
// that hold rows to the page that draws them), so a later hand-join that moves one fails here.
const source = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
// Where each labelled row (Toggle · Entry · ListButton, the last tr() of its label) and each component tag is drawn: the
// top-level function around it, and inside SettingsBox the `page === '…'` branch it follows.
function places(): { rows: Map<string, string[]>; tags: Map<string, string[]> } {
  const rows = new Map<string, string[]>(), tags = new Map<string, string[]>()
  const add = (map: Map<string, string[]>, key: string, where: string): void => { map.set(key, [...map.get(key) ?? [], where]) }
  let fn = '', page = ''
  for (const line of source.split('\n')) {
    const declared = /^(?:export )?function ([A-Za-z]+)/.exec(line)
    if (declared) { fn = declared[1]!; page = '' }
    const branch = /\{\(?page === '([a-z-]+)'/.exec(line)
    if (branch && fn === 'SettingsBox') page = branch[1]!
    const where = fn === 'SettingsBox' ? `SettingsBox:${page}` : fn
    for (const tag of line.matchAll(/<(Toggle|Entry|ListButton)\b/g)) {
      const rest = line.slice(tag.index), at = rest.indexOf('label={')
      if (at < 0) continue
      const names = [...rest.slice(at + 7, rest.indexOf('}', at + 7) + 1).matchAll(/tr\('([^']+)'/g)].map(match => match[1]!)
      if (names.length) add(rows, names[names.length - 1]!, where)
    }
    for (const tag of line.matchAll(/<([A-Z][A-Za-z]+)[\s/>]/g)) add(tags, tag[1]!, where)
  }
  return { rows, tags }
}

test('S-1 each row of the next bundle sits on its own page, once', () => {
  const { rows } = places()
  const expected: [string, string][] = [
    ['하드웨어 가속', 'DataPage'], ['캐시 정리', 'DataPage'], ['쓰다 만 글 모두 지우기', 'DataPage'], ['절전', 'DataPage'],
    ['자동으로 받기', 'AutoDownloadPage'],
    ['저장 위치', 'DownloadPathRows'], ['파일마다 저장 위치 묻기', 'DownloadPathRows'],
    ['프로필 사진', 'PrivacyRows'], ['그룹 초대', 'PrivacyRows'], ['메시지', 'PrivacyRows'],
    ['연락처가 아닌 사람의 새 대화 보관 · 알림 끄기', 'AccountPrivacySection'],
    ['창 제목에 안 읽은 수 표시', 'SettingsBox:notifications'],
    ['이모지 제안', 'SettingsBox:chat'], ['스티커 반복 재생', 'SettingsBox:chat'],
    ['빠른 반응', 'QuickReactionEntry']
  ]
  for (const [label, page] of expected) assert.deepEqual(rows.get(label), [page], `«${label}»`)
})

test('S-2 the parts that hold rows are drawn on their pages', () => {
  const { tags } = places()
  assert.deepEqual(tags.get('DownloadPathRows'), ['DataPage'])
  assert.deepEqual(tags.get('PrivacyRows'), ['SettingsBox:privacy'])
  assert.deepEqual(tags.get('AccountPrivacySection'), ['SettingsBox:privacy'])
  assert.deepEqual(tags.get('QuickReactionEntry'), ['SettingsBox:chat'])
  assert.deepEqual(tags.get('DataPage'), ['SettingsBox:data'])
  assert.deepEqual(tags.get('AutoDownloadPage'), ['SettingsBox:auto-photo'])
})

test('S-3 power saving keeps its sticker row', () => {
  const at = source.indexOf("tr('대화 스티커 멈추기')"), fnStart = source.lastIndexOf('\nfunction ', at)
  assert.ok(at > 0)
  assert.match(source.slice(fnStart, fnStart + 40), /^\nfunction PowerSavingPage\(/)
})
