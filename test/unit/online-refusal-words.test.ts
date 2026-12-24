import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as deferredSend from '../../src/renderer/src/history/deferred-send'
import type { DeferredItem } from '../../src/shared/deferred-send'
import { setLanguage } from '../../src/shared/i18n'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// Review 11-24 18:2x (N-36 §1-4 덧 11-24): the words for a refused «send when online» row, decided by the review (not waiting
// for iOS's draft). As Android shows them: under the row's state, and before the text of the box its press opens. No reason,
// one this app does not know, or a create the rules refused: «보내지 못했어요» / «메시지를 보내지 못했어요.» as today.
// notDirect names the menu row as Desktop calls it now («온라인시 보내기»); en quotes it “…” as iOS and Android do (review 19:0x),
// ko and ru «…». ru as iOS's §1-4 (review 19:0x).
// Read off the module so that a missing export fails these tests rather than the whole run's build.
const deferredRefusalText = (item: DeferredItem): string => {
  const words = (deferredSend as Record<string, unknown>).deferredRefusalText
  assert.equal(typeof words, 'function', 'deferredRefusalText')
  return (words as (item: DeferredItem) => string)(item)
}
const row = (over: Partial<DeferredItem>): DeferredItem => ({ id: 'B', kind: 'online', text: 'hi', scheduledAt: null, status: 'failed', retry: false, ...over })

test('each reason says why, in Korean', () => {
  setLanguage('ko')
  assert.equal(deferredRefusalText(row({ refusal: 'recipientHidden' })), '상대의 접속 시간을 볼 수 없어 보내지 못했어요')
  assert.equal(deferredRefusalText(row({ refusal: 'recipientGone' })), '삭제된 계정이라 보내지 못했어요')
  assert.equal(deferredRefusalText(row({ refusal: 'notDirect' })), '이 대화에서는 «온라인시 보내기»를 쓸 수 없어요')
})

test('and in English, as the review wrote them', () => {
  setLanguage('en')
  try {
    assert.equal(deferredRefusalText(row({ refusal: 'recipientHidden' })), 'Couldn\'t send: you can\'t see when they were last online')
    assert.equal(deferredRefusalText(row({ refusal: 'recipientGone' })), 'Couldn\'t send: this account was deleted')
    assert.equal(deferredRefusalText(row({ refusal: 'notDirect' })), '“Send when online” isn\'t available in this chat')
  } finally { setLanguage('ko') }
  for (const key of ['상대의 접속 시간을 볼 수 없어 보내지 못했어요', '삭제된 계정이라 보내지 못했어요', '이 대화에서는 «{0}»를 쓸 수 없어요'])
    assert.ok((ru as Record<string, string>)[key], `ru: ${key}`)
  assert.equal((en as Record<string, string>)['이 대화에서는 «{0}»를 쓸 수 없어요'], '“{0}” isn\'t available in this chat')
})

test('no reason, or a row not refused: nothing more than today', () => {
  setLanguage('ko')
  assert.equal(deferredRefusalText(row({})), '')
  assert.equal(deferredRefusalText(row({ status: 'waiting', refusal: 'recipientHidden' })), '')
})

test('where it shows: under the row\'s state, and before the text of the box the row\'s cancel opens', () => {
  const widget = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(widget, /<small className=\{item\.status === 'failed' \? 'error' : undefined\}>(?:\{item\.silent && [^}]*\} className=\"deferred-silent\" [^>]*\/>\})?\{when\}\{deferredStateText\(item\)\}<\/small>\n\s+\{refusal && <small className="deferred-refusal">\{refusal\}<\/small>\}/)
  assert.match(widget, /const refusal = deferredRefusalText\(item\)/)
  assert.match(widget, /text: \(refusal \? `\$\{refusal\}\\n` : ''\) \+ tr\('아직 대기 중인 메시지만 취소할 수 있어요\. 이미 보냈다면 취소로 지워지지 않아요\.'\)/)
})
