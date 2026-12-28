import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// backlog #192 (review 12-05 19:4x): the chat list's row menu blocks the person of a 1:1 who is not a contact, and unblocks
// one who is blocked — tdesktop's addBlockUser (window/window_peer_menu.cpp:1924-1928 · :926-976, the text turning to
// «Unblock»). #1075: the block is written at once under the chat's name; until then their public profile was read first, for a Morse ID the
// list of the blocked shows between friends only (#634).

test('RB-1 the row\'s block waits for nothing: no profile is read before it', () => {
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8'), from = tools.indexOf('  async setBlocked('), write = tools.slice(from, tools.indexOf('\n  }\n', from))
  assert.ok(from > 0 && write.length > 100); assert.doesNotMatch(tools, /blockPeer|peerBlockTarget/); assert.doesNotMatch(write, /getDocument|publicProfilePath/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), body = session.slice(session.indexOf('async blockChatPeer('), session.indexOf('async setBlockedUser('))
  assert.match(body, /setBlocked\(\{ uid: peers\[0\]!, userId: '', displayName: dialog\.title \}, blocked\)/); assert.equal(body.match(/await /g)?.length, 1)
})

test('RB-2 main blocks the one other person of a 1:1 (secret too), never a group or Saved Messages', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /async blockChatPeer\(chatId: string, blocked: boolean, wider = false\): Promise<\{ limited: boolean \}> \{/)
  assert.match(session, /if \(!dialog \|\| \(dialog\.kind !== 'direct' && dialog\.kind !== 'secret'\) \|\| peers\.length !== 1\) throw new Error\(tr\('차단할 사람을 찾지 못했습니다\.'\)\)/)
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /handle\('block-chat-peer', \(uid, chatId, blocked, wider\) => \{/)
  assert.match(readFileSync('src/preload/index.ts', 'utf8'), /blockChatPeer: \(uid, chatId, blocked, wider\) => ipcRenderer\.invoke\('morse:block-chat-peer', uid, chatId, blocked, wider === true\)/)
  assert.match(readFileSync('src/shared/model.ts', 'utf8'), /blockChatPeer\(accountUid: string, chatId: string, blocked: boolean, wider\?: boolean\): Promise<\{ limited: boolean \}>/)
})

test('RB-3 the row menu offers it for a 1:1 with someone not on the contacts, once the contacts are read', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /const blockPeer = \(dialog\.kind === 'direct' \|\| dialog\.kind === 'secret'\) && contactsReady \? dialog\.participantUids\.find\(uid => uid !== accountUid\) : undefined/)
  assert.match(widget, /blockPeer && !contactSet\.has\(blockPeer\) \? \{ label: blocked\.includes\(blockPeer\) \? tr\('차단 해제', \[\], 'unblock'\) : tr\('사용자 차단'\)/)
  for (const file of ['en', 'ru', 'ja']) assert.ok((JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, unknown>)['차단할 사람을 찾지 못했습니다.'], file)
})
