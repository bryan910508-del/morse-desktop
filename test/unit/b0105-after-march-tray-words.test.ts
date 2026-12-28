// Carried from the line after March (tests of 1979fb5d7).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-69 B1-B6 (reports/desktop/2026-12-16-p2-gaps-69.md; the files box, tdesktop boxes/send_files_box.cpp):
// B1 the caption as it stands goes back to the message field when the box closes unsent — also when the field was empty
//    (:1068-1071 · :2090-2093 · :2544-2553; gaps-24 ★9); B2 a click outside the box does not close it (:890
//    setCloseByOutsideClick(false)); B3 Enter in the caption follows «Enter로 보내기» (:2074-2075 setSubmitSettings(sendSubmitWay));
//    B4 the caption takes the focus when the box opens (:2556-2562 setInnerFocus); B5 left with one item, the box becomes the
//    single item's (:1851-1857 → :955-981 refreshAllAfterChanges); B6 a files box's title counts what is still going (:2405-2416).

// P2 gaps-69 X1: Esc with words chosen in the history lets the choice go first (history_widget.cpp:11024-11025 · :11097-11098
// _nonEmptySelection / textSelected; history_inner_widget.cpp:4368-4369); Morse went on to cancel a reply or close the chat.
// X2: a menu opened on a link leaves out «텍스트 복사» and «번역», and «링크 복사» stands in the copy's place
// (history_inner_widget.cpp:3654-3683 — copy and translate only while actionText is empty — :3687-3693).

// P2 gaps-69 A1: on Windows a tray that could not be made took «트레이로 최소화» away with no word, though main writes why
// (desktop-shell.ts «시스템 트레이를 만들지 못했습니다…»); tdesktop never leaves the place empty (settings_advanced.cpp:639-670).
// A2: «최소화된 상태로 시작» under a local passcode answers with an inform box and stays off (settings_advanced.cpp:733-738),
// not a red toast from main's refusal.

test('G69-A1 · A2 the tray\'s failure is said under the toggles; «최소화된 상태로 시작» under a passcode informs', () => {
  const settings = readFileSync('src/renderer/src/settings/settings-box.tsx', 'utf8')
  assert.match(settings, /\{desktop\.value\?\.platform === 'Windows' && integration && !integration\.trayAvailable && integration\.message && <p className="settings-note">\{integration\.message\}<\/p>\}/)
  assert.match(settings, /onChange=\{value => \{ if \(value && lockEnabled\) informBox\(\{ text: tr\('앱 잠금이 켜져 있으면 최소화된 상태로 시작할 수 없어요\. 앱 잠금을 먼저 꺼 주세요\.'\) \}\); else update\(\{ startMinimized: value \}\) \}\}/)
})
