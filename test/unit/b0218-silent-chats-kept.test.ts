import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import Database from 'better-sqlite3-multiple-ciphers'
import { executeChatFlag } from '../../src/main/storage/chat-flag-table'
import { ChatFlags } from '../../src/main/accounts/chat-flags'
import type { DialogSummary } from '../../src/shared/model'

// Review 11-30 18:0x ③ (2-04 release review main F4, 2-18): a chat's own «알림 소리 끄기» (gaps-3 #10) lived only in a
// session Set (session.ts silentChats), so after a restart — until the first DialogPreferenceWatch snapshot, or all along
// when started without a line — a silenced chat rang again. tdesktop changes a peer's notify settings on this device at
// once and keeps them while asking the server (NotifySettings::update, data_notify_settings.cpp:260-282 →
// updateNotifySettingsDelayed). Morse keeps it with the other per-chat flags in the sealed local store (chat_flags), and a
// write this device could not keep puts the choice back (ChatFlags.set).

const schema = (db: Database.Database): void => {
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  db.exec(/CREATE TABLE IF NOT EXISTS chat_flags \([^;]+\);/.exec(worker)![0])
  // The worker's own steps for a store made by an older build, each only where its column is missing.
  const columns = (): Set<string> => new Set((db.pragma('table_info(chat_flags)') as { name: string }[]).map(column => column.name))
  for (const [, name, statement] of worker.matchAll(/column\.name === '(\w+)'\)\) db\.exec\('(ALTER TABLE chat_flags ADD COLUMN [^']+)'\)/g)) if (!columns().has(name!)) db.exec(statement!)
}

test('③-a the sound off is kept on this device and read back after a restart', async () => {
  const db = new Database(':memory:'); schema(db)
  executeChatFlag(db, { kind: 'chat-flag-set', chatId: 'chat1', silent: true } as never)
  const rows = executeChatFlag(db, { kind: 'chat-flags-read' }) as { chatId: string; silent?: boolean }[]
  assert.equal(rows.find(row => row.chatId === 'chat1')?.silent, true)
  const flags = new ChatFlags(async command => executeChatFlag(db, command) as never, () => {})
  flags.load(); await new Promise(resolve => setTimeout(resolve, 0))
  const summary = { id: 'chat1' } as DialogSummary
  flags.apply(summary)
  assert.equal(summary.soundOff, true)
  executeChatFlag(db, { kind: 'chat-flag-set', chatId: 'chat1', silent: false } as never)
  assert.equal((executeChatFlag(db, { kind: 'chat-flags-read' }) as unknown[]).length, 0, 'nothing left to keep: the row goes')
})

test('③-b a write this device could not keep puts the choice back', async () => {
  const flags = new ChatFlags(async command => { if (command.kind === 'chat-flag-set') throw new Error('disk'); return [] as never }, () => {})
  await assert.rejects(flags.set('chat1', { silent: true } as never))
  const summary = { id: 'chat1' } as DialogSummary
  flags.apply(summary)
  assert.notEqual(summary.soundOff, true)
})

test('③-c the session keeps no sound-off of its own', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.doesNotMatch(session, /silentChats/)
})
