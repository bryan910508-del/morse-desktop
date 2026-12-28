import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { deletionChoices } from '../../src/shared/message-deletion'
import { ChatListTops } from '../../src/main/accounts/chat-list-tops'
import * as lockModule from '../../src/main/platform/app-lock'

// Review 11-30 15:3x (the apps' security map, reports/review/2026-11-30-security-map-apps.md), 1-21.

// ① In an ordinary group only its creator deletes someone else's message for everyone — the server's rule from 2-02 —
// as tdesktop's HistoryItem::canDeleteForEveryone asks a legacy group's canDeleteMessages (history_item.cpp:3529-3533),
// which is amCreator() or an admin's DeleteMessages right (data_chat.cpp:89-92). Desktop offered it to every member.
test('①-a an ordinary group offers «모두에게» on someone else\'s message to its creator only', () => {
  const group = (owner: boolean) => ({ kind: 'group' as const, discussion: false, moderates: false, saved: false, owner })
  assert.deepEqual(deletionChoices(group(false), false, true), { everyone: false, me: true }, 'a member, someone else\'s message')
  assert.deepEqual(deletionChoices(group(true), false, true), { everyone: true, me: true }, 'the creator')
  assert.deepEqual(deletionChoices(group(false), true, true), { everyone: true, me: true }, 'one\'s own')
  assert.deepEqual(deletionChoices({ kind: 'direct', discussion: false, moderates: false, saved: false }, false, true), { everyone: true, me: true }, 'a 1:1 as before')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /deletionChoices\(\{ kind: dialog\.kind, discussion: dialog\.discussion, moderates: dialog\.moderates, saved: dialog\.id === `memo_\$\{accountUid\}`, owner: dialog\.createdBy === accountUid \}/)
})

// A delete the queue reports refused stayed gone until the app was opened again (B165, after tdesktop's destroyed item);
// now a refusal puts the message back, and the list line it moved.
test('①-b a refused delete for everyone brings the message and the list line back', () => {
  const overlay = readFileSync('src/renderer/src/history/message-overlay.ts', 'utf8')
  assert.doesNotMatch(overlay, /change\.kind !== 'delete'\) \{ changes\.delete\(id\); touch\(\) \}/)
  assert.match(overlay, /if \(change\?\.id === item\.id\) \{ changes\.delete\(id\); touch\(\) \}/)
  const tops = new ChatListTops() as ChatListTops & { forget?(chatId: string): boolean }
  assert.equal(typeof tops.forget, 'function', 'forget')
  const row = () => ({ id: 'c1', preview: '마지막', top: { seconds: 2, nanoseconds: 0, id: 'm2' } }) as never
  tops.apply(row())
  tops.replace('c1', { preview: '앞의 글', position: { seconds: 1, nanoseconds: 0, id: 'm1' }, fromMe: false, messageId: 'm1' })
  const moved = row() as { preview: string }; tops.apply(moved as never)
  assert.equal(moved.preview, '앞의 글')
  assert.equal(tops.forget!('c1'), true)
  const back = row() as { preview: string }; tops.apply(back as never)
  assert.equal(back.preview, '마지막')
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /const refused = snapshot\.items\.filter\(item => item\.kind === 'delete' && item\.state === 'failed'\)[^\n]*\n\s*if \(refused\.length && \(this\.chatListTops\.forget\(chatId\) \|\| held\.length\)/)
})

// ② The wrong passcode count lived in memory (a restart gave three free tries again) and waited 30 s at most. It is kept
// in the lock's own sealed record now, and waits as iOS's PINLockoutManager does: every fifth wrong try, 1 minute, then 5,
// then 15, then an hour (PINLockoutManager.swift:13-21 · :56-71).
test('②-a the waits after wrong passcodes are iOS\'s: every fifth, 1 → 5 → 15 → 60 minutes', () => {
  const wait = (lockModule as unknown as { passcodeWait?: (badTries: number) => number }).passcodeWait
  assert.equal(typeof wait, 'function', 'passcodeWait')
  assert.deepEqual([1, 4, 5, 6, 10, 15, 20, 25].map(wait!), [0, 0, 60_000, 0, 300_000, 900_000, 3_600_000, 3_600_000])
})

test('②-b the wrong tries outlive a restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'morse-lock-'))
  const realNow = Date.now, realSteady = performance.now.bind(performance)
  try {
    const first = new lockModule.AppLock(dir)
    await first.create('1234', false); first.lock()
    for (let index = 0; index < 4; index++) assert.equal(await first.unlock('0000'), 'wrong', `try ${index + 1}`)
    assert.equal(await first.unlock('0000'), 'wrong', 'the fifth')
    assert.equal(await first.unlock('1234'), 'flood', 'a minute to wait')
    const again = new lockModule.AppLock(dir)
    await again.load()
    assert.equal(await again.unlock('1234'), 'flood', 'started again: still waiting')
    // 12-01 12:3x: in a run the wait is the steady clock's (b0121-passcode-steady-clock.test.ts), so both move on.
    Date.now = () => realNow() + 61_000; performance.now = () => realSteady() + 61_000
    assert.equal(await again.unlock('1234'), 'correct')
    const third = new lockModule.AppLock(dir)
    await third.load()
    assert.equal(await third.unlock('0000'), 'wrong', 'a right passcode starts the count again')
  } finally { Date.now = realNow; performance.now = realSteady; rmSync(dir, { recursive: true, force: true }) }
})

test('②-c the lock\'s note says the passcode also wraps the data key', () => {
  const lock = readFileSync('src/main/platform/app-lock.ts', 'utf8')
  assert.doesNotMatch(lock, /it does not re-encrypt the other local app files with the passcode/)
  assert.match(lock, /local-data-key\.ts/)
})
