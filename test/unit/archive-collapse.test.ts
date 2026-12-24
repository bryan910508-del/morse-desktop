import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { archiveCollapsed, archiveRowHeight, collapsedArchiveHeight, forgetArchivePlacement, setArchiveCollapsed } from '../../src/renderer/src/dialogs/archive-placement'

// gaps-3 #6 (review 11-28 11:5x 3): the archive row cannot be folded thin, where tdesktop's archive menu has «Collapse» /
// «Expand» (Filler::fillArchiveActions, window/window_peer_menu.cpp:2046-2058, Main::SessionSettings::archiveCollapsed — one
// choice per account, kept on the device) and the list then draws the archive as a collapsed row of dialogsImportantBarHeight
// 37px (dialogs_inner_widget.cpp:655-682 refreshWithCollapsedRows · :706; paintCollapsedRow :1823-1839 — the name and the
// unread counter; dialogs.style:212), only in the main list and not while it sits in the main menu.

const store = new Map<string, string>()
;(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) }, removeItem: (k: string) => { store.delete(k) },
  clear: () => store.clear(), key: () => null, length: 0 } as Storage

test('one choice per account, kept on this device, off at first, forgotten with the account', () => {
  assert.equal(archiveCollapsed('a'), false)
  assert.equal(setArchiveCollapsed('a', true), true)
  assert.equal(archiveCollapsed('a'), true)
  assert.equal(archiveCollapsed('b'), false)
  assert.equal(store.get('morse.archiveCollapsed.a'), '1')
  forgetArchivePlacement('a')
  assert.equal(archiveCollapsed('a'), false)
  assert.equal(store.has('morse.archiveCollapsed.a'), false)
})

test('the folded row is 37px; the list places it by its own height', () => {
  assert.equal(collapsedArchiveHeight, 37)
  assert.equal(archiveRowHeight(true, 62), 37)
  assert.equal(archiveRowHeight(false, 62), 62)
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /estimateSize: index => rows\[index\]\?\.kind === 'archive' \? archiveRowHeight\(collapsed, rowHeight\) : rowHeight/)
  assert.match(widget, /useEffect\(\(\) => \{ virtual\.measure\(\) \}, \[collapsed\]\)/)
  assert.match(widget, /\{ label: collapsed \? tr\('보관함 펴기'\) : tr\('보관함 접기'\)/)
  assert.match(widget, /className=\{`dialog-row\$\{collapsed \? ' archive-collapsed' : ''\}`\}/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  const ru = JSON.parse(readFileSync('src/shared/i18n/ru.json', 'utf8')) as Record<string, string>
  for (const text of ['보관함 접기', '보관함 펴기']) { assert.ok(en[text], text); assert.ok(ru[text], text) }
})
