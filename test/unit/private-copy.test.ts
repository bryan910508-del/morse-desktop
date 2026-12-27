import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { channelContentProtected, copyProtectedSelector, copyRefused } from '../../src/shared/copy-protection'

// Backlog #80 (P1, review 11-28 04:4x 1): a channel that is not public, its comments and its discussion group were left out
// of screenshots but their words could still be copied (the menu's «텍스트 복사», words chosen on the page, Cmd/Ctrl+C).
// Telegram decides both with one value: tdesktop's screenshot protection follows the open chat's AllowsForwardingValue
// (window/window_session_controller.cpp:1930-1938) and the history's copy restriction is the same !allowsForwarding()
// (history/history_inner_widget.cpp:3913-3915) — the menu's copy rows (:3387 · :3550 · :3655), Cmd/Ctrl+C
// (copySelectedText :3971), the selection clipboard (:2666) and dragging out (prepareDrag :2349). TI the same
// (ChatControllerNode.swift:1228 · ChatInterfaceStateContextMenus.swift:1350-1355). A link's «링크 복사» stays (tdesktop's
// copy-link row, core/click_handler_types.cpp:515-537, is not restricted).

test('one value: a channel not known to be public is protected, a public one is not', () => {
  assert.equal(channelContentProtected('public'), false)
  assert.equal(channelContentProtected('private'), true)
  assert.equal(channelContentProtected(undefined), true)
  assert.equal(channelContentProtected(null), true)
  const protection = readFileSync('src/renderer/src/app/content-protection.ts', 'utf8')
  assert.match(protection, /if \(channelId && channelContentProtected\(snapshot\.channels\?\.items\.find\(channel => channel\.id === channelId\)\?\.type\)\) return true/)
})

type Fake = { closest(selector: string): unknown } | null
const node = (inside: string[]): Fake => ({ closest: selector => selector.split(',').map(part => part.trim()).some(part => inside.includes(part)) ? {} : null })
const page = (covered: boolean[]) => ({
  querySelectorAll: () => covered.map((_, index) => index),
  getSelection: () => ({ containsNode: (index: number) => covered[index] === true })
})

test('the page refuses a copy or a drag of what lies in a protected surface, not a field’s own text', () => {
  assert.equal(copyProtectedSelector, '[data-copy-protected]')
  // Words chosen across a protected history, from outside it.
  assert.equal(copyRefused(page([false, true]), node([])), true)
  assert.equal(copyRefused(page([false, false]), node([])), false)
  // A drag (a picture) started inside a protected surface.
  assert.equal(copyRefused(page([]), node(['[data-copy-protected]'])), true)
  // The composer's or a search field's own text copies as usual.
  assert.equal(copyRefused(page([true]), node(['[data-copy-protected]', 'textarea'])), false)
  assert.equal(copyRefused(page([true]), node(['input'])), false)
  // A text node's parent decides.
  assert.equal(copyRefused(page([]), { parentElement: node(['[data-copy-protected]']) } as never), true)
  assert.equal(copyRefused(page([]), null), false)
  const protection = readFileSync('src/renderer/src/app/content-protection.ts', 'utf8')
  assert.match(protection, /document\.addEventListener\('copy', refuse, true\)/)
  assert.match(protection, /document\.addEventListener\('dragstart', refuse, true\)/)
  assert.match(readFileSync('src/renderer/src/styles/base.css', 'utf8'), /\[data-copy-protected\] \.selectable \{ user-select: none; cursor: default \}/)
})

test('the discussion group: no «텍스트 복사», no chosen-message copy or Cmd/Ctrl+C, its history marked; links still copy', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /const copyMessage: MenuEntry \| null = text && (?:!chosen && )?!message\.encrypted && !copyProtected \?/)
  assert.match(history, /selectionMenuRows\(selectionActions\(chosen, removableMessage, !dialogRef\.current\?\.contentProtected\)\)/)
  assert.match(history, /selectionActions\(selected, removableMessage, !copyProtected\)/)
  assert.match(history, /!copyProtected && \(item\.media \? item\.media\.caption : item\.text\) \? \{ label: tr\('텍스트 복사'\)/)
  assert.match(history, /<div className="history" ref=\{historyBox\} data-copy-protected=\{copyProtected \|\| undefined\}/)
  assert.match(history, /const copyLink: MenuEntry \| null = link (?:&& !chosen )?\?/)
  const selection = readFileSync('src/shared/message-selection.ts', 'utf8')
  assert.match(selection, /copy: some && contentAllowed && selectedMessagesText\(messages, \(\) => ''\) !== ''/)
})

test('a private channel’s posts and comments: no «텍스트 복사» and marked; a public channel’s posts and the public preview copy', () => {
  const section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(section, /const copyProtected = channelContentProtected\(channel\?\.type\)/)
  assert.match(section, /!copyProtected && post\.text \? \{ label: tr\('텍스트 복사'\)/)
  assert.match(section, /<section ref=\{screen\} className="channel-section" aria-label=\{name\} data-copy-protected=\{copyProtected \|\| undefined\}>/)
  const comments = readFileSync('src/renderer/src/channels/channel-comments-panel.tsx', 'utf8')
  assert.match(comments, /!copyProtected && item\.text \? \{ label: tr\('텍스트 복사'\)/)
  assert.match(comments, /<div className="channel-comments-list" data-copy-protected=\{copyProtected \|\| undefined\}[ >]/)
  assert.match(comments, /const copyProtected = useDesktop\(state => channelContentProtected\(state\?\.channels\?\.items\.find\(item => item\.id === channelId\)\?\.type\)\)/)
  assert.match(comments, /<section ref=\{panel\} className="side-panel channel-comments-panel" aria-label=\{tr\('댓글'\)\} data-copy-protected=\{copyProtected \|\| undefined\}>/)
  assert.match(comments, /surface="channel" copyProtected=\{copyProtected\} \/>/)
  const discovery = readFileSync('src/renderer/src/channels/channel-discovery-box.tsx', 'utf8')
  assert.match(discovery, /surface="public-preview" copyProtected=\{false\} onChannel=/)
  assert.match(discovery, /post\.text \? \{ label: tr\('텍스트 복사'\)/)
})

test('the viewers opened from those surfaces are marked the same way', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /const copyProtected = useDesktop\(snapshot => dialogById\(snapshot, chatId\)\?\.contentProtected === true\)/)
  assert.match(viewer, /className=\{`media-viewer\$\{viewerWindow\.fullScreen \? ' full' : ''\}\$\{filled \? ' video-fill' : ''\}\$\{resting \? ' resting' : ''\}`\} data-own-window=\{viewerWindow\.toggleFullScreen \? '' : undefined\} data-copy-protected=\{copyProtected \|\| undefined\}/)
  const channel = readFileSync('src/renderer/src/channels/channel-media-viewer.tsx', 'utf8')
  assert.match(channel, /const copyProtected = useDesktop\(state => surface !== 'public-preview' && post\.from\?\.listed !== false && channelContentProtected\(state\?\.channels\?\.items\.find\(item => item\.id === channelId\)\?\.type\)\)/)
  assert.match(channel, /className=\{`media-viewer\$\{viewerWindow\.fullScreen \? ' full' : ''\}\$\{filled \? ' video-fill' : ''\}\$\{resting \? ' resting' : ''\}`\} data-own-window=\{viewerWindow\.toggleFullScreen \? '' : undefined\} data-copy-protected=\{copyProtected \|\| undefined\}/)
})
