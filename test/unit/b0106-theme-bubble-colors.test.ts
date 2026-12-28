// A message of emoji alone has no bubble (iOS MorseChatEmojiOnlyFreeformCluster, tdesktop media_unwrapped.cpp) — in a room with a picture theme too, where the
// rule of one's own bubble gave it the theme's fill with no room at its sides, and its time the theme's weak ink on the dark pill. Which rule wins is worked out
// here as a browser does (specificity, then order), not read off one line.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { chatThemePalettes, chatThemeVariables } from '../../src/shared/chat-themes'

const sheet = ['history', 'chat-themes'].map(name => readFileSync(`src/renderer/src/styles/${name}.css`, 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
const split = (list: string): string[] => { const parts = ['']; let deep = 0; for (const letter of list) { if (letter === '(') deep++; if (letter === ')') deep--; if (letter === ',' && !deep) parts.push(''); else parts[parts.length - 1] += letter } return parts.map(part => part.trim()) }
// «A :is(b, c d)» is read as «A b» and «A c d».
const spread = (selector: string): string[] => { const one = /^(.*\s):is\(([^()]*)\)(.*)$/.exec(selector); return one ? split(one[2]!).flatMap(part => spread(one[1]! + part + one[3]!)) : [selector] }
const rules = [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)].flatMap(([, selectors, body], order) => split(selectors!).flatMap(spread).map(selector => ({ selector, body: body!, order })))
type Weight = [number, number]
const add = (one: Weight, two: Weight): Weight => [one[0] + two[0], one[1] + two[1]]
// One element is its classes and marks («.bubble», «[data-chat-picture]», «strong»); a compound that asks what this does not know (:hover, :has) does not match.
function compound(text: string, own: readonly string[]): Weight | null {
  let weight: Weight = [0, 0], rest = text
  while (rest) {
    const list = /^:(not|is)\(/.exec(rest)
    if (list) {
      let end = list[0].length, deep = 1; while (deep) { if (rest[end] === '(') deep++; if (rest[end] === ')') deep--; end++ }
      const parts = split(rest.slice(list[0].length, end - 1)), hit = parts.map(part => compound(part, own)).filter(Boolean) as Weight[]
      if (list[1] === 'is' ? !hit.length : hit.length) return null
      weight = add(weight, [parts.some(part => /^[.[]/.test(part)) ? 1 : 0, 0]); rest = rest.slice(end); continue
    }
    const one = /^(\.[\w-]+|\[[^\]]+\]|[a-z]+)/.exec(rest)
    if (!one || !own.includes(one[0])) return null
    weight = add(weight, /^[a-z]/.test(one[0]) ? [0, 1] : [1, 0]); rest = rest.slice(one[0].length)
  }
  return weight
}
function styled(property: string, chain: readonly (readonly string[])[]): string | undefined {
  let best: { weight: Weight; order: number; value: string } | null = null
  for (const { selector, body, order } of rules) {
    const value = [...body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].filter(([, name]) => name === property).at(-1)?.[2]!.trim()
    if (!value || /[>+~]/.test(selector.replace(/\([^)]*\)/g, ''))) continue
    const parts = selector.split(/\s+(?![^(]*\))/), last = compound(parts.at(-1)!, chain.at(-1)!)
    if (!last) continue
    let weight: Weight | null = last, at = chain.length - 2
    for (let i = parts.length - 2; i >= 0 && weight; i--) { let hit: Weight | null = null; while (at >= 0 && !(hit = compound(parts[i]!, chain[at--]!))); weight = hit ? add(weight, hit) : null }
    if (weight && (!best || weight[0] - best.weight[0] || weight[1] - best.weight[1] ? !best || (weight[0] - best.weight[0] || weight[1] - best.weight[1]) > 0 : order >= best.order)) best = { weight, order, value }
  }
  return best?.value
}
const room = (themed: boolean, side: 'own' | 'peer', bubble: string[], ...inside: string[][]) => [['.history-widget', ...(themed ? ['[data-chat-picture]'] : [])], ['.history-message', `.${side}`], ['.bubble', ...bubble], ...inside]

test('the way it is worked out here is a browser\'s: an ordinary bubble of one\'s own takes the theme\'s fill, a round video none', () => {
  assert.equal(styled('background', room(false, 'own', [])), 'var(--accent)'); assert.equal(styled('background', room(true, 'own', [])), 'var(--theme-out)')
  assert.equal(styled('background', room(true, 'own', ['.round'])), 'transparent'); assert.equal(styled('color', room(true, 'own', [], ['.bubble-meta'])), 'var(--theme-weak)')
})
test('emoji alone, one\'s own: no bubble and a white time on its pill, in a room with a theme as in one without', () => {
  for (const themed of [false, true]) {
    assert.equal(styled('background', room(themed, 'own', ['.emoji-only'])), 'transparent', `themed ${themed}`)
    assert.equal(styled('color', room(themed, 'own', ['.emoji-only'], ['.bubble-meta'])), '#fff', `themed ${themed}`)
    assert.equal(styled('background', room(themed, 'own', ['.emoji-only'], ['.bubble-meta'])), 'rgb(0 0 0 / .45)')
  }
})
test('what it answers stands on a fill of its own, not on the picture', () => {
  for (const side of ['own', 'peer'] as const) assert.equal(styled('background', room(true, side, ['.emoji-only'], ['.bubble-quote'])), 'var(--bubble-in)', side)
  for (const side of ['own', 'peer'] as const) assert.equal(styled('color', room(true, side, ['.emoji-only'], ['.bubble-quote'], ['strong'])), 'var(--theme-accent-text)', side)
  assert.equal(styled('background', room(true, 'own', [], ['.bubble-quote'])), 'rgb(0 0 0 / .05)', 'in a bubble, as before')
  assert.equal(styled('background', room(false, 'peer', ['.emoji-only'], ['.bubble-quote'])), 'var(--accent-soft)', 'with no theme, as before')
})
// «클래식» has white words on blue; a picture theme has dark words on a light fill (light mode), and the theme a room starts with is one of those. A white rule
// of one's own bubble that no theme rule answers is white on a light fill: a sent link's card, the words that stand for a place or a kind not known, and a
// call's telephone were (contrast 1.2 – 1.8, measured in the drawn page 12-25).
test('nothing in one\'s own bubble stays white in a theme but what stands on a dark pill of its own', () => {
  const white = /^(#fff|rgb\(255 255 255)/, dark = ['.bubble-beside', '.emoji-only', '.round', '.info-over'], left: string[] = []
  let looked = 0
  for (const { selector, body } of rules) {
    if (!selector.startsWith('.history-message.own ') || dark.some(mark => selector.includes(mark))) continue
    const parts = selector.split(/\s+/).slice(1).map(part => part.match(/^[a-z]+|\.[\w-]+/g)!)
    const chain = room(true, 'own', parts[0]![0] === '.bubble' ? parts[0]!.slice(1) : [], ...(parts[0]![0] === '.bubble' ? parts.slice(1) : parts))
    for (const property of ['color', 'background', 'border-left-color']) if (white.test(body.match(new RegExp(`(?:^|[;\\s])${property}: ([^;]+)`))?.[1]?.trim() ?? '')) { looked++; const now = styled(property, chain); if (white.test(now ?? '')) left.push(`${selector} ${property}: ${now}`) }
  }
  assert.ok(looked >= 14, `the rules are read (${looked})`); assert.deepEqual(left, [])
})
test('a sent link\'s card and the words that stand for a place read on the theme\'s fill', () => {
  assert.equal(styled('color', room(true, 'own', [], ['.bubble-link-card'])), 'var(--theme-text)'); assert.equal(styled('color', room(true, 'own', [], ['.bubble-link-card'], ['.bubble-link-card-text'], ['small'])), 'var(--theme-weak)')
  assert.equal(styled('color', room(true, 'own', [], ['.bubble-text'], ['em'])), 'var(--theme-weak)'); assert.equal(styled('color', room(false, 'own', [], ['.bubble-text'], ['em'])), 'rgb(255 255 255 / .8)', 'white on blue, as before')
})

// #997 (the user 12-26 «응 파란색으로 통일해라», read-check-1226.png): the read mark is one blue in every theme — a deeper one on a light bubble, the same one
// as on a photo, in the classic look and on a dark bubble. The one tick of a message not read yet and the time keep the theme's weak ink.
const light = (hex: string): number => { const part = [1, 3, 5].map(at => { const c = parseInt(hex.slice(at, at + 2), 16) / 255; return c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4 }); return .2126 * part[0]! + .7152 * part[1]! + .0722 * part[2]! }
const contrast = (one: string, two: string): number => { const [a, b] = [light(one), light(two)].sort((x, y) => y - x); return (a! + .05) / (b! + .05) }
test('#997 the read mark is blue in every theme, seen on its bubble', () => {
  for (const [id, palette] of Object.entries(chatThemePalettes)) for (const mode of ['light', 'dark'] as const) {
    const read = chatThemeVariables(id as never, mode === 'dark')!['--theme-read']
    assert.equal(read, mode === 'light' ? '#1F74DB' : '#64B5FF', `${id} ${mode}`)
    assert.ok(contrast(read, palette[mode].out) >= 3.6, `${id} ${mode} ${contrast(read, palette[mode].out).toFixed(2)}`)
  }
  const mark = (themed: boolean, bubble: string[]) => styled('--read-check', room(themed, 'own', bubble, ['.bubble-meta']))
  assert.equal(styled('color', room(true, 'own', [], ['.bubble-meta'], ['.read-mark'])), 'var(--read-check)')
  assert.equal(mark(true, []), 'var(--theme-read)'); assert.equal(mark(false, []), undefined)
  for (const over of ['.info-over', '.round', '.emoji-only']) assert.equal(mark(true, [over]), undefined, `${over}: on its dark pill, as it is`)
  assert.match(readFileSync('src/renderer/src/styles/tokens.css', 'utf8'), /--read-check: #64B5FF;/)
})
