import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { chatFlagMenu } from '../../src/renderer/src/dialogs/chat-flag-menu'
import type { DialogSummary } from '../../src/shared/model'
import type { MenuAction } from '../../src/renderer/src/ui/popup-menu'

// Review 11-28 11:4x 2 (an observation of gaps-3): the chat header's ⋮ menu has no mute, archive or «add to folder», which
// only the list row's menu has, where tdesktop's history menu starts with the mute submenu (Filler::fillHistoryActions,
// window/window_peer_menu.cpp:1937-1938) and the peer's menus have «Add to folder» (addToggleFolder :675-701, in the
// profile menu :1981 and the row menu :1924) and archive (addToggleArchive :828, row menu :1916). One rule for both menus
// here, so the row and the header cannot drift apart.

const dialog = (extra: Partial<DialogSummary> = {}) => ({ id: 'c1', kind: 'direct', title: '민수', muted: false, archived: false, ...extra }) as unknown as DialogSummary
const label = (entry: unknown): string => (entry as MenuAction).label

test('the three items: mute or unmute, archive or unarchive (never the notice chat), add to folder', () => {
  const open = chatFlagMenu('me', dialog(), true)
  assert.equal(label(open.mute), '알림 끄기')
  assert.equal(label(open.archive), '보관')
  assert.equal(label(open.folder), '폴더에 추가')
  const set = chatFlagMenu('me', dialog({ muted: true, archived: true }), true)
  assert.equal(label(set.mute), '알림 켜기')
  assert.equal(label(set.archive), '보관 해제')
  assert.equal(chatFlagMenu('me', dialog({ service: true } as Partial<DialogSummary>), true).archive, null)
  // While the list is not ready the flags wait, as the row's did.
  const waiting = chatFlagMenu('me', dialog(), false)
  assert.equal((waiting.mute as MenuAction).disabled, true)
  assert.equal((waiting.archive as MenuAction).disabled, true)
})

test('the row and the header read the one rule', () => {
  const row = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(row, /const flagItems = chatFlagMenu\(accountUid, dialog, status === 'ready'\)/)
  assert.match(row, /self \? null : flagItems\.mute,\n\s+flagItems\.archive,/)
  assert.match(row, /flagItems\.folder,/)
  assert.doesNotMatch(row, /onSelect: \(\) => showFolderPickerBox\(accountUid, dialog\.id\)/)
  const header = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(header, /const flagItems = dialog \? chatFlagMenu\(accountUid, dialog, listReady\) : null/)
  assert.match(header, /saved \? null : flagItems\?\.mute \?\? null,/)
  assert.match(header, /flagItems\?\.archive \?\? null, flagItems\?\.folder \?\? null,/)
})
