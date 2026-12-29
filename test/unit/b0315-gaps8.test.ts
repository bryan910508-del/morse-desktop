import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as reach from '../../src/renderer/src/dialogs/list-reach'

// P2 gaps-8 (reports/desktop/2026-12-05-p2-gaps-8.md, deep queue 12-05 day «더», «정함(권장)») @42f8a36d4:
// ★1 a letter typed or text pasted in the chat list goes to its search field (Dialogs::Widget::redirectKeyToSearch,
//    dialogs_widget.cpp:4799-4809 · :4840-4870 — no modifier but Shift, text only).
// ★2 + #3 «맨 위로» once the list is scrolled a little, hidden at the top and the bottom (:1206-1210 · :1618-1631,
//    historyToDownShownAfter 480 / 2), and the chosen folder tab pressed again goes to the top too (:2061-2066).
// ★5 a chat whose messages delete themselves shows a timer in its photo's corner, after the online dot (CornerBadgeTTL,
//    dialogs_row.cpp:176-206 · :462-490), in FormatTTLTiny's steps (ui/text/format_values.cpp:665-677).
const mod = reach as unknown as Record<string, unknown>

test('G8-1 «맨 위로» shows past half of 480 px and not at the bottom', () => {
  const shown = mod.scrollUpShown as ((top: number, max: number) => boolean) | undefined
  assert.equal(typeof shown, 'function', 'list-reach.ts scrollUpShown')
  assert.equal(shown!(0, 5000), false); assert.equal(shown!(240, 5000), false); assert.equal(shown!(241, 5000), true)
  assert.equal(shown!(5000, 5000), false, 'at the bottom'); assert.equal(shown!(300, 200), false)
})

test('G8-2 the timer\'s tiny steps: hours to 9, days to 6, weeks to 3, months to 11, a year', () => {
  const tiny = mod.autoDeleteTiny as ((seconds: number) => { unit: 'hours' | 'days' | 'weeks' | 'months' | 'years'; count: number } | null) | undefined
  assert.equal(typeof tiny, 'function', 'list-reach.ts autoDeleteTiny')
  assert.deepEqual(tiny!(86400), { unit: 'days', count: 1 })
  assert.deepEqual(tiny!(3600 * 9), { unit: 'hours', count: 9 })
  assert.deepEqual(tiny!(86400 * 7), { unit: 'weeks', count: 1 })
  assert.deepEqual(tiny!(86400 * 31), { unit: 'months', count: 1 })
  assert.deepEqual(tiny!(86400 * 365), { unit: 'years', count: 1 })
  assert.equal(tiny!(0), null); assert.equal(tiny!(86400 * 400), null)
})

test('G8-3 the list: typing and pasting go to the search, «맨 위로» and the same tab go to the top, the corner timer', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /if \(!selecting && typesIntoComposer\(event\.nativeEvent, event\.target as Element\)\) \{ event\.preventDefault\(\); controller\.setQuery\(query \+ event\.key\); search\.current\?\.focus\(\); return \}/)
  assert.match(widget, /onPaste=\{event => \{ const text = event\.clipboardData\?\.getData\('text\/plain'\) \?\? ''; if \(!text\.trim\(\) \|\| \(event\.target as Element\)\.closest\('input, textarea'\)\) return/)
  assert.match(widget, /\{toTopShown && <button type="button" className="dialogs-to-top" aria-label=\{tr\('맨 위로'\)\}/)
  assert.match(widget, /onClick=\{\(\) => \{ if \(folder === tab\.id\) toTop\(\); else controller\.setFolder\(tab\.id\) \}\}/)
  assert.match(widget, /\{!online && ttl && <i className="dialog-row-ttl"/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, unknown>
    assert.ok(table['맨 위로'], `${file}: 맨 위로`)
    for (const key of ['{0}시간', '{0}일', '{0}주', '{0}개월', '{0}년']) assert.ok(table[`${key}\u0004tiny`], `${file}: ${key} tiny`)
  }
})
