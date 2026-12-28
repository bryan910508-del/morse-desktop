import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { peerBarKind, type PeerBarFacts } from '../../src/shared/peer-bar'
import { autoArchivedPreference } from '../../src/main/accounts/dialog-preference-watch'
import { archiveAndMuteNewNonContactsOf } from '../../src/shared/account-tools'

// Review 12-02 20:5x (backlog #172, contracts/archive-unknown.md): a new 1:1 a stranger opens goes to the archive, muted, when
// the person chose so — the server writes it (dialog_ with kind · chatId · operationId «server-autoarchive-<chatId>»). Desktop:
// the setting under 개인정보 «새 대화» (tdesktop settings_privacy_security.cpp:486-524, off by default) and, over such a chat,
// «보관 해제 · 차단» in place of «차단 · 연락처 추가 · ×» (history_view_contact_status.cpp:809-810); «보관 해제» takes it out
// of the archive and back to the default notifications in one write (:943-956 ToggleHistoryArchived + resetToDefault).
const base: PeerBarFacts = { accountUid: 'me', chatId: 'c1', kind: 'direct', createdBy: 'them', peerUid: 'them', contact: false, blocked: false, hidden: false }

test('U-1 the bar (contract §6)', () => {
  assert.equal(peerBarKind({ ...base, autoArchived: true }), 'unarchive')
  assert.equal(peerBarKind({ ...base, autoArchived: false }), 'add')
  assert.equal(peerBarKind({ ...base, autoArchived: true, contact: true }), 'none', 'a contact: no bar, as now')
  assert.equal(peerBarKind({ ...base, autoArchived: true, blocked: true }), 'none', 'blocked: no bar, as now')
  assert.equal(peerBarKind({ ...base, autoArchived: true, hidden: true }), 'unarchive', 'the add bar closed earlier does not hide this one')
  assert.equal(peerBarKind({ ...base, hidden: true }), 'none')
  assert.equal(peerBarKind({ ...base, autoArchived: true, createdBy: 'me' }), 'none', 'a chat this account opened')
})

test('U-2 «auto-archived» = the server\'s operationId on an archived document; anything a device wrote is not', () => {
  assert.equal(autoArchivedPreference({ archived: true, operationId: 'server-autoarchive-c1' }), true)
  assert.equal(autoArchivedPreference({ archived: false, operationId: 'server-autoarchive-c1' }), false)
  assert.equal(autoArchivedPreference({ archived: true, operationId: '3f2a-device' }), false)
  assert.equal(autoArchivedPreference({ archived: null, operationId: 'server-autoarchive-c1' }), false)
  assert.equal(autoArchivedPreference({ archived: true, operationId: null }), false)
})

test('U-3 the setting: off when nothing is stored', () => {
  assert.equal(archiveAndMuteNewNonContactsOf(undefined), false)
  assert.equal(archiveAndMuteNewNonContactsOf(false), false)
  assert.equal(archiveAndMuteNewNonContactsOf(true), true)
})

test('U-4 the wiring: the callable, the row, the mark on the summary, the bar\'s one write', () => {
  const tools = readFileSync('src/main/api/account-tools.ts', 'utf8')
  assert.match(tools, /this\.call\('syncPrivacySettings', \{ archiveAndMuteNewNonContacts: value \}\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /handle\('set-archive-unknown', \(uid, value\) => \{/)
  const settings = readFileSync('src/renderer/src/settings/security-boxes.tsx', 'utf8')
  assert.match(settings, /<div className="section-label">\{tr\('연락처가 아닌 사람의 새 대화'\)\}<\/div>/)
  assert.match(settings, /checked=\{value\?\.archiveAndMuteNewNonContacts \?\? false\}/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(value\.summary\.archived && this\.autoArchived\.has\(value\.summary\.id\)\) value\.summary\.autoArchived = true/)
  assert.match(session, /if \(patch\.archived !== undefined \|\| patch\.muted !== undefined\) this\.autoArchived\.delete\(chatId\)/)
  const bar = readFileSync('src/renderer/src/history/peer-bar.tsx', 'utf8')
  assert.match(bar, /window\.morse\.setChatFlags\(accountUid, dialog\.id, \{ archived: false, muted: false \}\)/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    for (const key of ['연락처가 아닌 사람의 새 대화', '보관하고 알림 끄기', '보관 해제']) assert.ok(words[key], `${lang}: ${key}`)
  }
})
