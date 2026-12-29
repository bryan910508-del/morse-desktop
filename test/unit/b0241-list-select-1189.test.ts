import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { between, everyChat, isEveryChat, listActions, type ListRow } from '../../src/shared/list-selection'
import type { ChatFolder } from '../../src/shared/chat-folders'
import type { DialogSummary } from '../../src/shared/model'

// #1189 (the user, 12-28; contracts/1189-desktop-list-select.md): several chats of the list chosen at once, by the iPhone's rules.
const asked: { what: string; id: string; value: boolean; version: string }[] = [], answers = new Map<string, unknown>(), toasts: string[] = []
const answer = (id: string): unknown => { const given = answers.get(id); if (given instanceof Error) throw given; return given ?? 'saved' }
;(globalThis as unknown as { window: unknown }).window = { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), morse: {
  onEvent: () => () => {}, language: 'ko',
  setDialogPin: async (_uid: string, request: { chatId: string; pinned: boolean; version: string }) => { asked.push({ what: 'pin', id: request.chatId, value: request.pinned, version: request.version }); return answer(request.chatId) },
  setManualUnread: async (_uid: string, request: { chatId: string; markedUnread: boolean; version: string }) => { asked.push({ what: 'unread', id: request.chatId, value: request.markedUnread, version: request.version }); return answer(request.chatId) },
  checkDialogPin: async (_uid: string, chatId: string) => { asked.push({ what: 'check', id: chatId, value: true, version: '' }) }, checkManualUnread: async () => {},
  setChatFlags: async (_uid: string, chatId: string, patch: { archived: boolean }) => { asked.push({ what: 'archive', id: chatId, value: patch.archived, version: '' }); return answer(chatId) },
  deleteChat: async (_uid: string, chatId: string, everyone: boolean) => { asked.push({ what: 'delete', id: chatId, value: everyone, version: '' }); return answer(chatId) },
  leaveGroup: async (_uid: string, request: { chatId: string; owner: boolean; version: string }) => { asked.push({ what: 'leave', id: request.chatId, value: request.owner, version: request.version }); return answer(request.chatId) },
  discussionRowDeparture: async (_uid: string, chatId: string) => ({ chatId, channelId: 'ch', version: '1:0' }),
  resolveDiscussionDeparture: async (_uid: string, given: { chatId: string }) => ({ chatId: given.chatId, version: '7:0', title: 't', owner: false, participantCount: 3 })
} }
;(globalThis as unknown as { document: unknown }).document = { hasFocus: () => true, addEventListener() {}, documentElement: { style: {} }, querySelector: () => null }
;(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: () => null, setItem() {}, removeItem() {} }
const load = async () => ({ list: await import('../../src/renderer/src/dialogs/dialog-overrides'), act: await import('../../src/renderer/src/dialogs/list-select-actions'), ui: await import('../../src/renderer/src/app/ui') })

const chat = (id: string, more: Partial<ListRow> = {}): ListRow => ({ id, kind: 'chat', pinned: false, unread: false, archived: false, ...more })
const rows: ListRow[] = [{ ...chat('notes', { pinned: true }), kind: 'notes' }, chat('a', { pinned: true }), { ...chat('sub', { unread: true }), kind: 'channel' }, chat('b', { unread: true }), chat('own', { alone: true }), chat('secret', { secret: true }), chat('news', { service: true })]
const act = (...ids: string[]) => listActions(rows, new Set(ids))
const dialog = (id: string, more: Partial<DialogSummary> = {}): DialogSummary => ({ id, kind: 'direct', title: id, participantUids: ['me', id], pinned: false, pinVersion: '1:0', version: '2:0', unreadCount: 0, markedUnread: false, archived: false, ...more }) as unknown as DialogSummary

