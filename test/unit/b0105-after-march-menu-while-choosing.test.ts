// Carried from the line after March (tests of 6468c0e0).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as selection from '../../src/shared/message-selection'

// S1 (review 20:5x — tdesktop's shape): while messages are chosen, a right click on one not chosen opened nothing (message.tsx),
// so gaps-4 #6 «여기까지 선택» could not be reached. tdesktop gives that message its own menu (isUponSelected -2,
// history_inner_widget.cpp:2828-2836) without forward, delete and report (:3755-3811 isUponSelected != -2), its «선택» adding it
// to the chosen ones and «여기까지 선택» after it (addSelectMessageAction, :3185-3287); the reactions and the rest stay.
test('G35-S1 a message not chosen, while some are, opens its own menu: no forward, delete or report; «선택» adds; «여기까지 선택» after it', () => {
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.doesNotMatch(message, /if \(\(selecting && !selected\) \|\| message\.encrypted\) return/, 'the menu opens on a message not chosen')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const choosing = selectionRef\.current !== null && !selectionRef\.current\.includes\(message\.id\)/)
  assert.match(widget, /if \(selectionRef\.current !== null && !choosing\) \{/, 'a chosen one keeps the selection\'s menu (B61)')
  assert.match(widget, /!choosing && canForwardMessage\(message, copyProtected\) \? \{ label: tr\('전달'\)/)
  assert.match(widget, /onSelect: \(\) => setSelection\(list => choosing \? toggleSelection\(list, message\.id\) : \[message\.id\]\) \}/)
  assert.match(widget, /upTo \? \{ label: tr\('여기까지 선택'\), icon: <CheckCheck size=\{18\} \/>, onSelect: \(\) => setSelection\(upTo\) \} : null/)
  assert.match(widget, /!choosing && !own && !message\.system && message\.senderId && messageReportAllowed/)
  assert.match(widget, /!choosing && removable \? \{ label: tr\('삭제'\)/)
})
