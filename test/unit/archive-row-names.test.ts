import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { InquiryRow } from '../../src/shared/channel-inquiries'
import type { DialogSummary } from '../../src/shared/model'
import { noInquiryRowState, type InquiryRowState } from '../../src/renderer/src/dialogs/inquiry-row-state'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// P2 gaps 3 #1 (review 11-27 21:4x 3): the archive row names the chats inside it, as tdesktop's does
// (data/data_folder.cpp:36-108 ComposeFolderListEntryText: up to kShowChatNamesCount 8 names by their last message,
// an unread one semibold and coloured, «{chats} and {count} more chats», and «and 1 more» never said — :63-64).

;(globalThis as unknown as { localStorage: unknown }).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
const at = (seconds: number) => ({ seconds, nanoseconds: 0, id: 'm' })
const dialog = (id: string, title: string, seconds: number, archived = true, unreadCount = 0): DialogSummary =>
  ({ id, title, archived, unreadCount, top: at(seconds) }) as unknown as DialogSummary
const inquiry = (id: string, title: string, seconds: number, unread = 0): InquiryRow => ({ id, title, lastMessageAt: seconds * 1000, unread }) as unknown as InquiryRow
const states = (map: Record<string, Partial<InquiryRowState>>) => (id: string): InquiryRowState => ({ ...noInquiryRowState, ...map[id] })

test('newest first, archived only, an unread chat marked; an archived inquiry row among them', async () => {
  const { archiveNames } = await import('../../src/renderer/src/dialogs/archive-placement')
  const result = archiveNames([dialog('a', '민수', 10), dialog('b', '지영', 30, true, 2), dialog('c', '보관 안 함', 50, false)],
    [inquiry('q1', '문의방', 20), inquiry('q2', '보관 안 한 문의', 60)], states({ q1: { archived: true } }), 'me')
  assert.deepEqual(result, { names: [{ name: '지영', unread: true }, { name: '문의방', unread: false }, { name: '민수', unread: false }], more: 0 })
})

test('eight names at most, then how many more; one left over is named instead of «1 more» being said', async () => {
  const { archiveNames, archiveNamesShown } = await import('../../src/renderer/src/dialogs/archive-placement')
  assert.equal(archiveNamesShown, 8)
  const many = (count: number) => Array.from({ length: count }, (_, index) => dialog(`d${index}`, `n${index}`, 100 - index))
  assert.deepEqual(archiveNames(many(8), [], states({}), 'me').names.map(item => item.name), ['n0', 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'n7'])
  const nine = archiveNames(many(9), [], states({}), 'me')
  assert.equal(nine.names.length, 7); assert.equal(nine.more, 2)
  const twelve = archiveNames(many(12), [], states({}), 'me')
  assert.equal(twelve.names.length, 8); assert.equal(twelve.more, 4)
  // #1150: the room of one's own is named as its row is — by the account's own name, which the list has put on it (self-row.tsx).
  assert.deepEqual(archiveNames([dialog('memo_me', '하늘', 5)], [], states({}), 'me').names, [{ name: '하늘', unread: false }])
})

test('the row: the names, «외 N개», unread names marked; «대화 N개» stays for an archive of hidden stories alone', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /const archiveList = useMemo\(\(\) => archiveNames\(listed, channelRows, rowState, accountUid\), \[listed, channelRows, rowState, accountUid\]\)/)
  assert.match(widget, /<ArchiveNamesLine names=\{row\.names\} fallback=\{tr\('대화 \{0\}개', \[row\.count\]\)\} \/>/)
  assert.match(widget, /names\.more > 0 \? tr\('\{1\} 외 \{0\}개', \[names\.more, list\]\) /) // the count first: tr reads the plural from its first number
  const css = readFileSync('src/renderer/src/styles/dialogs.css', 'utf8')
  assert.match(css, /\.dialog-row-preview \.archive-unread \{[^}]*color: var\(--accent\)/)
  assert.ok((en as Record<string, unknown>)['{1} 외 {0}개'])
  assert.ok((ru as Record<string, unknown>)['{1} 외 {0}개'])
})
