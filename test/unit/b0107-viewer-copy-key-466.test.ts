import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #466 (the user 12-21: ⌘C does not copy a photo the first time, and never in full screen). tdesktop's viewer takes every
// key its window gets (media_view_overlay_widget.cpp:7411-7416 handleKeyPress) whatever was pressed before.

// Its first half — the chat window growing under the viewer lost the page its keyboard — is gone with that growing: the viewer
// has a window of its own since #516 (b516-viewer-own-window.test.ts), and the chat window's shape is never changed.

// One rule for a letter with ⌘/Ctrl, the one shortcutFor already has: the letter itself, or — when the layout gives a letter
// that is not Latin — its place on the keyboard. A Latin layout keeps its own places (Dvorak's «c» is not on KeyC).
test('a letter key is read by one rule, whatever the layout', async () => {
  const { letterKey } = await import('../../src/shared/shortcuts')
  assert.equal(typeof letterKey, 'function')
  const at = (key: string, code: string) => ({ key, code })
  for (const [letter, code, hangul, russian] of [['c', 'KeyC', 'ㅊ', 'с'], ['s', 'KeyS', 'ㄴ', 'ы'], ['z', 'KeyZ', 'ㅋ', 'я']] as const) {
    for (const key of [letter, letter.toUpperCase(), hangul, russian]) assert.equal(letterKey(at(key, code), letter), true, `${key} ${code}`)
    assert.equal(letterKey(at('j', code), letter), false); assert.equal(letterKey(at(letter, 'KeyI'), letter), true)
  }
  for (const [path, letter] of [['media/media-viewer.tsx', 's'], ['notes/note-editor.tsx', 's'], ['media/video-editor.tsx', 'z'], ['media/photo-editor.tsx', 'z'], ['history/history-widget.tsx', 'c']] as const) {
    const source = readFileSync(`src/renderer/src/${path}`, 'utf8')
    assert.ok(source.includes(`letterKey(event, '${letter}')`), path)
    assert.doesNotMatch(source, /event\.key\.toLowerCase\(\) [!=]== '[a-z]'/, path)
  }
})

// The viewer's own keys stop when the control that held the keyboard goes away: «next» at the last photo, or «copy» — pressed,
// then → — while the next photo is not ready (both seen in a browser: ⌘C, ← and → did nothing after it, body had the keyboard).
test('the keyboard stays with the viewer when the control that held it goes away', async () => {
  const { keepKeyboard } = await import('../../src/renderer/src/media/viewer-keys')
  assert.equal(typeof keepKeyboard, 'function')
  const run = (held: 'body' | 'none' | 'in' | 'in, off' | 'outside', full = false): boolean => {
    let taken = false
    const body = {}, inside = { matches: (selector: string) => selector === ':disabled' && held === 'in, off' }, outside = { matches: () => true }
    const root = { contains: (node: unknown) => node === inside, focus: () => { taken = true } }
    const activeElement = held === 'body' ? body : held === 'none' ? null : held === 'outside' ? outside : inside
    keepKeyboard(root as unknown as HTMLElement, { activeElement, body, fullscreenElement: full ? {} : null } as unknown as Document)
    return taken
  }
  assert.equal(run('body'), true); assert.equal(run('none'), true); assert.equal(run('in, off'), true)
  // A button that can still be pressed keeps it, so does a box over the viewer, and a video full screen has it on the body.
  assert.equal(run('in'), false); assert.equal(run('outside'), false); assert.equal(run('body', true), false)
})

// Words chosen in the chat stay chosen behind the viewer (a press on a photo does not let them go), and ⌘C copied those again
// instead of the photo. Only words chosen in the viewer itself — its caption — come before the photo.
test('⌘C is the photo\'s, unless words of the viewer itself are chosen', async () => {
  const { viewerCopyKey } = await import('../../src/renderer/src/media/viewer-keys')
  assert.equal(typeof viewerCopyKey, 'function')
  const caption = {}, behind = {}, root = { contains: (node: unknown) => node === caption } as unknown as HTMLElement
  const press = (extra = {}) => ({ key: 'c', code: 'KeyC', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...extra })
  const chosen = (text: string, anchorNode: unknown) => ({ toString: () => text, anchorNode }) as unknown as Selection
  assert.equal(viewerCopyKey(press(), root, null), true)
  assert.equal(viewerCopyKey(press(), root, chosen('', null)), true)
  assert.equal(viewerCopyKey(press(), root, chosen('words', behind)), true)
  assert.equal(viewerCopyKey(press(), root, chosen('words', caption)), false)
  assert.equal(viewerCopyKey(press({ key: 'ㅊ', metaKey: false, ctrlKey: true }), root, null), true)
  assert.equal(viewerCopyKey(press({ metaKey: false }), root, null), false); assert.equal(viewerCopyKey(press({ altKey: true }), root, null), false)
})

