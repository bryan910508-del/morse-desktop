import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { InquiryRow } from '../../src/shared/channel-inquiries'
import type { DialogSummary } from '../../src/shared/model'
import { noInquiryRowState, type InquiryRowState } from '../../src/renderer/src/dialogs/inquiry-row-state'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// B594 (contract B594-desktop-archive-placement §4-§5, review 18:3x): the archive row's menu moves the archive to the
// main menu, as tdesktop's archiveInMainMenu (window_peer_menu.cpp:2059-2076, window_main_menu.cpp:491-592); the menu
// item's right click moves it back. One choice per account, kept on this device (Main::SessionSettings).

const store = new Map<string, string>()
let refuse = false
;(globalThis as unknown as { localStorage: unknown }).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => { if (refuse) throw new Error('QuotaExceededError'); store.set(key, value) },
  removeItem: (key: string) => { if (refuse) throw new Error('SecurityError'); store.delete(key) }
}

const dialog = (id: string, archived: boolean, unreadCount: number): DialogSummary => ({ id, archived, unreadCount }) as unknown as DialogSummary
const inquiry = (id: string, unread: number): InquiryRow => ({ id, unread }) as unknown as InquiryRow
const states = (map: Record<string, Partial<InquiryRowState>>) => (id: string): InquiryRowState => ({ ...noInquiryRowState, ...map[id] })
const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
const menu = readFileSync('src/renderer/src/window/main-menu.tsx', 'utf8')

test('the archive\'s line: what it holds and its unread chats, muted ones too; nothing archived and no hidden stories, none', async () => {
  const { archiveLine } = await import('../../src/renderer/src/dialogs/archive-placement')
  const dialogs = [dialog('a', true, 3), dialog('b', true, 0), dialog('c', false, 5)]
  const inquiries = [inquiry('q1', 1), inquiry('q2', 0), inquiry('q3', 2)]
  const line = archiveLine(dialogs, inquiries, states({ q1: { archived: true }, q2: { archived: true, unread: true } }), 0)
  assert.deepEqual(line, { count: 4, unread: 3 }, 'two chats and two inquiry rows; a, q1 and q2 (marked unread) are unread')
  assert.equal(archiveLine([dialog('c', false, 5)], [], states({}), 0), null)
  assert.deepEqual(archiveLine([], [], states({}), 2), { count: 0, unread: 0 }, 'hidden stories alone keep it (B482)')
})

test('§5-1 · §5-2: moved to the menu the row is gone from «전체», and an unread archived chat does not bring it back', () => {
  assert.match(widget, /if \(archive && !inMainMenu\) result\.push\(\{ kind: 'archive', count: archive\.count, unread: archive\.unread, names: archiveList \}\)/)
  assert.match(widget, /if \(!archived && !needle && folder === 'all'\) \{\n(?:\s*\/\/.*\n)*\s*if \(archive && !inMainMenu\)/, 'only «전체» ever had it')
  assert.doesNotMatch(widget, /stored\.length \|\| storedInquiries\.length/, 'the line is worked out once (archive-placement), for the row and the menu')
  assert.match(widget, /archive\?\.count, archive\?\.unread, archiveKey, inMainMenu, notes\]\)/, 'the rows follow the choice')
})

