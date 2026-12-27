import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as states from '../../src/renderer/src/history/file-states'

// P2 gaps-16 #8 (reports/desktop/2026-12-06-p2-gaps-16.md, overnight) @42f8a36d4: the menu of a file still coming down offers
// «Cancel download» and none of the file's other rows (AddDocumentActions, history_view_context_menu.cpp:438-443: `loading()` → cancel,
// return), as the bubble's ring does.
test('G16E-1 a file loading is known to the menu', () => {
  const loading = (states as unknown as Record<string, unknown>).fileLoading as ((chatId: string, messageId: string, index: number) => boolean) | undefined
  assert.equal(typeof loading, 'function', 'file-states.ts fileLoading')
  states.setFileState(states.fileKey('c', 'm', 0), 'loading'); assert.equal(loading!('c', 'm', 0), true)
  states.setFileState(states.fileKey('c', 'm', 0), 'ready'); assert.equal(loading!('c', 'm', 0), false)
  states.setFileState(states.fileKey('c', 'm', 0), null); assert.equal(loading!('c', 'm', 0), false)
})

test('G16E-2 the menu: «내려받기 취소» while loading, in place of save · show in folder · copy name', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const downloading = savable\?\.kind === 'file' && fileLoading\(chatId, message\.id, savable\.index\)/)
  assert.match(widget, /downloading \? \{ label: tr\('내려받기 취소'\), icon: <X size=\{18\} \/>, onSelect: \(\) => \{ void window\.morse\.cancelFile\(accountUid, chatId, \{ requestId: crypto\.randomUUID\(\), messageId: message\.id, version: message\.version, index: savable!\.index \}\)\.catch\(\(\) => \{\}\) \} \} : null/)
  assert.match(widget, /savable && !downloading && !copyProtected && message\.kind !== 'sticker' \? \{ label: message\.kind === 'voice'/)
  assert.match(widget, /savable\?\.kind === 'file' && !downloading && !copyProtected \? \{ label: tr\('파일 이름 복사'\)/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['내려받기 취소'], file)
  }
})