// tdesktop has one viewer for a chat's, a channel's and a profile's photo (OverlayWidget); ours are three, and only the chat's
// had the key. A channel that is not public keeps its photos (shared/copy-protection.ts, as its words).
test('the three viewers copy their photo with the key and keep the keyboard', () => {
  const read = (path: string): string => readFileSync(`src/renderer/src/${path}`, 'utf8')
  for (const path of ['media/media-viewer.tsx', 'channels/channel-media-viewer.tsx', 'ui/photo-viewer.tsx']) {
    const source = read(path)
    assert.match(source, /useViewerKeyboard\(root\)/, path); assert.match(source, /<div ref=\{root\}/, path)
    assert.match(source, /if \(viewerCopyKey\(event, root\.current\)\) \{ event\.preventDefault\(\); event\.stopPropagation\(\); copy\(\)/, path)
  }
  assert.match(read('channels/channel-media-viewer.tsx'), /function copy\(\): void \{\n\s+if \(copyProtected\) return/)
  assert.match(read('ui/photo-viewer.tsx'), /function copy\(\): void \{\n\s+if \(!failed && !error\) void copyImage\(shown\)/)
})

// The user (12-21): «the key copies it at once, whatever». tdesktop shows a small copy of a photo on its way and does nothing
// for the key (copyMedia :3754 `_photoMedia->loaded()`); here the ring turns, and the press is kept for that photo alone.
test('a press while the photo is on its way copies it once it is there, once, and no other photo', async () => {
  const { HeldCopy } = await import('../../src/renderer/src/media/viewer-keys')
  assert.equal(typeof HeldCopy, 'function')
  const held = new HeldCopy(), mark = async (): Promise<string> => 'n'
  assert.equal(held.press('a', true), true, 'there already: copied at once'); assert.equal(held.taken('a'), null)
  assert.equal(held.press('b', false, mark), false); assert.equal(held.press('b', false, mark), false)
  assert.ok(held.taken('b')); assert.equal(held.taken('b'), null, 'once')
  held.press('c', false, mark); assert.equal(held.taken('d'), null, 'the photo moved on to'); assert.equal(held.taken('c'), null)
  for (const path of ['media/media-viewer.tsx', 'channels/channel-media-viewer.tsx']) assert.match(readFileSync(`src/renderer/src/${path}`, 'utf8'), /if \(!held\.current\.press\(\w+, /, path)
})
// Review 12-21 03:3x: what comes late does not take the clipboard from something copied meanwhile, nor copy a photo moved on from.
test('a press kept for a photo: gone once another photo is shown or the viewer closed, and it carries what the clipboard was', async () => {
  const { HeldCopy } = await import('../../src/renderer/src/media/viewer-keys')
  const held = new HeldCopy() as unknown as { press(photo: string, there: boolean, mark?: () => Promise<string>): boolean; shown(photo: string): void; taken(photo: string): Promise<string> | null }
  assert.equal(typeof held.shown, 'function')
  held.press('a', false, async () => 'n1'); held.shown('a'); assert.equal(await held.taken('a'), 'n1'); assert.equal(held.taken('a'), null, 'once')
  held.press('a', false, async () => 'n1'); held.shown('b'); held.shown('a'); assert.equal(held.taken('a'), null, 'moved on and back: the press is gone')
  for (const path of ['media/media-viewer.tsx', 'channels/channel-media-viewer.tsx']) {
    const source = readFileSync(`src/renderer/src/${path}`, 'utf8')
    assert.match(source, /held\.current\.shown\(/, path); assert.match(source, /const mark = \w+ \? held\.current\.taken\(\w+\) : null/, path); assert.match(source, /copyImage\(\w+, mark\)/, path)
  }
})
test('the clipboard is written late only if nothing else was copied since the press', () => {
  const main = readFileSync('src/main/index.ts', 'utf8'), copy = main.slice(main.indexOf("handle('copy-image'"), main.indexOf("handle('copy-listed-channel-share-text'"))
  assert.match(copy, /if \(since !== undefined && since !== await clipboardMark\(\)\) return false/)
  assert.ok(copy.indexOf('since !== await') < copy.indexOf('clipboard.write(') && copy.indexOf('since !== await') > copy.indexOf('isEmpty()'), 'looked at last')
  assert.match(readFileSync('native/morse-media/main.swift', 'utf8'), /op == "clipboard-count"[\s\S]{0,200}NSPasteboard\.general\.changeCount/)
})
