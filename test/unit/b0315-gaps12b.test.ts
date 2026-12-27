import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-12 ★2 (reports/desktop/2026-12-05-p2-gaps-12.md, overnight §Desktop 3) @42f8a36d4: the info panel's «알림» switch mutes for ever
// or unmutes on a click (ToggleMuteForever) and opens the mute's menu on the right button (info_profile_top_bar.cpp:1070-1089 →
// SetupMuteMenu → FillMuteMenu, menu/menu_mute.cpp:305-374: the sound, the periods, then «for ever» — or «unmute» when muted, MuteItem).
test('G12B-1 one mute menu for the row\'s submenu and the profile button\'s right button; muted, it ends with «알림 켜기»', () => {
  const menu = readFileSync('src/renderer/src/dialogs/chat-flag-menu.tsx', 'utf8')
  assert.match(menu, /export function muteMenu\(accountUid: string, dialog: DialogSummary\): MenuEntry\[\] \{/)
  assert.match(menu, /dialog\.muted\n\s*\? \{ label: tr\('알림 켜기'\), icon: <Bell size=\{18\} \/>, onSelect: \(\) => \{ void setChatFlag\(accountUid, dialog\.id, \{ muted: false \}\) \} \}\n\s*: \{ label: tr\('영구'\)/)
  assert.match(menu, /else popupMenu\.openAgain\(muteMenu\(accountUid, dialog\)\)/)
  // #810: the switch became the profile's «알림» button.
  const panel = readFileSync('src/renderer/src/info/profile-actions.tsx', 'utf8')
  assert.match(panel, /onContext=\{event => \{ if \(dialog\) show\(pointFor\(event, event\.currentTarget\), muteMenu\(accountUid, dialog\), 'mute'\) \}\}/)
  assert.match(panel, /onPress=\{\(\) => \{ if \(dialog\) void setChatFlag\(accountUid, dialog\.id, \{ muted: !muted \}\) \}\}/, 'a click as before')
})
