import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-22 #2 (reports/desktop/2026-12-06-p2-gaps-22.md · plan reports/desktop/2026-12-06-plan-downloads-links-names.md ②)
// @42f8a36d4: a lookalike link in a message asked «이 링크를 열까요?» every time, Cmd/Ctrl held or not. tdesktop opens it
// without the box when Ctrl (Cmd on a Mac) is held — HiddenUrlClickHandler::Open `skipConfirmation = base::IsCtrlPressed()`
// (core/click_handler_types.cpp:436 · :449-452). Only the box is skipped: main's check of what may open outside stays.
test('G22G-1 a message link pressed with Cmd/Ctrl opens without the lookalike box', () => {
  const links = readFileSync('src/renderer/src/app/links.ts', 'utf8'), text = readFileSync('src/renderer/src/history/linked-text.tsx', 'utf8')
  assert.match(links, /export async function openLink\(accountUid: string, url: string, place: StickerSheetTarget \| null = null, skipConfirmation = false\): Promise<void>/)
  assert.match(links, /if \(suspiciousLink\(url\) && !skipConfirmation && !await confirmBox\(/)
  assert.match(links, /try \{ await window\.morse\.openMessageLink\(url\) \}/)
  assert.match(text, /void openLink\(accountUid, target, place, event\.metaKey \|\| event\.ctrlKey\)/)
})