test('#1189-1 «모두» takes the chats alone; the notes, a channel and the room with oneself are chosen one by one', () => {
  assert.deepEqual(everyChat(rows), ['a', 'b', 'secret', 'news'])
  assert.equal(isEveryChat(rows, new Set(everyChat(rows))), true); assert.equal(isEveryChat(rows, new Set([...everyChat(rows), 'own'])), false); assert.equal(isEveryChat([], new Set()), false)
  assert.deepEqual(between(rows, 'b', 'a'), ['a', 'sub', 'b']); assert.deepEqual(between(rows, null, 'b'), ['b']); assert.deepEqual(between(rows, 'gone', 'b'), ['b'])
})

test('#1189-2 nothing chosen: only «모두 읽음», of every row with something unread', () => {
  const none = act()
  assert.deepEqual(none.read, { to: 'read', all: true, ids: ['sub', 'b'] })
  assert.deepEqual([none.pin.ids, none.folder.ids, none.archive.ids, none.remove.ids], [[], [], [], []])
  assert.deepEqual([none.pin.pins, none.archive.archives], [true, true], 'the buttons keep their usual words')
})

test('#1189-3 read what is unread, else mark unread; a secret chat, the notes and one\'s own room are passed over', () => {
  assert.deepEqual(act('a', 'b', 'secret').read, { to: 'read', all: false, ids: ['b'] })
  assert.deepEqual(act('a', 'secret', 'own', 'notes').read, { to: 'unread', all: false, ids: ['a'] })
  assert.deepEqual(act('secret').read.ids, [])
})

test('#1189-4 pins those still loose, the lowest first; all pinned, lets them go; a folder pins its chats alone', () => {
  assert.deepEqual(act('a', 'sub', 'b', 'secret').pin, { pins: true, ids: ['b', 'sub'] })
  assert.deepEqual(act('notes', 'a').pin, { pins: false, ids: ['a', 'notes'] })
  assert.deepEqual(act('secret').pin, { pins: true, ids: [] })
  assert.deepEqual(listActions(rows, new Set(['sub', 'b']), true).pin.ids, ['b'])
})

test('#1189-5 the folder, the archive and the deletion are off where the iPhone\'s are', () => {
  assert.deepEqual(act('a', 'sub', 'notes', 'secret', 'own').folder.ids, ['a', 'own'])
  assert.deepEqual(act('a', 'news', 'sub').archive, { archives: true, ids: ['a', 'sub'] })
  assert.deepEqual(act('news').archive.ids, []); assert.deepEqual(act('a', 'notes').archive.ids, [])
  assert.deepEqual(listActions([chat('x', { archived: true })], new Set(['x'])).archive, { archives: false, ids: ['x'] })
  assert.deepEqual(act('a', 'secret', 'news').remove.ids, ['a', 'secret', 'news'])
  for (const with_ of ['sub', 'notes', 'own']) assert.deepEqual(act('a', with_).remove.ids, [], with_)
})

test('#1189-6 pins go one after another, shown at once; a refused one goes back and is answered, one unanswered is asked about last', async () => {
  const { list, ui } = await load(); asked.length = 0; answers.clear(); toasts.length = 0
  answers.set('b', 'rejected'); answers.set('c', 'uncertain'); answers.set('d', new Error('locked'))
  const a = dialog('a'), b = dialog('b'), c = dialog('c'), d = dialog('d'), order: string[] = []
  const done = list.changeChats('me', 'pinned', true, [a, b, () => { order.push(asked.map(each => each.id).join('')) }, c, d])
  for (const each of [a, b, c, d]) assert.equal(list.dialogFlags('me', each).pinned, true, each.id)
  assert.ok(list.pinRank('me', a) < list.pinRank('me', b) && list.pinRank('me', b) < list.pinRank('me', c), 'the later stands higher')
  assert.deepEqual(await done, ['b', 'd']); assert.deepEqual(order, ['ab'], 'a row of this device takes its turn')
  assert.deepEqual(asked.map(each => each.what + each.id), ['pina', 'pinb', 'pinc', 'pind', 'checkc'])
  assert.deepEqual([a, b, c, d].map(each => list.dialogFlags('me', each).pinned), [true, false, false, false])
  assert.equal(ui.ui().toasts.length, 0, 'the one who asked says it, once')
  // The answer's snapshot, which says a refusal of a single pin, says none of these while they go.
  list.reconcileDialogs('me', [dialog('a', { pinned: true, pinVersion: '3:0' })]); assert.equal(list.dialogFlags('me', dialog('a', { pinned: true, pinVersion: '3:0' })).pinned, true)
})

