import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import Database from 'better-sqlite3-multiple-ciphers'
import { chatBackgroundEdit } from '../../src/shared/chat-background'
import { executeChatBackground } from '../../src/main/storage/chat-background-table'

// #259 (user 12-07 11:1x «A라는 상대방 프로필에서 바꾸는 건 A 한테만 적용돼야지», 11:2x «권장대로» — contracts/chat-themes-decisions.md
// 12-07 11:1x 덧; review 11:3x: 1-07 · 3월 다음 first, then 0.241.58): a chat theme chosen from a room's own menu is that room's
// alone, kept on this device with the room's background (no server, the other side sees nothing). «전체 테마 따름» (the default)
// clears it. The room's screen, its motion and its bubbles take the room's theme, else the app's; a room photo stays on top
// (no motion). tdesktop keeps a wallpaper per peer (42f8a36d4 data/data_peer.h:583-587 setWallPaper · wallPaperOverriden).

const db = (): Database.Database => {
  const value = new Database(':memory:')
  value.exec('CREATE TABLE chat_backgrounds (chat_id TEXT PRIMARY KEY, value TEXT, version TEXT NOT NULL, theme TEXT); CREATE TABLE chat_background_photos (chat_id TEXT PRIMARY KEY, id TEXT NOT NULL, data BLOB NOT NULL)')
  return value
}
const op = (n: number): string => `0000000${n}-0000-4000-8000-000000000000`

test('RT-1 an edit may carry the room\'s theme: one of the themes, or none (the app\'s); left out, it is kept', () => {
  assert.equal(chatBackgroundEdit({ operationId: op(1), expectedVersion: '', value: null, theme: 'cloud' }).theme, 'cloud')
  assert.equal(chatBackgroundEdit({ operationId: op(1), expectedVersion: '', value: null, theme: 'classic' }).theme, 'classic')
  assert.equal(chatBackgroundEdit({ operationId: op(1), expectedVersion: '', value: null, theme: null }).theme, null)
  assert.equal('theme' in chatBackgroundEdit({ operationId: op(1), expectedVersion: '', value: null }), false)
  assert.throws(() => chatBackgroundEdit({ operationId: op(1), expectedVersion: '', value: null, theme: 'neon' }))
})

test('RT-2 the room keeps its theme on this device, beside its background', () => {
  const store = db()
  const saved = executeChatBackground(store, { kind: 'chat-background-save', chatId: 'direct_a_b', edit: { operationId: op(1), expectedVersion: '', value: null, theme: 'aurora' } })
  assert.deepEqual(saved, { value: null, theme: 'aurora', version: op(1) })
  assert.deepEqual(executeChatBackground(store, { kind: 'chat-background', chatId: 'direct_a_b' }), { value: null, theme: 'aurora', version: op(1) })
  // A background-only change (the pattern reset, an old box) keeps the theme.
  const kept = executeChatBackground(store, { kind: 'chat-background-save', chatId: 'direct_a_b', edit: { operationId: op(2), expectedVersion: op(1), value: { preset: 'theme', brightness: 0 } } })
  assert.deepEqual(kept, { value: { preset: 'theme', brightness: 0 }, theme: 'aurora', version: op(2) })
  // «전체 테마 따름» clears it.
  const cleared = executeChatBackground(store, { kind: 'chat-background-save', chatId: 'direct_a_b', edit: { operationId: op(3), expectedVersion: op(2), value: { preset: 'theme', brightness: 0 }, theme: null } })
  assert.deepEqual(cleared, { value: { preset: 'theme', brightness: 0 }, theme: null, version: op(3) })
  assert.deepEqual(executeChatBackground(store, { kind: 'chat-background', chatId: 'other' }), { value: null, theme: null, version: '' })
  // A theme this version does not know reads as none.
  store.prepare("UPDATE chat_backgrounds SET theme='neon' WHERE chat_id='direct_a_b'").run()
  assert.equal((executeChatBackground(store, { kind: 'chat-background', chatId: 'direct_a_b' }) as { theme: unknown }).theme, null)
  const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
  assert.match(worker, /if \(!\(db\.pragma\('table_info\(chat_backgrounds\)'\) as \{ name: string \}\[\]\)\.some\(column => column\.name === 'theme'\)\) db\.exec\('ALTER TABLE chat_backgrounds ADD COLUMN theme TEXT'\)/)
})

