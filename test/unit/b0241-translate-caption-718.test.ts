import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mock, test } from 'node:test'
import { useState } from 'react'
import type { ChatMessage } from '../../src/shared/model'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import { mediaCaption } from '../../src/main/media/media-document'
import { forwardMediaDigest } from '../../src/main/storage/forward-media-table'

// #718: «대화 전체 번역» left a message for good after one failure, and after an edit; a long caption was cut without a word.
const calls: string[][] = []
let answer: (ids: string[]) => Record<string, unknown> = () => ({})
let gate: () => Promise<boolean> = async () => true
const single: string[] = []
;(globalThis as unknown as { window: unknown }).window = { morse: {
  translateMessages: async (_uid: string, _chat: string, ids: string[]) => { calls.push(ids); return answer(ids) },
  translationGate: () => gate(),
  translateMessage: async (_uid: string, _chat: string, id: string) => { single.push(id); return { status: 'translated', text: `T:${id}` } }
} }
const message = (id: string, text = `hello ${id}`): ChatMessage => ({ id, chatId: 'c', senderId: 'peer', kind: 'text', text } as unknown as ChatMessage)
const settle = async (): Promise<void> => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)) }
const failed = (ids: string[]) => Object.fromEntries(ids.map(id => [id, { status: 'failed' }]))

test('a failed translation is asked again after a while, a few times, and at once after an edit', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  try {
    const translations = await import('../../src/renderer/src/app/translations')
    const ask = async (text?: string): Promise<void> => { translations.autoTranslate('a', 'c', [message('m', text)], true); await settle() }
    answer = failed
    await ask(); await ask()
    assert.equal(calls.length, 1, 'not again and again')
    mock.timers.tick(30_001); await ask()
    assert.equal(calls.length, 2, 'after the first wait')
    mock.timers.tick(30_001); await ask()
    assert.equal(calls.length, 2, 'the second wait is longer')
    mock.timers.tick(90_000); await ask()
    assert.equal(calls.length, 3)
    mock.timers.tick(600_001); await ask()
    assert.equal(calls.length, 4)
    mock.timers.tick(100_000_000); await ask()
    assert.equal(calls.length, 4, 'then left, while the text stays')
    answer = ids => Object.fromEntries(ids.map(id => [id, { status: 'translated', text: `T:${id}` }]))
    await ask('hello, edited')
    assert.equal(calls.length, 5, 'an edited message is asked at once')
    assert.ok(translations.translationShown('a', 'c', 'm', 'hello, edited', true))
  } finally { mock.timers.reset() }
})
test('a text of this window\'s language is not asked again until it changes; a gate that failed is', async () => {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 })
  try {
    const translations = await import('../../src/renderer/src/app/translations')
    let gates = 0
    const ask = async (id: string, text?: string): Promise<void> => { translations.autoTranslate('a', 'd', [message(id, text)]); await settle() }
    gate = async () => { gates++; return false }
    await ask('s'); mock.timers.tick(100_000_000); await ask('s')
    assert.equal(gates, 1)
    gate = async () => { gates++; return true }
    await ask('s', 'bonjour')
    assert.deepEqual([gates, single], [2, ['s']])
    gate = async () => { gates++; throw new Error('helper gone') }
    await ask('g'); await ask('g'); assert.equal(gates, 3)
    gate = async () => { gates++; return true }
    mock.timers.tick(30_001); await ask('g')
    assert.deepEqual([gates, single], [4, ['s', 'g']])
  } finally { mock.timers.reset() }
})

const document = (key: string, text: string) => ({ name: 'x', fields: { [key]: { stringValue: text } } } as unknown as FirestoreDocument)
test('a caption is read as long as a message is', () => {
  const long = '가'.repeat(12_000)
  assert.equal(mediaCaption(document('imageCaption', long), 'image'), long)
  assert.equal(mediaCaption(document('videoCaption', ` ${long} `), 'video'), long)
  assert.equal(mediaCaption(document('imageCaption', 'x'.repeat(29_999) + '😀' + 'y'), 'image').length, 29_999, 'cut between characters past that')
  assert.equal(mediaCaption(document('fileName', long), 'file'), '')
})
test('and forwarded as long', () => {
  const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9])
  const media = (caption: string) => ({ kind: 'image' as const, metadata: {}, caption, isSilent: false, blind: false,
    parts: [{ name: 'a.jpg', contentType: 'image/jpeg', extension: 'jpg', bytes, sha256: createHash('sha256').update(bytes).digest('hex'), md5: createHash('md5').update(bytes).digest('base64') }] })
  assert.match(forwardMediaDigest(media('가'.repeat(12_000)) as never), /^[a-f0-9]{64}$/)
  assert.throws(() => forwardMediaDigest(media('가'.repeat(30_001)) as never))
})

test('an edit while the old text is being translated is asked for after it; one of the same length is seen', async () => {
  const translations = await import('../../src/renderer/src/app/translations'), { createElement } = await import('react'), { renderToStaticMarkup } = await import('react-dom/server')
  const turn = (): number => { let now = -1; const Probe = (): null => { now = translations.useAutoTranslateTurn(); return null }; renderToStaticMarkup(createElement(Probe)); return now }
  for (const server of [true, false]) {
    calls.length = 0; single.length = 0
    let let1: () => void = () => {}; const held = new Promise<void>(resolve => { let1 = resolve }), room = server ? 'e' : 'f'
    ;(globalThis as unknown as { window: { morse: Record<string, unknown> } }).window.morse.translateMessages = async (_uid: string, _chat: string, ids: string[]) => { calls.push(ids); if (calls.length === 1) await held; return Object.fromEntries(ids.map(id => [id, { status: 'translated', text: `T${calls.length}` }])) }
    gate = async () => { if (!single.length) await held; return true }
    const ask = (text: string): void => translations.autoTranslate('a', room, [message('m', text)], server), before = turn()
    ask('at 7'); await settle(); ask('at 8'); await settle(); assert.equal(turn(), before); let1(); await settle()
    assert.equal(turn(), before + 1, 'the history is told to ask again'); ask('at 8'); await settle()
    assert.ok(translations.translationShown('a', room, 'm', 'at 8', true), server ? 'server' : 'device'); assert.equal(turn(), before + 1, 'once')
  }
  const turns: number[] = [], texts = [['at 7'], ['at 7'], ['at 8'], ['at 8', 'b'], ['at 8']]
  const Same = (): null => { const [at, set] = useState(0); turns.push(translations.useTextsTurn(texts[at]!.map((text, index) => message(String(index), text)))); if (at < texts.length - 1) set(at + 1); return null }
  renderToStaticMarkup(createElement(Same)); assert.deepEqual(turns.map(each => each - turns[0]!), [0, 0, 1, 2, 3])
})