test('#1189-7 archive and deletion: what failed is answered, the rest went; a group and a discussion room are left', async () => {
  const { act: run } = await load(); asked.length = 0; answers.clear(); answers.set('b', new Error('no'))
  assert.deepEqual(await run.archiveChats('me', [dialog('a'), dialog('b')], true), ['b'])
  asked.length = 0
  const chats = [dialog('a'), dialog('b'), dialog('g', { kind: 'group', createdBy: 'me' }), dialog('r', { kind: 'group', discussion: true, channelId: 'ch' })]
  assert.deepEqual(await run.removeChats('me', chats), ['b'])
  assert.deepEqual(asked.map(each => [each.what, each.id, each.value]), [['delete', 'a', false], ['delete', 'b', false], ['leave', 'g', true], ['leave', 'r', false]])
  assert.equal(asked[3]!.version, '7:0')
})

test('#1189-8 a folder is saved once with all of them; taken out, one it holds by its kind is left out', async () => {
  const { act: run } = await load(), folder = { id: 'f', name: 'f', emoji: '', order: 0, chatIds: ['a'], excludeChatIds: ['b'], pinnedChatIds: ['a'], includeContacts: false, includeNonContacts: true, includeGroups: false, includeChannels: false,
    excludeMuted: false, excludeRead: false, excludeArchived: false } as unknown as ChatFolder
  const context = { uid: 'me', contacts: new Set<string>() }, both = [dialog('a'), dialog('b')]
  assert.equal(run.holdsAll(folder, both), false); assert.equal(run.holdsAll(folder, [both[0]!]), true)
  const put = run.chatsInFolder(folder, both, true, context); assert.deepEqual([put.chatIds, put.excludeChatIds], [['a', 'b'], []])
  const out = run.chatsInFolder(put, both, false, context); assert.deepEqual([out.chatIds, out.pinnedChatIds, out.excludeChatIds], [[], [], ['a', 'b']])
})

test('#1189-9 the question says which rooms are left', async () => {
  const { act: run } = await load()
  assert.deepEqual(run.manyDeleteWords([chat('a'), chat('b')]), { text: '고른 대화 2개를 삭제할까요?', confirm: '나에게만 삭제' })
  const mixed = run.manyDeleteWords([chat('a'), chat('g', { leaves: 'group' }), chat('r', { leaves: 'discussion' })])
  assert.equal(mixed.confirm, '삭제하고 나가기'); assert.match(mixed.text, /그룹 1개와 채널 토론방 1개에서는 나가요/);
})

test('#1189-10 the list: the menu begins it, another folder, a search or the lock ends it, Esc before the window\'s own, no drag meanwhile', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.equal([...widget.matchAll(/ chooseEntry\(/g)].length, 3, 'a chat, a channel\'s row, the notes')
  assert.match(widget, /setChosen\(null\) \}, \[accountUid, folder, archived, Boolean\(query\), locked\]\)/)
  assert.match(widget, /useShortcut\(5, command => \{ if \(command !== 'back' \|\| !selecting/); assert.match(widget, /const draggable = !query && !selecting/)
  for (const row of ['dialog.id', 'inquiry.id']) assert.ok(widget.includes(`(${row}, event)`), row)
  const css = readFileSync('src/renderer/src/styles/dialogs.css', 'utf8')
  assert.ok(css.indexOf('.dialog-row.pinned.chosen:hover') > css.indexOf('.dialog-row.pinned:hover'))
})