test('§5-3 · §5-4: the menu item shows only when moved there and something is archived, with the row\'s grey count', async () => {
  const { archiveMenuShown } = await import('../../src/renderer/src/dialogs/archive-placement')
  assert.equal(archiveMenuShown(true, { count: 2, unread: 1 }), true)
  assert.equal(archiveMenuShown(true, { count: 0, unread: 0 }), true, 'hidden stories alone, as the row')
  assert.equal(archiveMenuShown(true, null), false, 'nothing archived: no item (tdesktop checkArchive)')
  assert.equal(archiveMenuShown(false, { count: 2, unread: 1 }), false, 'in the list: no item')
  assert.match(menu, /\{archiveMenuShown\(inMainMenu, archive\) && <ArchiveMenuItem accountUid=\{accountUid\} unread=\{archive!\.unread\} \/>\}\n\s*\{mainMenuItems/, 'above the actions')
  assert.ok(menu.indexOf('<AccountsList') < menu.indexOf('<ArchiveMenuItem accountUid'), 'below the accounts')
  assert.match(menu, /\{unread > 0 && <span className="dialog-row-badge muted">\{unread\}<\/span>\}/, 'a grey number, none at 0')
  assert.match(menu, /<\/button>\n\s*<div className="main-menu-separator" role="separator" \/>/, 'a separator under it')
  assert.match(menu, /tr\('채팅 목록으로 옮기기'\)/)
  assert.match(menu, /onContextMenu=\{event => \{ event\.preventDefault\(\); openMenu/, 'the way back is the right click')
  assert.match(widget, /tr\('메인 메뉴로 옮기기'\)/)
})

test('§5-5: the menu\'s «보관함» opens the archive of «전체» from another folder, the channels or the notes', async () => {
  ;(globalThis as unknown as { window: unknown }).window = { morse: {} }
  const { controller, ui } = await import('../../src/renderer/src/app/ui')
  controller.setFolder('unread')
  controller.setQuery('찾기')
  controller.setMainMenu(true)
  controller.openArchive()
  assert.deepEqual([ui().section, ui().folder, ui().archived, ui().mainMenu, ui().dialogsQuery], ['chats', 'all', true, false, ''])
  controller.showChannels()
  controller.openArchive()
  assert.deepEqual([ui().section, ui().folder, ui().archived, ui().channelId], ['chats', 'all', true, null])
  controller.showNotes()
  controller.openArchive()
  assert.deepEqual([ui().section, ui().archived], ['chats', true])
  controller.setArchived(false)
  assert.deepEqual([ui().folder, ui().archived], ['all', false], '«뒤로» is the whole list, as tdesktop closeFolder')
})

test('§5-6: one choice per account, kept on this device; a choice it could not keep is not taken', async () => {
  const { archiveInMainMenu, setArchiveInMainMenu } = await import('../../src/renderer/src/dialogs/archive-placement')
  assert.equal(archiveInMainMenu('u1'), false, 'off at first: the row, as before')
  assert.equal(setArchiveInMainMenu('u1', true), true)
  assert.equal(store.get('morse.archiveInMainMenu.u1'), '1')
  assert.equal(archiveInMainMenu('u2'), false, 'the other account keeps its own')
  refuse = true
  assert.equal(setArchiveInMainMenu('u1', false), false, 'the caller says it could not be saved')
  assert.equal(archiveInMainMenu('u1'), true, 'and the archive stays where it was')
  refuse = false
  assert.equal(setArchiveInMainMenu('u1', false), true)
  assert.equal(store.has('morse.archiveInMainMenu.u1'), false, 'back in the list nothing is kept')
  store.set('morse.archiveInMainMenu.u3', '1')
  assert.equal(archiveInMainMenu('u3'), true, 'read again from this device')
  assert.doesNotMatch(readFileSync('src/renderer/src/dialogs/archive-placement.ts', 'utf8'), /window\.morse|updatePreferences|writeDialogPreference/, 'never sent anywhere')
})

test('§5-7: the three new words are in the English and Russian tables', () => {
  const words: Record<string, [string, string]> = {
    '메인 메뉴로 옮기기': ['Move to main menu', 'Перенести в главное меню'],
    '채팅 목록으로 옮기기': ['Move to chat list', 'Вернуть в список чатов'],
    '보관함을 메인 메뉴로 옮겼습니다. 메뉴의 보관함을 오른쪽 클릭하면 채팅 목록으로 되돌릴 수 있습니다.': ['Archive moved to the main menu. Right-click it there to return it to your chat list.',
      'Архив перенесён в главное меню. Чтобы вернуть его в список чатов, нажмите на него правой кнопкой.']
  }
  for (const [ko, [english, russian]] of Object.entries(words)) {
    assert.equal((en as Record<string, string>)[ko], english, ko)
    assert.equal((ru as Record<string, string>)[ko], russian, ko)
  }
})

// B594 덧 (review 20:0x): an account that leaves this Desktop for good takes its choice with it, as tdesktop's
// Main::SessionSettings go with the session — the closes that purge the account's stores, told to the window once.
test('an account that leaves for good forgets its archive choice; a close that keeps its stores does not', async () => {
  const { archiveInMainMenu, setArchiveInMainMenu, publishArchiveLine, shownArchiveLine } = await import('../../src/renderer/src/dialogs/archive-placement')
  let served: string[] = []
  ;(globalThis as unknown as { window: unknown }).window = { morse: { takeForgottenAccounts: async () => { const uids = served; served = []; return uids } } }
  const { takeForgottenAccounts } = await import('../../src/renderer/src/app/account-window-values')
  assert.equal(setArchiveInMainMenu('gone', true), true); assert.equal(setArchiveInMainMenu('kept', true), true)
  publishArchiveLine('gone', { count: 1, unread: 0 })
  served = ['gone']
  takeForgottenAccounts()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.has('morse.archiveInMainMenu.gone'), false, 'its key is gone from this device')
  assert.equal(archiveInMainMenu('gone'), false, 'signed in again, it starts with the row, as a new session does')
  assert.equal(shownArchiveLine('gone'), null)
  assert.equal(archiveInMainMenu('kept'), true, 'the other account keeps its own')
  takeForgottenAccounts()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(archiveInMainMenu('kept'), true, 'told once: a second ask forgets nothing')

  const main = readFileSync('src/main/index.ts', 'utf8'), preload = readFileSync('src/preload/index.ts', 'utf8'), app = readFileSync('src/renderer/src/main.tsx', 'utf8')
  assert.match(main, /closed: \(uid, purge\) => \{ accounts\.close\(uid, purge\); if \(purge\) forgetAccountWindowValues\(uid\); updatePresence\(\) \}/, 'only a close that purges (sign-out, deleted, revoked)')
  // Self-review #6: the list itself is kept in a file now (forgotten-accounts.ts, b609 test).
  assert.match(main, /handle\('take-forgotten-accounts', \(\) => forgottenAccounts\?\.take\(\) \?\? \[\]\)/)
  assert.match(preload, /takeForgottenAccounts: \(\) => ipcRenderer\.invoke\('morse:take-forgotten-accounts'\)/)
  assert.match(app, /else if \(event\.type === 'accounts-forgotten'\) takeForgottenAccounts\(\)/)
  assert.match(app, /useEffect\(\(\) => \{ if \(ready\) takeForgottenAccounts\(\) \}, \[ready\]\)/, 'and once at start, for a close the window did not hear')
  const controller = readFileSync('src/main/auth/controller.ts', 'utf8')
  assert.match(controller, /private detach\(purge = true\)/, 'sign-out and a deleted account detach with purge')
  assert.match(controller, /this\.detach\(purgesAccountData\(outcome\)\)/, 'a revoked sign-in purges; a refused one keeps')
})
