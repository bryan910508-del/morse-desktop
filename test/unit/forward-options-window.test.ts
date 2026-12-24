import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// F-forward «검토 정함 4», Desktop: tdesktop EditDraftOptions (history_view_draft_options.cpp) opened by a left press on the
// bar (history_widget.cpp:9186-9189), the other buttons turning the options round (:9191).
const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
const box = readFileSync('src/renderer/src/boxes/forward-options-box.tsx', 'utf8')
const share = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const index = readFileSync('src/main/index.ts', 'utf8')
const preload = readFileSync('src/preload/index.ts', 'utf8')
const model = readFileSync('src/shared/model.ts', 'utf8')
const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, unknown>
const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, unknown>
const body = (source: string, start: string, end: string): string => {
  const from = source.indexOf(start)
  assert.ok(from >= 0, start)
  return source.slice(from, source.indexOf(end, from + start.length))
}

test('the bar: a left press, Enter or Space opens the box; the other buttons turn the option at once', () => {
  assert.match(compose, /onClick=\{\(\) => openForwardOptions\(\)\}/)
  assert.match(compose, /if \(event\.key === 'Enter' \|\| event\.key === ' '\) \{ event\.preventDefault\(\); openForwardOptions\(\) \}/)
  assert.match(compose, /onContextMenu=\{event => \{ event\.preventDefault\(\); turnForwardOption\(\) \}\}/)
  assert.match(compose, /onAuxClick=\{event => \{ if \(event\.button === 1\) turnForwardOption\(\) \}\}/)
  assert.match(compose, /showForwardOptionsBox\(accountUid, current\)/)
  assert.match(body(compose, '  const turnForwardOption = ', '\n  }\n'), /window\.morse\.setForwardDraftDrop\(accountUid, chatId, dropNext\(current\.drop, current\.captions > 0\)\)/)
  assert.doesNotMatch(compose, /popupMenu\.open\(point, \[\s*\{ label: current\.drop/, 'the old menu is gone')
})

test('the box: the preview first, the four rows and the note, Save · Cancel — Save alone applies, Enter is Save', () => {
  assert.match(box, /title=\{draft\.count === 1 \? tr\('메시지 전달'\) : tr\('메시지 \{0\}개 전달', \[draft\.count\]\)\}/)
  assert.match(box, /<div className="forward-options-preview" ref=\{host\}>\s*<div className="forward-options-rows" inert>/, 'the preview rows take no press and read nothing (the scroller around them scrolls, release review ≈12-31 R2)')
  assert.match(box, /forwardPreviewShown\(message, drop\)/, 'the option shows in the preview at once')
  assert.match(box, /window\.morse\.forwardDraftPreview\(accountUid, draft\.chatId\)/)
  assert.match(box, /window\.morse\.closeForwardDraftPreview\(accountUid, draft\.chatId\)/, 'the preview key is let go')
  for (const label of ['보낸 이 이름 숨기기', '보낸 이 이름 보이기', '캡션 숨기기', '캡션 보이기', '받는 이 바꾸기', '전달하지 않기']) assert.match(box, new RegExp(`tr\\('${label}'\\)`), label)
  assert.match(box, /draft\.captions > 0 &&/, 'the caption row only with a caption')
  const save = body(box, '  async function save(): Promise<void> {', '\n  }\n')
  assert.match(save, /if \(drop !== draft\.drop\) await trackWrite\(window\.morse\.setForwardDraftDrop\(accountUid, draft\.chatId, drop\)\)/)
  assert.doesNotMatch(box.replace(save, ''), /setForwardDraftDrop/, 'nothing else applies the option: the rows only change the preview')
  assert.match(box, /if \(event\.key === 'Enter' && !event\.isComposing\) \{ event\.preventDefault\(\); void save\(\) \}/)
  assert.match(box, /showForwardDraftBox\(accountUid, \{ \.\.\.draft, drop \}\)/, '«받는 이 바꾸기» carries the option not saved')
  assert.match(box, /window\.morse\.clearForwardDraft\(accountUid, draft\.chatId\)/)
  assert.match(box, /tr\('보낸 이 이름을 숨기면 이 메시지는 내가 보낸 것처럼 보입니다\.'\)/)
  assert.match(box, /tr\('보낸 이 이름을 숨기면 이 메시지들은 내가 보낸 것처럼 보입니다\.'\)/)
})

test('the share box writes the carried option before it moves or sends the draft', () => {
  assert.match(share, /if \(draft\) await window\.morse\.setForwardDraftDrop\(accountUid, draft\.chatId, draft\.drop\)/)
})

test('main · preload · model: the preview, read as a send reads, and its key in the media routing', () => {
  assert.match(index, /handle\('forward-draft-preview', \(uid, chatId\) => \{/)
  assert.match(index, /handle\('close-forward-draft-preview', \(uid, chatId\) =>/)
  for (const name of ['forward-draft-preview', 'close-forward-draft-preview']) assert.match(preload, new RegExp(`'morse:${name}'`), name)
  assert.match(model, /forwardDraftPreview\(accountUid: string, chatId: string\): Promise<ChatMessage\[\]>/)
  assert.match(model, /closeForwardDraftPreview\(accountUid: string, chatId: string\): Promise<void>/)
  assert.match(session, /async forwardDraftPreview\(chatId: string\): Promise<ChatMessage\[\]> \{[\s\S]*?await this\.readForwardDraft\(held, /)
  assert.match(session, /async sendForwardDraft\([\s\S]*?await this\.readForwardDraft\(held, /, 'the send reads the same way')
  const route = body(session, '  private mediaResourceFor(chatId: string, request: MediaRequest) {', '\n  }\n')
  assert.match(route, /const preview = this\.forwardPreview\.resource\(chatId, request\)\s+if \(preview\) return preview/)
})

test('the words are in both tables', () => {
  for (const key of ['메시지 전달', '메시지 {0}개 전달', '전달하지 않기', '보낸 이 이름을 숨기면 이 메시지는 내가 보낸 것처럼 보입니다.', '보낸 이 이름을 숨기면 이 메시지들은 내가 보낸 것처럼 보입니다.', '전달 미리보기를 불러오지 못했습니다.']) {
    assert.ok(key in en && key in ru, key)
  }
})
