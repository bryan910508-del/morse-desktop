import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { folderContains, folderTakesKind, folderWith, type ChatFolder } from '../../src/shared/chat-folders'
import type { DialogSummary } from '../../src/shared/model'
import { mounted, settle } from './mounted'

// #1037 (contracts/1038-list-selection-folder.md §2, the phones' rule): in an open folder a chat is taken out in one press. A chat the folder held by its
// kind («그룹 모두») stood there as before when it was unticked, and a chat once left out stayed on that list when it was put in.
const folder = (more: Partial<ChatFolder> = {}): ChatFolder => ({ id: 'f', name: '일', emoji: '', order: 0, chatIds: [], excludeChatIds: [], pinnedChatIds: [], includeContacts: false, includeNonContacts: false,
  includeGroups: false, includeChannels: false, excludeMuted: false, excludeRead: false, excludeArchived: false, ...more } as ChatFolder)
const group = { id: 'g', kind: 'group', title: '모임', participantUids: ['me', 'a'], muted: false, archived: false } as unknown as DialogSummary
const context = { uid: 'me', contacts: new Set<string>() }

test('taken out: gone from the folder, its pins, and kept out when the folder would take it by its kind', () => {
  const kinds = folder({ includeGroups: true, chatIds: ['g', 'x'], pinnedChatIds: ['g', 'x'] }), out = folderWith(kinds, 'g', false, folderTakesKind(group, kinds, context))
  assert.deepEqual([out.chatIds, out.pinnedChatIds, out.excludeChatIds], [['x'], ['x'], ['g']]); assert.equal(folderContains(group, out, context, 1), false)
  assert.deepEqual(folderWith(out, 'g', false, true).excludeChatIds, ['g'], 'once on the list, however often')
  const chosen = folder({ chatIds: ['g'] }); assert.deepEqual(folderWith(chosen, 'g', false, folderTakesKind(group, chosen, context)).excludeChatIds, [])
  // A folder without muted chats would take it again once its sound is on.
  const loud = folder({ includeGroups: true, excludeMuted: true, chatIds: ['g'] }), muted = { ...group, muted: true } as DialogSummary
  assert.deepEqual(folderWith(loud, 'g', false, folderTakesKind(muted, loud, context)).excludeChatIds, ['g'])
})

test('put in: once, and no longer left out', () => {
  const into = folderWith(folder({ chatIds: ['x'], excludeChatIds: ['g', 'y'] }), 'g', true, false)
  assert.deepEqual([into.chatIds, into.excludeChatIds], [['x', 'g'], ['y']]); assert.deepEqual(folderWith(into, 'g', true, false).chatIds, ['x', 'g'])
})

test('the box «폴더에 추가» saves by that rule, both ways', async () => {
  const folders = [folder({ id: 'a', name: '가', includeGroups: true, chatIds: ['g'], pinnedChatIds: ['g'] }), folder({ id: 'b', name: '나', excludeChatIds: ['g'] })], saved: ChatFolder[] = []
  Object.assign(globalThis, { window: Object.assign((globalThis as { window?: object }).window ?? {}, { morse: { chatFolders: async () => folders, saveChatFolder: async (_: string, next: ChatFolder) => { saved.push(next); return 'done' } } }) })
  const [{ desktop }, { FolderPickerBox }] = await Promise.all([import('../../src/renderer/src/app/store'), import('../../src/renderer/src/boxes/chat-folder-boxes')])
  Object.assign(desktop as unknown as { current: unknown }, { current: { revision: 1, activeAccountUid: 'me', dialogs: [group], openDialogs: [], contacts: { status: 'ready', items: [] } } })
  const box = mounted(createElement(FolderPickerBox, { accountUid: 'me', chatId: 'g', close: () => {} })); await settle()
  box.press('가'); await settle(); box.press('나'); await settle()
  assert.deepEqual(saved.map(each => [each.id, each.chatIds, each.pinnedChatIds, each.excludeChatIds]), [['a', [], [], ['g']], ['b', ['g'], [], []]])
  box.end()
})

test('the row\'s menu has it only in an open folder, for a chat that stands in it; a secret chat stays out of the server\'s folders (#255)', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /custom && !secret && folderContains\(dialog, custom, \{ uid: accountUid, contacts: contactSet \}, shownUnreadCount\(accountUid, dialog\)\) \? \{ label: tr\('폴더에서 빼기'\)/)
  assert.match(widget, /putChatInFolder\(accountUid, custom, dialog\.id, false, folderTakesKind\(dialog, custom, \{ uid: accountUid, contacts: contactsReady \? contactSet : null \}\)\)/)
  for (const [language, words] of [['en', 'Remove from folder'], ['ru', 'Убрать из папки'], ['ja', 'フォルダから外す']] as const)
    assert.equal((JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>)['폴더에서 빼기'], words)
})
