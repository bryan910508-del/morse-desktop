import assert from 'node:assert/strict'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import type { ChatFolder } from '../../src/shared/chat-folders'
import { mounted, settle } from './mounted'

const folder = (id: string, name: string, emoji: string): ChatFolder => ({ id, name, emoji, chatIds: [], excludeChatIds: [], pinnedChatIds: [], includeContacts: false, includeNonContacts: false,
  includeGroups: false, includeChannels: false, excludeMuted: false, excludeRead: false, excludeArchived: false } as unknown as ChatFolder)

// #1036 (the user, 12-26 18:30, on the iPhone): «폴더 이름에 ❤️ 하나만 했는데 두 개로 보인다». The box «폴더에 추가» here did the same.
test('«폴더에 추가»: a folder named by an emoji alone shows it once, and is called by it', async () => {
  const folders = [folder('a', '❤️', '❤️'), folder('b', '', '❤️'), folder('c', '❤️ 가족', '❤️'), folder('d', '일', ''), folder('e', '', '')]
  Object.assign(globalThis, { window: Object.assign((globalThis as { window?: object }).window ?? {}, { morse: { chatFolders: async () => folders } }) })
  const { FolderPickerBox } = await import('../../src/renderer/src/boxes/chat-folder-boxes')
  const box = mounted(createElement(FolderPickerBox, { accountUid: 'me', chatId: 'x', close: () => {} })); await settle()
  const rows = box.all.filter(each => each.type === 'button' && String(each.props.className).includes('folder-pick-row'))
  assert.equal(rows.length, 5)
  const said = (node: unknown): string => typeof node === 'string' ? node : Array.isArray(node) ? node.map(said).join('') : node && typeof node === 'object' && 'props' in node ? said((node as { props: { children?: unknown } }).props.children) : ''
  assert.deepEqual(rows.map(said), ['❤️', '❤️', '❤️가족', '📁일', '📁폴더'])
  assert.deepEqual(rows.map(row => row.props['aria-label']), ['❤️', '❤️', '❤️ 가족', '일', '폴더'])
  box.end()
})
