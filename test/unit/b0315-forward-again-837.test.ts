import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inquiryCopyId } from '../../src/main/accounts/inquiry-copy-id'
import { AccountSession } from '../../src/main/accounts/session'
import { forwardToRooms } from '../../src/shared/forward-rooms'
import { OwnWords } from '../../src/shared/own-words'
import type { InquiryForwardOutcome, InquiryForwardRequest } from '../../src/shared/channel-inquiries'

// #837: a forward to several places that reached only some said «메시지를 전달하지 못했습니다.», and pressed again went to the first ones twice. Now it says how
// many it reached, keeps only the rest chosen, and a copy already in a room (or waiting to go there) stays one.
const roomMessageId = /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-[89AB][0-9A-F]{3}-[0-9A-F]{12}$/

test('the same press gives a room the same message id, another room, part or press another', () => {
  const id = inquiryCopyId('op-0', 'c1_u1', 0)
  assert.match(id, roomMessageId, 'the form the room\'s queue takes')
  assert.equal(inquiryCopyId('op-0', 'c1_u1', 0), id)
  const others = [inquiryCopyId('op-1', 'c1_u1', 0), inquiryCopyId('op-0', 'c1_u2', 0), inquiryCopyId('op-0', 'c1_u1', 1)]
  assert.equal(new Set([id, ...others]).size, 4)
  for (let part = 0; part < 200; part++) assert.match(inquiryCopyId('op', 'c1_u1', part), roomMessageId)
})

function session(refuse: Record<string, Error>) {
  const sent: string[] = []
  const fake = { closed: false, locked: false, inquiryForward: null, credentials: { signal: new AbortController().signal }, events: { forwardProgress: () => {} },
    forwardContentSource: () => ({ message: { kind: 'text', text: '안녕', serverConfirmed: true, readEligible: true, encrypted: false, system: false, version: '1' } }),
    channelInquiries: { deliverForward: async (inquiryId: string, _content: unknown, validate: () => void, _source: unknown, copyId: (part: number) => string) => {
      validate(); if (refuse[inquiryId]) throw refuse[inquiryId]
      sent.push(`${inquiryId} ${copyId(0)}`)
    } } }
  const forward = (request: InquiryForwardRequest): Promise<InquiryForwardOutcome> => AccountSession.prototype.forwardToInquiries.call(fake as never, request)
  return { sent, fake, forward }
}
const request: InquiryForwardRequest = { id: 'op-0', source: { chatId: 'chat1', messageId: 'M1', version: '1' } as never, inquiryIds: ['a_1', 'b_1', 'c_1'] }

test('main: a room that is not reached does not stop the others, and is named with the reason', async () => {
  const refuse: Record<string, Error> = { b_1: new OwnWords('문의를 찾을 수 없습니다.') }
  const { sent, forward } = session(refuse)
  assert.deepEqual(await forward(request), { failed: ['b_1'], message: '문의를 찾을 수 없습니다.' })
  assert.deepEqual(sent.map(line => line.split(' ')[0]), ['a_1', 'c_1'])
  delete refuse.b_1
  assert.deepEqual(await forward(request), { failed: [], message: '' })
  assert.deepEqual(sent.slice(2).filter(line => sent.slice(0, 2).includes(line)).length, 2, 'the two that have it are asked for under the ids they have')
})

test('main: a reason that is not the app\'s own words is not shown, and a locked screen ends it', async () => {
  const first = session({ a_1: new TypeError('x is undefined') })
  assert.equal((await first.forward(request)).message, '메시지를 전달하지 못했습니다.')
  const second = session({})
  second.fake.channelInquiries.deliverForward = async () => { second.fake.locked = true; throw new Error('late') }
  await assert.rejects(second.forward(request), /화면 잠금/)
  assert.equal(second.fake.inquiryForward, null)
})

test('several messages: a room one did not reach takes none after it; the rest go on', async () => {
  const asked: string[] = []
  const result = await forwardToRooms(3, ['a', 'b'], async (index, rooms) => { asked.push(`${index}:${rooms.join('')}`); return { failed: index === 1 ? ['b'] : [], message: index === 1 ? 'B 는 안 됨' : '' } }, () => 'x')
  assert.deepEqual(asked, ['0:ab', '1:ab', '2:a'])
  assert.deepEqual(result, { missed: ['b'], why: 'B 는 안 됨' })
  assert.deepEqual(await forwardToRooms(2, ['a', 'b'], async index => { if (index) throw new Error('cut'); return { failed: [], message: '' } }, () => '끊김'), { missed: ['a', 'b'], why: '끊김' },
    'one that broke off reached nobody for sure: all are asked again, under the ids they have')
  assert.deepEqual(await forwardToRooms(2, [], async () => { throw new Error('never') }, () => 'x'), { missed: [], why: '' })
})

test('the box keeps only what is left chosen, and sends the same ids when pressed again', () => {
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  assert.match(box, /setSelected\(\[\]\); setSelectedRooms\(missed\)/)
  assert.match(box, /if \(selected\.length\) \{ await forwardToChats\(silent\); chatsOperation\.current = crypto\.randomUUID\(\); copies\.current\.clear\(\) \}/)
  assert.doesNotMatch(box, /targets: selected\.map\(chatId => \(\{ chatId, messageIds?: (messages\.map\(\(\) => )?crypto\.randomUUID/)
  assert.match(box, /tr\('대화 \{0\}곳에 전달했고, \{1\}곳에는 전달하지 못했어요\.', \[went, missed\.length\]\)/)
})
