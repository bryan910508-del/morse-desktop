// Carried from the line after March (tests of 3781b3a60).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { searchStepKey } from '../../src/renderer/src/history/search-steps'

// P2 gaps-38 decisions (review 00:0x; reports/desktop/2026-12-14-p2-gaps-38.md «정할 것»). Desktop in tdesktop's shape; reads stay
// the person's to ask for.

// ①: nothing found in the newest 400 showed «결과 0개» and the button, never «결과가 없습니다». tdesktop says none
// (history_view_compose_search.cpp:829-831 lng_search_messages_none); the older ones are read only when the person asks (the button).

// ④: the window closed with no account signed in (the first sign-in screen) was hidden. tdesktop quits then (mainwindow.cpp:733-748 —
// without an account's session, Core::Quit).

// ⑤: words searched were found only as one phrase, in that order, side by side. tdesktop's own filters take a text holding every
// word of the query (ui/boxes/country_select_box.cpp:490-512 hasAllWords, PrepareSearchWords); its message search is the server's.

// ⑧ (gaps-2 #5's last piece): ↑ / ↓ in the search went nowhere. tdesktop's search field moves through its results with them
// (dialogs_widget.cpp:4799 processKeyDispatch → dialogs_inner_widget.cpp:6601-6621 selectSkip).

// ⑥ (review 00:0x): the View and Window menus' items were Electron's role items with no label — Electron writes them in
// English whatever the app's language (index.ts menu: roles with no label). tdesktop writes its macOS menu in its own language
// (platform/mac/global_menu_mac.mm:179-203). Each now carries the app's words; the role keeps what it does.

test('G38B-6 the View and Window menus speak the app\'s language', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  for (const [role, label] of [['resetZoom', "tr('실제 크기')"], ['zoomIn', "tr('확대', [], 'menu')"], ['zoomOut', "tr('축소')"], ['togglefullscreen', "tr('전체 화면 전환')"],
    ['minimize', "tr('최소화')"], ['zoom', "tr('확대/축소')"], ['front', "tr('모두 앞으로 가져오기')"]]) {
    assert.ok(index.includes(`{ role: '${role}', label: ${label} }`), role)
  }
  for (const language of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>
    for (const key of ['실제 크기', '확대\u0004menu', '축소', '전체 화면 전환', '최소화', '확대/축소', '모두 앞으로 가져오기']) assert.ok(table[key], `${language} ${key}`)
  }
})
