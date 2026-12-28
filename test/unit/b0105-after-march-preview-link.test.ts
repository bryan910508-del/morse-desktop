// Carried from the line after March (tests of ebf320d6d).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-85 L1: a link in someone's story caption opened in the browser at once, a look-alike domain too — the question a
// message's link asks first (links.ts suspiciousLink) was missing here. tdesktop opens a caption's link by the same handler
// and asks (ui_integration.cpp:330-332 → click_handler_types.cpp:453-484). Now the story asks the same question first.

// P2 gaps-85 L2: in a public channel's preview a post's link had no «링크 복사» on right click — the menu did not ask whether it was
// opened on a link, as the channel tab's does (channel-section.tsx; tdesktop AddCopyLinkAction, history_view_context_menu.cpp
// :1427-1442). Now it does, with the words the channel tab uses.

test('G85-L2 a link in a public channel preview post can be copied from its menu', () => {
  const box = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8')
  assert.match(box, /const anchor = \(event\.target as HTMLElement\)\.closest<HTMLAnchorElement>\('a\.bubble-link'\)\n\s+onMenu\(pointFor\(event, event\.currentTarget\), anchor\?\.dataset\.link \? \{ url: anchor\.dataset\.link, email: anchor\.dataset\.email !== undefined \} : undefined\)/)
  assert.match(box, /onMenu=\{\(point, link\) => openPostMenu\(preview, post, point, link\)\}/)
  assert.match(box, /link \? \{ label: link\.email \? tr\('이메일 복사'\) : tr\('링크 복사'\), icon: <Link size=\{18\} \/>, onSelect: \(\) => \{ const done = copyText\(link\.email \? link\.url\.replace\(\/\^mailto:\/, ''\) : link\.url\); controller\.toast\(done \? tr\('복사했습니다\.'\) : tr\('복사하지 못했습니다\.'\), done \? 'default' : 'error'\) \} \} : null,/)
})
