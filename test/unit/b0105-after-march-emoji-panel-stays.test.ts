// Carried from the line after March (tests of 04f623b52).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// P2 gaps-47 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-47.md): photo editor · send box — S, no new words.
const read = (path: string): string => readFileSync(path, 'utf8')

// E2 (review 05:3x): the emoji panel was taken down when closed — opened again it started at the top with its search gone.
// tdesktop only hides its panel (chat_helpers/tabbed_panel.cpp:459-467; emoji_list_widget.cpp:3470-3484 keeps the place and the
// search). The panel stays once opened, hidden while closed (visibility, so its place stays); its away-click and Esc listen
// only while open, and «최근 사용» is read again each time it opens (B57: not under the pointer while picking).
test('G47-E2 the emoji panel keeps its place and search when closed and opened again', () => {
  const panel = read('src/renderer/src/history/entity-panel.tsx')
  assert.match(panel, /export function EntityPanel\(\{ accountUid, place, open = true, onEmoji,/)
  assert.match(panel, /useEffect\(\(\) => \{\n\s*if \(!open\) return\n\s*const away = /)
  assert.match(panel, /useShortcut\(95, command => \{\n\s*if \(!open \|\| command !== 'back'\) return false/)
  assert.match(panel, /useEffect\(\(\) => \{ if \(open\) setRecent\(recentEmojiShown\(readRecentEmoji\(\)\)\) \}, \[open\]\)/)
  assert.match(panel, /<div ref=\{root\} className=\{`entity-panel\$\{open \? '' : ' closed'\}`\} inert=\{!open\} aria-hidden=\{!open\} role="dialog"/)
  for (const path of ['src/renderer/src/history/compose.tsx', 'src/renderer/src/channels/channel-inquiry-panel.tsx']) {
    const source = read(path)
    assert.match(source, /const \[entitiesSeen, setEntitiesSeen\] = useState\(false\)/, path)
    assert.match(source, /useEffect\(\(\) => \{ if \(entities\) setEntitiesSeen\(true\) \}, \[entities\]\)/, path)
    assert.match(source, /\{\(entities \|\| entitiesSeen\) && <EntityPanel accountUid=\{accountUid\} open=\{entities\} /, path)
  }
  assert.match(read('src/renderer/src/styles/history.css'), /\.entity-panel\.closed \{ visibility: hidden; pointer-events: none \}/)
})

// Kept in the page, its stickers must not play on unseen.
test('a closed panel holds its stickers, and an opened one lets them go on', async () => {
  const seen: (() => void)[] = []
  class Seer { constructor(private readonly tell: (entries: { target: unknown; isIntersecting: boolean }[]) => void) {} observe(target: unknown): void { seen.push(() => this.tell([{ target, isIntersecting: true }])) } unobserve(): void {} disconnect(): void {} }
  const world = globalThis as unknown as { IntersectionObserver?: unknown }; const before = world.IntersectionObserver; world.IntersectionObserver = Seer
  try {
    const { watchSticker, stickerPanelTurned } = await import('../../src/renderer/src/history/sticker-playback')
    let closed = false, playing = false
    const video = { play: () => { playing = true; return Promise.resolve() }, pause: () => { playing = false }, closest: (query: string) => query === '.entity-panel.closed' && closed ? {} : null }
    const watch = watchSticker(video as never); watch.setMoves(true); for (const tell of seen) tell()
    assert.equal(playing, true, 'open')
    closed = true; stickerPanelTurned(); assert.equal(playing, false, 'closed')
    closed = false; stickerPanelTurned(); assert.equal(playing, true, 'opened again')
    watch.stop()
  } finally { world.IntersectionObserver = before }
})
