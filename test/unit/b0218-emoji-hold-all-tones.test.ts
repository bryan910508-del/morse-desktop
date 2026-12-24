import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as variantsModule from '../../src/renderer/src/history/emoji-variants'
import emojis from '../../src/renderer/src/history/emoji-data.json'

// Review 12-02 15:0x ③ (backlog #70, the two P3 left by 25eb271): the emoji panel's held press and its «all tones» button,
// as tdesktop's EmojiListWidget (42f8a36d4):
// - a press on an emoji with tones opens the picker at once while no tone was ever chosen for it, and after a press held
//   for kColorPickerDelay (500 ms, chat_helpers/emoji_list_widget.cpp:73) once one was (mousePressEvent :2867-2877 —
//   Settings::hasChosenEmojiVariant, core/core_settings.cpp:1658-1661: its own choice or one for all); a release over a
//   tone picks it, elsewhere a held one closes (mouseReleaseEvent :2891-2902, :2910-2914);
// - the people section's button opens the picker for 👋 (showPicker :3097-3103, hasColorButton :3129-3133), and a tone
//   chosen there is every emoji's: each one's own choice forgotten, one kept under the empty key (colorChosen →
//   saveAllEmojiVariants :3317-3330, core_settings.cpp:1670-1676), each emoji then its own choice first, else that tone
//   (lookupEmojiVariant, core_settings.cpp:1644-1656).
type Kept = Readonly<Record<string, string>>
type Grouped = variantsModule.GroupedEmoji
const m = variantsModule as unknown as {
  emojiHoldMs?: number
  emojiPress?(kept: Kept, base: string, grouped: Grouped): 'picker' | 'hold' | 'none'
  hasChosenVariant?(kept: Kept, base: string, grouped: Grouped): boolean
  keepAllVariants?(kept: Kept, variant: string, grouped: Grouped): Record<string, string>
  allTonesHand?: string
}
const grouped = variantsModule.groupEmoji(emojis as string[])

test('H-1 a press: the picker at once while no tone was chosen, after a held 500 ms once one was', () => {
  assert.equal(m.emojiHoldMs, 500)
  assert.equal(typeof m.emojiPress, 'function', 'emojiPress')
  assert.equal(m.emojiPress!({}, '👍', grouped), 'picker')
  assert.equal(m.emojiPress!({ '👍': '👍🏽' }, '👍', grouped), 'hold')
  assert.equal(m.emojiPress!({ '': '👋🏾' }, '👍', grouped), 'hold', 'a tone for all counts as chosen')
  assert.equal(m.emojiPress!({ '👋': '👋🏻' }, '👍', grouped), 'picker', 'another emoji\'s choice does not')
  assert.equal(m.emojiPress!({}, '😀', grouped), 'none', 'no tones: a plain click')
  assert.equal(m.hasChosenVariant!({ '👍': '👍' }, '👍', grouped), true, 'its plain form chosen is a choice')
})

test('H-2 one tone for all: the button\'s 👋, each emoji\'s own choice forgotten, its own later choice first', () => {
  assert.equal(m.allTonesHand, '👋')
  assert.equal(typeof m.keepAllVariants, 'function', 'keepAllVariants')
  const all = m.keepAllVariants!({ '👍': '👍🏻', '👏': '👏🏿' }, '👋🏽', grouped)
  assert.deepEqual(all, { '': '👋🏽' })
  assert.equal(variantsModule.shownEmoji('👍', all, grouped), '👍🏽')
  assert.equal(variantsModule.shownEmoji('👏', all, grouped), '👏🏽')
  assert.equal(variantsModule.shownEmoji('😀', all, grouped), '😀', 'no tones: as it is')
  const own = variantsModule.keepVariant(all, '👍', '👍🏻', grouped)
  assert.equal(variantsModule.shownEmoji('👍', own, grouped), '👍🏻', 'its own choice first')
  const plain = variantsModule.keepVariant(all, '👍', '👍', grouped)
  assert.equal(variantsModule.shownEmoji('👍', plain, grouped), '👍', 'its plain form chosen over the tone for all')
  assert.deepEqual(m.keepAllVariants!({ '👍': '👍🏻' }, '👍🏽', grouped), { '👍': '👍🏻' }, 'not one of 👋\'s: refused')
  assert.equal(variantsModule.shownEmoji('👍', m.keepAllVariants!({}, '👋', grouped), grouped), '👍', 'plain for all')
})

test('H-3 the panel: the cells take a held press, the one timer always cleared; the «기본 피부색» button; en · ru', () => {
  const panel = readFileSync('src/renderer/src/history/entity-panel.tsx', 'utf8')
  assert.match(panel, /onPointerDown=\{event => press\(base, event\)\} onPointerUp=\{release\} onPointerLeave=\{endHold\}/)
  assert.match(panel, /const how = emojiPress\(variants, base, grouped\)/)
  assert.match(panel, /setTimeout\(\(\) => \{[^\n]*openPicker\(base, cell\) \}, emojiHoldMs\)/)
  assert.match(panel, /useEffect\(\(\) => \(\) => \{ clearTimeout\(hold\.current\.timer\) \}, \[\]\)/)
  assert.match(panel, /onPointerUp=\{\(\) => \{ if \(hold\.current\.held\) choose\(picker, variant\) \}\}/)
  assert.match(panel, /className="entity-emoji-all"[^\n]*onClick=\{event => openPicker\(allTonesHand, event\.currentTarget, true\)\}/)
  assert.match(panel, /if \(at\.all\) \{ setVariants\(saveAllEmojiVariants\(variants, variant, grouped\)\); return \}/)
  for (const lang of ['en', 'ru']) {
    const words = JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8')) as Record<string, string>
    assert.ok(words['기본 피부색'], `${lang}: 기본 피부색`)
  }
})
