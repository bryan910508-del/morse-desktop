import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as tools from '../../src/main/api/account-tools'

// backlog #192 (review 12-05 19:4x): the chat list's row menu blocks the person of a 1:1 who is not a contact, and unblocks
// one who is blocked — tdesktop's addBlockUser (window/window_peer_menu.cpp:1924-1928 · :926-976, the text turning to
// «Unblock»). The block record users/{me}/blocked/{peer} keeps their Morse ID and name (firestore-rpc.ts setBlockedUser), which
// the list does not hold for someone not on the contacts, so main reads their public profile first — server 0, the write is
// the one the info panel uses.
const mod = tools as unknown as Record<string, unknown>

test('RB-1 the block record takes the public profile\'s Morse ID and name, the chat\'s title when it has none', () => {
  const target = mod.peerBlockTarget as ((uid: string, profile: { name: string; userId: string } | null, fallbackName: string) => { uid: string; userId: string; displayName: string }) | undefined
  assert.equal(typeof target, 'function', 'account-tools.ts peerBlockTarget')
  assert.deepEqual(target!('p1', { name: '민수', userId: 'abcd2345' }, '방 이름'), { uid: 'p1', userId: 'abcd2345', displayName: '민수' })
  assert.deepEqual(target!('p1', null, '방 이름'), { uid: 'p1', userId: '', displayName: '방 이름' })
  const source = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(source, /async blockPeer\(uid: string, blocked: boolean, fallbackName: string\): Promise<void> \{/)
  assert.match(source, /reader\.getDocument\(publicProfilePath\(uid\), signal\)/)
})

test('RB-2 main blocks the one other person of a 1:1 (secret too), never a group or Saved Messages', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /async blockChatPeer\(chatId: string, blocked: boolean\): Promise<void> \{/)
  assert.match(session, /if \(!dialog \|\| \(dialog\.kind !== 'direct' && dialog\.kind !== 'secret'\) \|\| peers\.length !== 1\) throw new Error\(tr\('차단할 사람을 찾지 못했습니다\.'\)\)/)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /handle\('block-chat-peer', \(uid, chatId, blocked\) => \{/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /blockChatPeer: \(uid, chatId, blocked\) => ipcRenderer\.invoke\('morse:block-chat-peer', uid, chatId, blocked\)/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /blockChatPeer\(accountUid: string, chatId: string, blocked: boolean\): Promise<void>/)
})

test('RB-3 the row menu offers it for a 1:1 with someone not on the contacts, once the contacts are read', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /const blockPeer = \(dialog\.kind === 'direct' \|\| dialog\.kind === 'secret'\) && contactsReady \? dialog\.participantUids\.find\(uid => uid !== accountUid\) : undefined/)
  assert.match(widget, /blockPeer && !contactSet\.has\(blockPeer\) \? \{ label: blocked\.includes\(blockPeer\) \? tr\('차단 해제', \[\], 'unblock'\) : tr\('사용자 차단'\)/)
  for (const file of ['en', 'ru', 'ja']) assert.ok((JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, unknown>)['차단할 사람을 찾지 못했습니다.'], file)
})