test('RT-3 the room\'s screen, bubbles and motion take the room\'s theme, else the app\'s; secret chats the app\'s', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const roomTheme = secret \? null : background\?\.theme \?\? null/)
  assert.match(widget, /const shownTheme = roomTheme \?\? appTheme, themeVariables = chatThemeVariables\(shownTheme, darkLook\)/)
  assert.match(widget, /<section ref=\{section\} className="history-widget" data-chat-picture=\{themeVariables \? shownTheme : undefined\} style=\{themeVariables \?\? undefined\}/)
  assert.match(widget, /<ThemeMotion key=\{chatId\} theme=\{shownTheme\} sent=\{ownSends\} on=\{surface\.preset === 'theme'\} \/>/)
  const motion = readFileSync('src/renderer/src/history/theme-motion.tsx', 'utf8')
  assert.match(motion, /export function ThemeMotion\(\{ theme, sent, on \}: \{ theme: ChatThemeId; sent: number; on: boolean \}\)/)
  assert.doesNotMatch(motion, /preferences\.chatTheme/)
  const css = readFileSync('src/renderer/src/styles/chat-themes.css', 'utf8')
  assert.doesNotMatch(css, /:root\[data-chat-picture\]/)
  // Review 12-07 12:3x: the compose bar's and the down button's theme glass are gone (b0107-theme-bars-light).
  // #493 (12-22) adds three: one's own round bubble stays clear, and the reply beside a round video takes the chip (×2).
  // #993 adds two: a shared post's card. 12-25 (b0106-theme-bubble-colors) adds eleven: emoji alone (four), a sent link's card (four), the words for a place, a call's telephone, a quiz's green.
  // 30 with #342's searched words, in the theme's ink on both bubbles.
  assert.equal(css.match(/\.history-widget\[data-chat-picture\]/g)?.length, 32)
  // A «클래식» room under a picture app theme shows no picture; the box's preview shows the room's theme (added with the fix).
  assert.match(css, /\.history-widget:not\(\[data-chat-picture\]\) \{ --chat-image: none \}/)
  assert.match(readFileSync('src/renderer/src/boxes/chat-background-box.tsx', 'utf8'), /<div className=\{`background-preview\$\{photo \? ' movable' : ''\}`\} style=\{previewLook\}/ /* 12-07 17:0x b0107-background-box: the photo is dragged in it */)
})

test('RT-4 the room\'s background box: «전체 테마 따름» first, then the themes; the choice is saved with the background', () => {
  const box = readFileSync('src/renderer/src/boxes/chat-background-box.tsx', 'utf8')
  assert.match(box, /\{chatId && <RoomThemeStrip value=\{theme\} app=\{appTheme\} disabled=\{Boolean\(busy\)\} onChoose=\{setTheme\} \/>\}/)
  assert.match(box, /aria-pressed=\{value === null\}[^\n]*\{tr\('전체 테마 따름'\)\}/)
  assert.match(box, /window\.morse\.saveChatBackground\(accountUid, chatId, \{ operationId: crypto\.randomUUID\(\), expectedVersion: record\.version, value, theme \}\)/)
  // Over a picture theme only «테마 기본» and «내 사진» — the room's theme decides that in a room.
  assert.match(box, /const pictureTheme = \(chatId \? theme \?\? appTheme : appTheme\) !== 'classic'/)
  for (const lang of ['en', 'ru']) assert.ok(JSON.parse(readFileSync(`src/shared/i18n/${lang}.json`, 'utf8'))['전체 테마 따름'], lang)
})
