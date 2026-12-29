import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './electron-stub'
import { AccountSession } from '../../src/main/accounts/session'
import { wordsAfter } from '../../src/shared/insert-text'

// #1148 «공유»: a note's words go into a chosen chat's field, after what stands there; nothing is sent.
const session = (kept: string, open = true) => {
  const saved: string[] = []
  return { saved, put: (text: string) => (AccountSession.prototype as unknown as { putWords(this: unknown, chat: string, text: string): Promise<void> }).putWords.call(
    { closed: false, locked: !open, forwardDestination: (chat: string) => chat === 'gone' ? null : { chatId: chat }, draft: async () => kept, saveDraft: async (_chat: string, value: string) => { saved.push(value) } }, 'c', text) }
}

test('words go after what is written there, and what is written there is not lost', async () => {
  assert.equal(wordsAfter('', '가'), '가'); assert.equal(wordsAfter(' \n', '가'), '가'); assert.equal(wordsAfter('쓰던 글 \n', '가\n나'), '쓰던 글\n가\n나')
  const empty = session(''); await empty.put('장보기\n- [ ] 우유'); assert.deepEqual(empty.saved, ['장보기\n- [ ] 우유'])
  const kept = session('쓰던 글'); await kept.put('장보기'); assert.deepEqual(kept.saved, ['쓰던 글\n장보기'])
})

test('nothing is written while the app is locked, into a chat that cannot be written to, of nothing, or past what a field holds', async () => {
  const locked = session('', false); await assert.rejects(locked.put('가')); const none = session(''); await none.put('  \n'); assert.deepEqual([locked.saved, none.saved], [[], []])
  const long = session('쓰던 글'); await assert.rejects(long.put('가'.repeat(30000)), /30,000자/); assert.deepEqual(long.saved, [])
  const gone = AccountSession.prototype as unknown as { putWords(this: unknown, chat: string, text: string): Promise<void> }, saved: string[] = []
  await assert.rejects(gone.putWords.call({ closed: false, locked: false, forwardDestination: () => null, draft: async () => '', saveDraft: async () => { saved.push('x') } }, 'c', '가')); assert.deepEqual(saved, [])
})

test('main refuses it behind the lock screen, and the box opens the chat only once the words are kept', () => {
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('put-words', \(uid, chatId, text\) => \{\n\s*if \(screenLocked\) throw/)
  const box = readFileSync('src/renderer/src/notes/note-share-box.tsx', 'utf8')
  assert.match(box, /await trackWrite\(window\.morse\.putWords\(accountUid, chatId, words\)\)\n\s*if \(gone\.current\) return\n\s*close\(\); controller\.openChat\(chatId\)/); assert.doesNotMatch(box, /window\.morse\.(?!wordTargets|putWords|noteChecklistsOn|shareWords)/)
})
