import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #442 D1 · D2 (review 12-20 19:0x; reports/review/2026-12-20-0107-fixes-recheck.md): quitting with the photo box open and its chat no longer on
// screen. The real box, the real give-back and the real flush; main is stood in for only by its own rule for a closing app (index.ts handle · guard).
const main = readFileSync('src/main/index.ts', 'utf8')
const whileClosing = (channel: string): boolean => { const from = main.indexOf(`  handle('${channel}', `); assert.ok(from > 0, channel); return /, true\)$/.test(main.slice(from, main.indexOf("\n  handle('", from + 1)).trimEnd()) }
const saved: string[] = [], state = { breaks: false }
// The renderer's modules touch the page as they load; a stand-in that answers anything lets them load in Node (history-hook-order-render.test.ts).
const anything: unknown = new Proxy(function () {}, { get: (_t, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : anything, apply: () => anything, construct: () => anything as object })
for (const name of ['document', 'localStorage', 'sessionStorage', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'HTMLElement', 'Element', 'Node', 'Image'])
  if (!(name in globalThis)) Object.defineProperty(globalThis, name, { value: anything, configurable: true, writable: true })
Object.defineProperty(globalThis, 'window', { configurable: true, value: new Proxy({ morse: { onEvent: () => () => {}, snapshot: async () => null, discardAttachment: async () => {},
  giveBackComposerWords: async (_uid: string, chatId: string, text: string) => { if (!whileClosing('give-back-composer-words') || state.breaks) throw new Error('허용되지 않은 요청입니다.'); saved.push(`${chatId}:${text}`); return true } } } as Record<string | symbol, unknown>, { get: (own, key) => key in own ? own[key] : anything }) })
const box = () => import('../../src/renderer/src/boxes/send-files-box'), ui = () => import('../../src/renderer/src/app/ui'), words = () => import('../../src/renderer/src/history/composer-text'), drafts = () => import('../../src/renderer/src/app/drafts')
const draft = { id: 'd1', kind: 'media', items: [{ id: 'i1', name: 'a.jpg', kind: 'image', size: 1 }] } as never
// The box open over a chat whose field held `held`, its caption then changed to `caption`, and the chat left.
async function opened(chatId: string, held: string, caption: string): Promise<{ layers(): number }> {
  let field = held; const leave = (await words()).registerComposerField('me', chatId, { text: () => field, clear: () => { field = '' }, restore: value => { field = value } })
  const { ui: shown } = await ui() as unknown as { ui(): { layers: { render(close: () => void): { props: { onCaption(value: string): void } } }[] } }
  ;(await box()).showSendFilesBox('me', chatId, draft, () => null)
  shown().layers.at(-1)!.render(() => {}).props.onCaption(caption); leave()
  return { layers: () => shown().layers.length }
}

test('D1: quitting with the box open over a chat that was left keeps the words as that chat\'s draft', async () => {
  const at = await opened('c1', '쓰던 글', '고친 설명'); await (await drafts()).flushDrafts()
  assert.deepEqual(saved, ['c1:고친 설명']); assert.equal(at.layers(), 0)
})

test('D1: words that could not be written stop the quit, and stay in the box to be copied; the next quit tries again', async () => {
  saved.length = 0; state.breaks = true; const at = await opened('c2', '쓰던 글', '고친 설명')
  await assert.rejects((await drafts()).flushDrafts()); assert.equal(at.layers(), 1); assert.deepEqual(saved, [])
  state.breaks = false; await (await drafts()).flushDrafts(); assert.deepEqual(saved, ['c2:고친 설명']); assert.equal(at.layers(), 0)
  await (await drafts()).flushDrafts(); assert.equal(saved.length, 1, 'given back once')
})

test('D2: the box\'s words never go over a message being edited: they are the new message\'s draft', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8'), from = compose.indexOf('    restore: words => {'), restore = compose.slice(from, compose.indexOf('\n    }\n', from))
  assert.ok(from > 0); assert.match(restore, /\n\s+write\(words\)/); assert.doesNotMatch(restore, /change\(/); assert.match(restore, /if \(!editing\) requestAnimationFrame/)
  assert.match(compose, /function write\(next: string\): void \{\n\s+latest\.current = next; dirty\.current = true; setText\(next\)/); assert.match(compose, /if \(editing\) \{ setEditText\(next\); keepEdit\(editing, next\); return \}\n(?:\s+setKeying\(true\)[^\n]+\n)?\s+write\(next\)/)
})
