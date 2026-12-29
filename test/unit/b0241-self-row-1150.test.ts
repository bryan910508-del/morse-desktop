import './b384-dom-stub'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import type { DialogSummary } from '../../src/shared/model'
import { folderTakesKind, type ChatFolder } from '../../src/shared/chat-folders'

// #1150 · #1151 · #1152 (contracts/1150-self-row-contacts-pins.md).
const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
const memo = (extra: Partial<DialogSummary> = {}): DialogSummary => ({ id: 'memo_me', title: '내 메모', kind: 'direct', participantUids: ['me'], preview: '우유', muted: true, unreadCount: 3, markedUnread: true, archived: false, pinned: false, ...extra }) as unknown as DialogSummary

test('the room of one\'s own is a row by one\'s own name, never unread or muted; pinned and archived as it is', async () => {
  const { savedRow } = await import('../../src/renderer/src/app/self-row')
  const row = savedRow(memo({ pinned: true, archived: true }), '하늘')
  assert.deepEqual([row.title, row.unreadCount, row.markedUnread, row.muted, row.pinned, row.archived], ['하늘', 0, false, false, true, true])
})

test('with nothing in it there is no row; a draft or a message on its way is something', async () => {
  const { savedRowShown } = await import('../../src/renderer/src/app/self-row')
  const none = { preview: '', topMessageId: null, topCleared: false } as unknown as DialogSummary
  assert.equal(savedRowShown(none), false)
  assert.equal(savedRowShown({ ...none, topMessageId: 'm1', topCleared: true } as DialogSummary), false, 'its history was cleared')
  assert.equal(savedRowShown({ ...none, topMessageId: 'm1' } as DialogSummary), true)
  assert.equal(savedRowShown({ ...none, preview: '우유' } as DialogSummary), true)
  assert.equal(savedRowShown({ ...none, draft: '쓰던 글' } as unknown as DialogSummary), true)
  assert.equal(savedRowShown({ ...none, sends: { sending: true, failed: false } } as unknown as DialogSummary), true)
  assert.equal(savedRowShown({ ...none, sends: { sending: false, failed: true } } as unknown as DialogSummary), true)
})

test('found by one\'s own name, «저장한 메시지» and «나»', async () => {
  const { savedMatches } = await import('../../src/renderer/src/app/self-row')
  for (const query of ['하늘', '저장한', '나']) assert.equal(savedMatches(query, '하늘'), true, query)
  assert.equal(savedMatches('바다', '하늘'), false)
})

test('one picture and one name everywhere; the bookmark is gone, and the notes screen holds notes alone', () => {
  for (const path of ['dialogs/dialogs-widget.tsx', 'history/history-widget.tsx', 'boxes/share-box.tsx', 'boxes/channel-forward-box.tsx', 'boxes/contacts-box.tsx']) {
    const code = read(path); assert.match(code, /<SelfAvatar accountUid=/, path); assert.match(code, /<SelfName name=/, path); assert.doesNotMatch(code, /Bookmark|avatar-saved/, path)
  }
  const notes = read('notes/notes-widget.tsx')
  assert.doesNotMatch(notes, /prepareMemoChat|memo_|Bookmark/); assert.doesNotMatch(read('styles/notes.css'), /avatar-saved|saved-messages/)
  assert.doesNotMatch(read('app/ui.ts'), /openSavedMessages/)
})

test('its menus have no mute and no «unread» mark; archive, folder and pin stay', () => {
  const list = read('dialogs/dialogs-widget.tsx'), room = read('history/history-widget.tsx')
  assert.match(list, /self \? null : \{ label: unread \? tr\('읽음으로 표시'\)/); assert.match(list, /self \? null : flagItems\.mute,\n\s+flagItems\.archive,/)
  assert.match(room, /saved \? null : flagItems\?\.mute \?\? null,/); assert.match(room, /flagItems\?\.archive \?\? null, flagItems\?\.folder \?\? null,/)
})

test('#1151 this account stands first among the contacts, not in the archived ones, and its menu writes and edits', () => {
  const box = read('boxes/contacts-box.tsx')
  assert.match(box, /selfShown = !showArchived && \(!query \|\| savedMatches\(query, own\.name\)\)/)
  assert.ok(box.indexOf("tr('내 프로필')") < box.indexOf("<div className=\"section-label\">{tr('즐겨찾기')}")); assert.match(box, /if \(uid === accountUid\) void openSavedChat\(accountUid\)/)
  assert.match(box, /label: tr\('프로필 편집'\)[^\n]*showSettingsBox\(accountUid, 'profile'\)/)
})

test('#1152 a row pinned in the list shown lies on the text\'s colour at 5 %; the open chat stays the accent, a dragged row is not seen through', () => {
  const css = read('styles/dialogs.css'), list = read('dialogs/dialogs-widget.tsx')
  assert.match(css, /\.dialog-row\.pinned \{ background: color-mix\(in srgb, var\(--text\) 5%, transparent\) \}/)
  assert.match(read('styles/notes.css'), /\.note-group-rows \{[^}]*background: color-mix\(in srgb, var\(--text\) 5%, transparent\); --text-weak: var\(--text-weak-pinned\) \}[^]*\.note-row\.active, \.note-row\.active:hover \{/)
  assert.ok(css.indexOf('.dialog-row.pinned:hover') < css.indexOf('.dialog-row.active, .dialog-row.active:hover'), 'the open chat wins')
  assert.match(css, /\.dialogs-virtual\.reordering \.dialog-row\.pinned \{ background: color-mix\(in srgb, var\(--text\) 5%, var\(--card\)\) \}/)
  assert.match(list, /const pinnedHere = pinnedRange !== null && item\.index >= pinnedRange\.start && item\.index < pinnedRange\.end/)
  assert.equal(list.match(/\$\{ground\}/g)?.length, 3, 'a chat, an inquiry and the notes alike'); assert.match(list, /a\.ground === b\.ground/)
})

test('emptied it goes from every device, asked once: nobody else is there to choose for', () => {
  const box = read('dialogs/clear-history-box.tsx')
  assert.match(box, /if \(dialog\.id === `memo_\$\{accountUid\}`\) \{ void clearSaved\(accountUid, dialog\); return \}/)
  assert.match(box, /if \(await confirmBox\([^\n]*danger: true \}\)\) await clearForEveryone\(accountUid, dialog, false\)/)
})

