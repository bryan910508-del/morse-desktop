import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { folderWithout, secretChatIdPattern, type ChatFolder } from '../../src/shared/chat-folders'

// backlog #255 (review 12-07 01:0x, contracts/secret-chat-local-only.md): a secret chat stays out of the account's server
// documents — folders, mute, archive and the rest; its own settings live on this device (iOS MorseSecret2DialogPreferences).
// The server learns from a folder which folder, its name and the pin, and the id outlives the session there
// (reports/server/2026-12-07-255-secret-in-folders.md). An id already in a folder leaves it at that folder's next write.
// Telegram keeps secret chats on the device too (a cloud folder's peers are InputPeer — no secret chat).

const folder: ChatFolder = { id: 'F', name: 'x', emoji: '', chatIds: ['a', 'secret2_s1'], excludeChatIds: ['secret2_s2', 'b'], pinnedChatIds: ['secret2_s1', 'a'],
  excludeMuted: false, excludeRead: false, excludeArchived: true, includeContacts: false, includeNonContacts: false, includeGroups: false, includeChannels: false, order: 0 }

test('SL-1 a folder keeps no secret chat: on reading it, and on writing it from the window', () => {
  assert.ok(secretChatIdPattern.test('secret2_abc') && !secretChatIdPattern.test('chat_secret2'))
  assert.deepEqual(folderWithout(folder, id => secretChatIdPattern.test(id)), { ...folder, chatIds: ['a'], excludeChatIds: ['b'], pinnedChatIds: ['a'] })
  assert.match(readFileSync('src/main/api/account-tools.ts', 'utf8'), /\.filter\(id => !secretChatIdPattern\.test\(id\)\)/, 'a folder read leaves secret ids out')
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /changeFolders\(\{ kind: 'save', folder: folderWithout\(chatFolderInput\(raw\), id => session\.secretChat\(id\)\), create \}\)/)
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /secretChat\(chatId: string\): boolean \{ return secretChatIdPattern\.test\(chatId\) \|\| this\.index\.get\(chatId\)\?\.summary\.kind === 'secret' \}/)
})

test('SL-2 the window does not offer a secret chat to a folder', () => {
  const box = readFileSync('src/renderer/src/boxes/chat-folder-boxes.tsx', 'utf8')
  assert.match(box, /dialogs\.filter\(dialog => dialog\.kind !== 'secret' && \(!needle \|\| \(dialog\.id === savedId \? savedMatches\(query, dialog\.title\) : searchFold\(dialog\.title\)\.includes\(needle\)\)\)\)/)
  // 2-04 (33): «폴더에 추가» lives in chat-flag-menu (the row's and the header's menus both take it), so the rule is there.
  assert.match(readFileSync('src/renderer/src/dialogs/chat-flag-menu.tsx', 'utf8'), /folder: \{ label: tr\('폴더에 추가'\), icon: <FolderPlus size=\{18\} \/>, disabled: dialog\.kind === 'secret',/)
  assert.match(readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8'), /flagItems\.folder/)
})

test('SL-3 a secret chat\'s mute and archive stay on this device: no dialog preference is written for it', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /private syncDialogPreference\([^)]*\): void \{\n\s+\/\/ backlog #255[^\n]*\n\s+if \(this\.secretChat\(chatId\)\) return/)
})

// Review 12-07 01:1x (a): what an earlier version already wrote — users/{uid}/settings/dialog_secret2_* — the app takes away
// itself, once, when the signed-in account opens and its preferences are read (the rules let the owner write, and so delete,
// its settings: firebase/firestore.rules:1319-1321). It is not applied to the chat meanwhile. No server-wide clean-up.
test('SL-4 a secret chat\'s preference document from before is not applied and is deleted once', async () => {
  const { DialogPreferenceWatch } = await import('../../src/main/accounts/dialog-preference-watch')
  const { documents } = await import('../../src/main/network/firestore-values')
  const applied: string[] = [], forgotten: string[] = []
  const watch = new DialogPreferenceWatch('me', {} as never, () => {}, chatId => applied.push(chatId), () => 1_800_000_000_000, () => () => {}, chatId => forgotten.push(chatId))
  const doc = (chatId: string) => ({ name: `${documents}/users/me/settings/dialog_${chatId}`, updateTime: { seconds: '1800000000', nanos: 0 },
    fields: { kind: { stringValue: 'dialogPreference' }, chatId: { stringValue: chatId }, isMuted: { booleanValue: true } } })
  const receive = (watch as unknown as { receive(rows: unknown[]): void }).receive.bind(watch)
  receive([doc('secret2_s1'), doc('chat_a')])
  receive([doc('secret2_s1'), doc('chat_a')])
  assert.deepEqual(applied, ['chat_a'])
  assert.deepEqual(forgotten, ['secret2_s1'], 'forgotten once (#338 ①: its archive mark only — the mute stays)')
  const rpc = readFileSync('src/main/network/firestore-rpc.ts', 'utf8'), session = readFileSync('src/main/accounts/session.ts', 'utf8')
  // #338 ① (review 14:0x): the document is iOS's mute, read by the server's push — only the archive mark goes (b338 test).
  assert.match(rpc, /async forgetSecretDialogArchive\(uid: string, chatId: string, signal: AbortSignal\): Promise<void> \{\n\s+await this\.commitWrites\(\[secretDialogForgetWrite\(uid, chatId\)\], signal\)/)
  assert.match(session, /chatId => \{ const reader = this\.reader; if \(reader && !this\.closed && !this\.locked\) void reader\.forgetSecretDialogArchive\(this\.profile\.uid, chatId, this\.credentials\.signal\)\.catch\(\(\) => \{\}\) \}/)
})
