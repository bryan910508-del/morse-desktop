import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as held from '../../src/main/accounts/forward-drafts'
import type { ChatMessage } from '../../src/shared/model'

// F-forward: the forward waiting in a chat's field is held in memory, per account and chat, as tdesktop's
// History::_forwardDrafts (history.h:724; nothing under storage/ writes it — an app restarted has none). It is taken away
// by × at once (cancelFieldAreaState, history_widget.cpp:10830-10831), by its own send, and by «받는 이 바꾸기», which
// moves it (draft_options.cpp:1053-1060).
const source = (messageId: string) => ({ chatId: 'chat-a', messageId, version: '1:0' })
const items = [{ sender: '민수', kind: 'text' as const, text: '안녕', caption: '' }]

test('held per chat, told when it changes, and cleared only as the draft it was', () => {
  const changed: string[] = []
  const drafts = new held.ForwardDrafts(chatId => changed.push(chatId))
  assert.equal(drafts.view('chat-b'), null)
  const view = drafts.set('chat-b', { sourceChatId: 'chat-a', sources: [source('m1')], items })
  assert.deepEqual([view.chatId, view.count, view.drop, view.from], ['chat-b', 1, null, '민수'], 'names kept to begin with (PreserveInfo, data_types.h:405)')
  assert.deepEqual(changed, ['chat-b'])
  assert.equal(drafts.setDrop('chat-b', 'names')!.drop, 'names')
  const revision = drafts.get('chat-b')!.revision
  drafts.set('chat-b', { sourceChatId: 'chat-a', sources: [source('m2')], items })
  assert.equal(drafts.clear('chat-b', revision), false, 'a send of the draft replaced since does not take the new one away')
  assert.equal(drafts.get('chat-b')!.sources[0]!.messageId, 'm2')
  assert.equal(drafts.get('chat-b')!.drop, null, 'a new forward starts with the names kept')
  assert.equal(drafts.clear('chat-b'), true)
  assert.equal(drafts.view('chat-b'), null)
})

test('«받는 이 바꾸기» to one chat moves the draft there, its option with it', () => {
  const drafts = new held.ForwardDrafts(() => {})
  drafts.set('chat-b', { sourceChatId: 'chat-a', sources: [source('m1')], items })
  drafts.setDrop('chat-b', 'namesAndCaptions')
  const moved = drafts.move('chat-b', 'chat-c')!
  assert.deepEqual([moved.chatId, moved.drop], ['chat-c', 'namesAndCaptions'])
  assert.equal(drafts.view('chat-b'), null)
  assert.equal(drafts.move('chat-x', 'chat-c'), null)
})

const message = (id: string, ms: number): ChatMessage => ({ id, position: { seconds: ms, nanoseconds: 0, id } } as unknown as ChatMessage)
test('at the send the messages are read again: one deleted since is left out, the rest keep their order', async () => {
  const read = async (messageId: string) => messageId === 'gone' ? null : { message: message(messageId, messageId === 'm1' ? 1 : 2), resources: [] }
  const sources = await held.readDraftSources([source('m2'), source('gone'), source('m1')], read)
  assert.deepEqual(sources.map(value => value.message.id), ['m1', 'm2'])
  assert.deepEqual(await held.readDraftSources([source('gone')], read), [])
})

const session = readFileSync('src/main/accounts/session.ts', 'utf8')
test('main: the draft is set from the open chat, and sent by reading its messages from the server again', () => {
  const set = session.slice(session.indexOf('  setForwardDraft(chatId: string'), session.indexOf('  forwardDraft(chatId: string'))
  assert.match(set, /this\.contextMessage\(source\.chatId, source\.messageId, source\.version\)/, 'only messages of the open chat that may be forwarded')
  assert.match(set, /this\.forwardDestination\(chatId\)/, 'into a chat this account may send to')
  const send = session.slice(session.indexOf('  async sendForwardDraft(chatId: string'), session.indexOf('  // A message forwarded into rooms, from a chat or from another room.'))
  assert.match(send, /await this\.readForwardDraft\(held, signal\)/)
  // The reading itself, shared with the options box's preview (F-forward «검토 정함 4»).
  const read = session.slice(session.indexOf('  private async readForwardDraft('), session.indexOf('  async forwardDraftPreview('))
  assert.match(read, /dialog = this\.index\.get\(held\.sourceChatId\)[\s\S]*await readMessage\(reader, dialog, messageId, signal\)/)
  assert.match(read, /readDraftSources\(/)
  assert.match(send, /this\.delivery\.enqueueForwardBatch\(request,/, 'the queue every forward into a chat takes')
  assert.match(send, /this\.forwardDrafts\.clear\(chatId, held\.revision\)/, 'the field empties once the copies are queued')
})
