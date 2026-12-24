import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { fitsAtOnce, forwardBatchRequest } from '../../src/shared/forward-batch'
import { textForwardBatchRequest } from '../../src/shared/forward-text-batch'

// Review 11-27 11:5x ③: the 1-21 lift keeps the device queue's 100 (a forward of one message reaches a hundred chats). A
// forward that alone is more than the queue holds — ten messages into eleven chats, or a channel post whose copies are
// several messages, into many chats — was refused with «전송 대기 메시지는 100개까지 보관할 수 있습니다. 대기 목록을
// 정리한 뒤…» (outbox.ts enqueueShareText · enqueueForwardTexts · enqueueForwardBatch): a list to tidy that may be empty.
// Now it says why — more than can go at once — before anything is prepared, and how to make it fit.
// Review 12-23 (1-21 rejoin, backlog #2): on 1-21 the bound is twenty again — the lift waits for the server's pacing in
// production and lives on the March line, where this file's hundred stands. b0121-forward-cap-as-shipped.
const key = '한 번에 보낼 수 있는 양을 넘었어요. 메시지나 대화를 줄여 모두 {0}개 이내로 골라 주세요.', words = key.replace('{0}', '200')
const source = (id: string) => ({ chatId: 'src1', messageId: id, version: '1700000000:0' })
const batch = (messages: number, chats: number) => ({ id: 'op1', sources: Array.from({ length: messages }, (_, i) => source(`m${i}`)),
  targets: Array.from({ length: chats }, (_, i) => ({ chatId: `c${i}`, messageIds: Array.from({ length: messages }, (_, j) => `n${i}_${j}`) })) })

test('one forward that alone is more than the queue holds is told so, by its count, before anything is prepared', () => {
  // Review 12-20 17:2x 1: forwards have their own places, as many as can be chosen (ten messages, a hundred chats).
  // 1-21: ten messages into twenty chats (b0121-forward-cap-as-shipped).
  assert.doesNotThrow(() => fitsAtOnce(200))
  assert.throws(() => fitsAtOnce(201), (error: Error) => error.message === words)
  assert.equal(forwardBatchRequest(batch(10, 10)).targets.length, 10)
  assert.equal(forwardBatchRequest(batch(10, 20)).targets.length, 20)
  assert.equal(textForwardBatchRequest(batch(2, 20)).targets.length, 20)
  assert.throws(() => textForwardBatchRequest(batch(2, 21)))
})

test('a channel post\'s share counts its copies in every chat; the words are in en and ru', () => {
  const outbox = readFileSync('src/main/messaging/outbox.ts', 'utf8')
  const share = outbox.slice(outbox.indexOf('  async enqueueShareText('), outbox.indexOf('  async enqueueForwardTexts('))
  assert.match(share, /fitsAtOnce\(chats\.targets\.reduce\(\(sum, target\) => sum \+ \(channelCopies\?\.copies\[target\.chatId\]\?\.length \?\? 1\), 0\)\)/)
  for (const [file, text] of [['src/shared/i18n/en.json', "That's more than can go at once. Choose fewer messages or chats — {0} in all at most."], ['src/shared/i18n/ru.json', 'Это больше, чем можно отправить за раз. Выберите меньше сообщений или чатов — всего не более {0}.']] as const)
    assert.equal((JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)[key], text, file)
})
