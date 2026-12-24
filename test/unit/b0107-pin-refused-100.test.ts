import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { pinForAllFailureText } from '../../src/main/accounts/pinned-messages'

// #100 (review 12-17 04:3x ①, 1-07): a pin or unpin for everyone the server's rules refused for certain (permission denied —
// 9f19c41f, the server's 1-19) says why, in the three apps' one wording (iOS 6fff5ab4 MorsePinPermission.refusalText,
// chat.pinForAllNotAllowed); the bar still goes back (forgetExpected). Any other failure keeps its words.
const refused = { uncertain: false, code: 7 }
const notAllowed = '이 대화에서는 모두에게 고정할 수 없어요.'

test('#100: a pin for everyone the server refused for certain says it cannot be done in this chat', () => {
  assert.equal(pinForAllFailureText(refused, true), notAllowed)
})

test('#100: an unpin for everyone the server refused for certain says the same (iOS 6fff5ab4 takes both)', () => {
  assert.equal(pinForAllFailureText(refused, false), notAllowed)
})

test('#100: every other failure keeps its words — another certain refusal, an uncertain one, and an error with no code', () => {
  assert.equal(pinForAllFailureText({ uncertain: false, code: 9 }, true), '메시지를 모두에게 고정하지 못했습니다.')
  assert.equal(pinForAllFailureText({ uncertain: false, code: 5 }, false), '고정을 해제하지 못했습니다.')
  assert.equal(pinForAllFailureText({ uncertain: true, code: 0 }, true), '고정 결과를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.')
  assert.equal(pinForAllFailureText({ uncertain: true, code: 7 }, true), '고정 결과를 확인하지 못했습니다. 잠시 후 다시 확인해 주세요.')
  assert.equal(pinForAllFailureText(new Error('x'), true), '메시지를 모두에게 고정하지 못했습니다.')
  assert.equal(pinForAllFailureText(null, false), '고정을 해제하지 못했습니다.')
})

test('#100: the words are iOS\'s in English and Russian, and Android\'s in Japanese', () => {
  const words = (lang: string): Record<string, string> => JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
  assert.equal(words('en')[notAllowed], 'You can\'t pin messages for everyone in this chat.')
  assert.equal(words('ru')[notAllowed], 'В этом чате нельзя закреплять сообщения для всех.')
  assert.equal(words('ja')[notAllowed], 'このチャットでは全員にピン留めできません。')
})

test('#100: the session\'s pin for everyone takes its failure words from there, after the bar goes back', () => {
  const source = readFileSync('src/main/accounts/session.ts', 'utf8')
  const body = source.slice(source.indexOf('async pinMessage(request: PinMessageRequest)'), source.indexOf('jumpPinned(chatId: string'))
  assert.match(body, /catch \(error\) \{\n\s+this\.pins\.forgetExpected\(request\.messageId\)\n\s+throw new Error\(pinForAllFailureText\(error, request\.pin\)\)/)
})