test('the grey words on a pinned row (#1152) and «나» on its ground (#1150) read at 4.5 or more in every theme', () => {
  const tokens = read('styles/tokens.css')
  assert.match(tokens, /--text-weak-pinned: color-mix\(in srgb, var\(--text\) 10%, var\(--text-weak\)\)/)
  assert.match(read('styles/dialogs.css'), /-row\.pinned:not\(\.active\) \{ --text-weak: var\(--text-weak-pinned\) \}/)
  assert.match(tokens, /--accent: #007AFF;\n\s*--accent-soft: rgb\(0 122 255 \/ \.12\)/); assert.match(read('styles/dialogs.css'), /\n\.self-badge \{[^}]*color: var\(--self-ink\)/)
  // Over the room too, where the bar's grey status rule is the stronger one.
  assert.match(read('styles/dialogs.css'), /:is\(\.top-bar-name, \.peer-row-name\) > \.self-badge \{[^}]*color: var\(--self-ink\)/)
  // The small «채널» marks stand on the same ground.
  assert.match(read('styles/dialogs.css'), /\.dialog-row-channel \{[^}]*color: var\(--self-ink\)/); assert.match(read('styles/channels.css'), /\.channel-home-badge \{[^}]*color: var\(--self-ink\)/)
  type Colour = [number, number, number]
  const light = (colour: Colour): number => { const [r, g, b] = colour.map(part => part / 255 <= .03928 ? part / 255 / 12.92 : ((part / 255 + .055) / 1.055) ** 2.4) as Colour; return .2126 * r + .7152 * g + .0722 * b }
  const mixed = (one: Colour, two: Colour, share: number): Colour => one.map((part, at) => part + (two[at]! - part) * share) as Colour
  const themes = [...tokens.matchAll(/data-theme=["']?(\w+)["']?\] \{([^]*?)\n\}/g)]; assert.ok(themes.length >= 3)
  for (const [, theme, rules] of themes) {
    const colour = (name: string): Colour => { const hex = rules!.match(new RegExp(`--${name}: *#([0-9A-Fa-f]{6})`))![1]!; return [0, 2, 4].map(at => parseInt(hex.slice(at, at + 2), 16)) as Colour }
    const ground = light(mixed(colour('card'), colour('text'), .05)), words = light(mixed(colour('text-weak'), colour('text'), .1))
    const contrast = (one: number, two: number): number => (Math.max(one, two) + .05) / (Math.min(one, two) + .05); assert.ok(contrast(ground, words) >= 4.5, `${theme} ${contrast(ground, words).toFixed(2)}`)
    // As the phones count it: the least twentieth of the text's colour that reads everywhere «나» stands.
    const accent: Colour = [0, 122, 255], under = [colour('card'), mixed(colour('card'), colour('text'), .05), colour('window-bg')].map(one => light(mixed(one, accent, .12)))
    const reads = (share: number): boolean => under.every(one => contrast(light(mixed(accent, colour('text'), share / 100)), one) >= 4.5)
    const share = Number(rules!.match(/--self-ink: color-mix\(in srgb, var\(--text\) (\d+)%, var\(--accent\)\)/)![1]); assert.ok(reads(share) && !reads(share - 5), `${theme} ${share}`)
  }
})

test('a folder of the contacts takes it, one of the others does not', () => {
  const folder = (extra: Partial<ChatFolder>): ChatFolder => ({ includeContacts: false, includeNonContacts: false, includeGroups: false, includeChannels: false, ...extra }) as ChatFolder, context = { uid: 'me', contacts: new Set<string>() }
  assert.equal(folderTakesKind(memo(), folder({ includeContacts: true }), context), true); assert.equal(folderTakesKind(memo(), folder({ includeNonContacts: true }), context), false)
  assert.equal(folderTakesKind(memo(), folder({ includeNonContacts: true }), { uid: 'me', contacts: null }), false)
  // An official notice room has this account alone in it too.
  const notice = memo({ id: 'system_me' }); assert.equal(folderTakesKind(notice, folder({ includeContacts: true }), context), false); assert.equal(folderTakesKind(notice, folder({ includeNonContacts: true }), context), true)
})
