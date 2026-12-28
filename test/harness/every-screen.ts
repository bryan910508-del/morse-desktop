// Opens every screen of the renderer once, over the fake bridge (the review, 12-25: an Android version closed on its chat settings with all its tests
// green, as nothing had ever opened that screen). In a frame of its own each time it presses whatever has a press, a double press or a menu, goes on
// from every state not seen before, and says what broke and which components were never drawn. `/every-screen.html`, then `window.everyScreen`.
//   ?start=group=4,short  the harness's own switches, one start each      ?deep=9  how many presses deep
//   ?name=a  a run of its own; it is kept, and goes on after a reload      ?fresh  from the start
//   ?enough=80  ends after so many ways in a row that drew nothing new
//   ?start=cut  with no line: everything asked of main is refused. `everyScreen.none`: where it says there is none of something, or still waits.
//   ?size=380x480  the window's size (380 × 480 is the smallest it goes). `everyScreen.off`: what stands past its edge, is cut without dots, or lies under another.
//   ?start=long  every name as long as people make them. `everyScreen.off` then also has what such a name pushes out of its place.
//   ?start=far=word  the data at its ends (extreme.ts): long, word, emoji, arabic or mixed.
//   ?words  writes something in every empty field but a search's, so that what waits for words can be pressed too.
//   ?twice  every press is made twice, as an impatient hand does. `everyScreen.twice`: what was then asked of main two times in the same words.
//   A painted ground that looks like a button but is not pressed with the button in it, and a press under 24 px, are in `everyScreen.dead` (#1014).
//   Words that can hardly be read on what is behind them (under 3 : 1) are in `everyScreen.pale`; `?start=dark` for the dark look.
// Every load of the app leaves some 5 MB and more in the page's process whatever is let go of, and loading the page itself again gives nothing back: an
// hour in one tab came to 8.6 GB (12-25). So it rests after 40 ways (`?rest=100` for more; `everyScreen.rest`): close the tab, open the same address without «fresh» in a new
// one, and it goes on where it was.
import { showBox } from './boxes'

const sources = import.meta.glob('../../src/renderer/src/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const parts = new Map<string, string>()
for (const [file, words] of Object.entries(sources)) for (const found of words.matchAll(/^(?:export )?(?:default )?(?:function ([A-Z]\w*)|const ([A-Z]\w*) = (?:memo|forwardRef|lazy|\([^)]*\)[^=]*=>|function))/gm)) parts.set((found[1] ?? found[2])!, file.replace('../../src/renderer/src/', ''))
const switches = new URLSearchParams(location.search), deep = Number(switches.get('deep') ?? 9), kept = `everyScreen.${switches.get('name') ?? 'a'}`
const starts = (switches.get('start') ?? 'plain').split(','), enough = Number(switches.get('enough') ?? 80)
interface Step { how: 'click' | 'double' | 'menu'; what: string; nth: number; kind: string }
interface Trip { start: string; steps: Step[]; again?: boolean }
interface Broken { trip: string; said: string }
interface Kept { twice?: [string, string][]; dead?: [string, string][]; off?: [string, string][]; none?: [string, string][]; pale?: [string, string][]; queue: Trip[]; pressed: string[]; times: [string, number][]; drawn: [string, string][]; states: string[]; broken: Broken[]; warned: [string, string][]; lost: string[]; once?: string[]; trips: number; presses: number; started: number; done: boolean; doing: Trip | null; since?: number }
if (switches.has('fresh')) localStorage.removeItem(kept)
const before = JSON.parse(localStorage.getItem(kept) ?? 'null') as Kept | null
const drawn = new Map<string, string>(before?.drawn), states = new Set<string>(before?.states), broken: Broken[] = before?.broken ?? [], lost: string[] = before?.lost ?? [], once: string[] = before?.once ?? []
const warned = new Map<string, string>(before?.warned) // what React only remarks on, and where it was first said
const pale = new Map<string, string>(before?.pale) // what can hardly be read, and where it was first seen
const dead = new Map<string, string>(before?.dead) // what looks pressed and is not, or is too small to hit, and where it was first seen
const none = new Map<string, string>(before?.none) // with no line: «there is none», or a wait that nothing ends
const off = new Map<string, string>(before?.off) // what does not fit in the window, and where it was first seen
const twice = new Map<string, string>(before?.twice) // what two quick presses asked for two times
const report = { warned, pale, dead, none, off, twice, done: false, trips: before?.trips ?? 0, presses: before?.presses ?? 0, doing: null as Trip | null, started: before?.started ?? Date.now(), broken, once, lost, states, drawn, never: [] as string[], stop: false, rest: false }
Object.assign(window, { everyScreen: report, everyScreenLook: { misfit, unread, hardToRead, unpressed } }) // the three looks by hand, on `frames[0]`
// A slow machine ends a way late, and a page loaded again meanwhile empties it: whatever broke is gone once more, that way alone, and told when it breaks twice.
let ended = (_trip: Trip, _said: string): void => {}
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const told = (trip: Trip): string => [trip.start, ...trip.steps.map(step => `${step.how === 'click' ? '' : step.how + ' '}«${step.what}»${step.nth ? '#' + step.nth : ''}`)].join(' › ')
type Fiber = { type: unknown; return: Fiber | null; child: Fiber | null; sibling: Fiber | null; stateNode: { current?: Fiber } | null }
// `const Row = memo(function Row` is served as «Row2».
const known = (name: string): string => parts.has(name) ? name : name.replace(/\d+$/, '')
const nameOf = (type: unknown): string => typeof type === 'function' ? known((type as { displayName?: string }).displayName ?? type.name) : type && typeof type === 'object' ? nameOf((type as { type?: unknown; render?: unknown }).type ?? (type as { render?: unknown }).render) : ''
function mounted(page: Window): string[] {
  const names = new Set<string>()
  for (const element of [page.document.getElementById('root'), ...page.document.body.children]) {
    const key = element && Object.keys(element).find(each => each.startsWith('__reactContainer$')), top = key ? (element as unknown as Record<string, Fiber>)[key]! : null
    // React holds the tree twice; the one on the screen is the root's own «current».
    const stack = top ? [top.stateNode?.current ?? top] : []
    while (stack.length) { const fiber = stack.pop()!; const name = nameOf(fiber.type); if (parts.has(name)) names.add(name); if (fiber.child) stack.push(fiber.child); if (fiber.sibling) stack.push(fiber.sibling) }
  }
  return [...names].sort()
}
// The component a press belongs to: a plain button of the settings is not one of the feed's.
const owner = (element: Element): string => { const key = Object.keys(element).find(each => each.startsWith('__reactFiber$')); for (let fiber = key ? (element as unknown as Record<string, Fiber>)[key]! : null; fiber; fiber = fiber.return) { const name = nameOf(fiber.type); if (parts.has(name)) return name } return '' }
const label = (element: Element): string => (element.getAttribute('aria-label') || element.getAttribute('title') || (element as HTMLElement).innerText || element.getAttribute('class') || element.tagName).replace(/\s+/g, ' ').trim().slice(0, 36)
// What can be pressed: whatever React gave a press to, seen on the screen and not under another layer.
function presses(page: Window): { step: Step; element: Element }[] {
  const out: { step: Step; element: Element }[] = [], seen = new Map<string, number>()
  for (const element of page.document.body.querySelectorAll('*')) {
    const key = Object.keys(element).find(each => each.startsWith('__reactProps$')), props = key ? (element as unknown as Record<string, Record<string, unknown>>)[key]! : null
    if (!props || (element as HTMLButtonElement).disabled) continue
    const box = element.getBoundingClientRect()
    if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.top > page.innerHeight * 3) continue
    const x = Math.min(Math.max(box.left + box.width / 2, 1), page.innerWidth - 2), y = box.top + Math.min(box.height / 2, 200), top = y >= 0 && y < page.innerHeight ? page.document.elementFromPoint(x, y) : element
    if (top && !element.contains(top) && !top.contains(element)) continue
    for (const [how, names] of [['click', ['onClick', 'onMouseDown', 'onPointerDown']], ['double', ['onDoubleClick']], ['menu', ['onContextMenu']]] as const) {
      if (!names.some(name => typeof props[name] === 'function')) continue
      const what = label(element), id = `${how}|${what}`, nth = seen.get(id) ?? 0
      seen.set(id, nth + 1); if (nth < 2) out.push({ step: { how, what, nth, kind: `${owner(element)}.${(element.getAttribute('class') ?? element.tagName).split(' ')[0]!}` }, element })
    }
  }
  return out
}
function press(page: Window & typeof globalThis, how: Step['how'], element: Element): void {
  element.scrollIntoView({ block: 'center' })
  const box = element.getBoundingClientRect(), at = { bubbles: true, cancelable: true, composed: true, view: page, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: how === 'menu' ? 2 : 0, detail: how === 'double' ? 2 : 1 }
  const pointer = (type: string) => element.dispatchEvent(new page.PointerEvent(type, { ...at, pointerId: 1, isPrimary: true })), mouse = (type: string) => element.dispatchEvent(new page.MouseEvent(type, at))
  pointer('pointerdown'); mouse('mousedown'); pointer('pointerup'); mouse('mouseup')
  if (how === 'menu') mouse('contextmenu'); else if (how === 'double') { mouse('click'); mouse('click'); mouse('dblclick') } else mouse('click')
}
// Nothing leaves the frame: no clipboard, microphone, camera, file dialog, window, full screen or sound.
function shut(page: Window & typeof globalThis): void {
  const no = async () => { throw new page.DOMException('not in this harness', 'NotAllowedError') }
  page.open = () => null; page.print = () => {}; page.confirm = () => true; page.alert = () => {}
  const own = (target: object, name: string, value: unknown) => { try { Object.defineProperty(target, name, { configurable: true, value }) } catch { /* a page without it */ } }
  own(page.navigator, 'clipboard', { writeText: async () => {}, write: async () => {}, readText: async () => '', read: async () => [] })
  own(page.navigator, 'mediaDevices', { getUserMedia: no, getDisplayMedia: no, enumerateDevices: async () => [], addEventListener: () => {}, removeEventListener: () => {} })
  own(page.document, 'execCommand', () => false)
  // A focus taken over and over names who takes it, then stops.
  const focus = page.HTMLElement.prototype.focus; let taken = 0
  own(page.HTMLElement.prototype, 'focus', function (this: HTMLElement, options?: FocusOptions) {
    if (++taken > 3000) { const stack = new Error('focus taken 3000 times').stack ?? ''; localStorage.setItem('everyScreenFocus', `${this.tagName}.${this.className} ${stack}`); throw new Error('focus taken 3000 times') }
    focus.call(this, options)
  })
  own(page.Element.prototype, 'requestFullscreen', no); own(page.HTMLInputElement.prototype, 'showPicker', () => {})
  const click = page.HTMLInputElement.prototype.click; own(page.HTMLInputElement.prototype, 'click', function (this: HTMLInputElement) { if (this.type !== 'file') click.call(this) })
  const play = page.HTMLMediaElement.prototype.play; own(page.HTMLMediaElement.prototype, 'play', function (this: HTMLMediaElement) { this.muted = true; return play.call(this) })
  // A film that starts by itself (autoplay) does not pass play(): its level is nothing, whatever the page sets.
  const level = Object.getOwnPropertyDescriptor(page.HTMLMediaElement.prototype, 'volume')!
  Object.defineProperty(page.HTMLMediaElement.prototype, 'volume', { configurable: true, get: () => 1, set(this: HTMLMediaElement) { level.set!.call(this, 0) } })
  page.addEventListener('loadstart', event => { if (event.target instanceof page.HTMLMediaElement) level.set!.call(event.target, 0) }, true)
  page.document.addEventListener('click', event => { if ((event.target as Element).closest?.('a[href]')) event.preventDefault() }, true)
}
type Colour = [number, number, number, number]
const colour = (words: string): Colour => { const part = /rgba?\(([^)]*)\)/.exec(words)?.[1]?.split(/[\s,/]+/).filter(Boolean).map(Number) ?? [0, 0, 0, 0]; return [part[0]!, part[1]!, part[2]!, part[3] ?? 1] }
const over = (top: Colour, under: Colour): Colour => [0, 1, 2].map(at => top[at]! * top[3] + under[at]! * (1 - top[3])).concat(1) as Colour
const light = (of: Colour): number => { const [r, g, b] = of.slice(0, 3).map(one => { const part = one / 255; return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4 }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b }
// The words on the screen against what lies under them. A picture, a video or a painted ground under them is left out: only an eye can say.
function hardToRead(page: Window & typeof globalThis): [string, string][] {
  const out: [string, string][] = [], walk = page.document.createTreeWalker(page.document.body, 4)
  while (walk.nextNode()) {
    const words = walk.currentNode.textContent!.trim(), element = walk.currentNode.parentElement
    if (!words || !element || element.closest('style,script,:disabled,[aria-disabled=true]')) continue
    const box = element.getBoundingClientRect(), x = box.left + box.width / 2, y = box.top + box.height / 2
    if (box.width < 4 || box.height < 4 || x < 0 || y < 0 || x > page.innerWidth || y > page.innerHeight) continue
    const pile = page.document.elementsFromPoint(x, y), at = pile.findIndex(each => each === element || element.contains(each))
    if (at < 0 || pile.slice(0, at).some(each => !each.contains(element) && !element.contains(each))) continue
    let clear = 1; for (let each: Element | null = element; each; each = each.parentElement) clear *= Number(page.getComputedStyle(each).opacity)
    let ground: Colour | null = null, picture = false; const grounds: Colour[] = []
    for (const each of pile.slice(at)) {
      const style = page.getComputedStyle(each)
      if (/^(IMG|VIDEO|CANVAS|svg)$/i.test(each.tagName) || style.backgroundImage !== 'none') { picture = true; break }
      const one = colour(style.backgroundColor); if (one[3] > 0) grounds.push(one); if (one[3] >= 1) { ground = one; break }
    }
    if (picture || !ground) continue
    for (const one of grounds.slice(0, -1).reverse()) ground = over(one, ground)
    const ink = colour(page.getComputedStyle(element).color); if (clear < 0.05) continue
    const a = light(over([ink[0], ink[1], ink[2], ink[3] * clear], ground)), b = light(ground), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    if (ratio < 3) out.push([`${element.tagName.toLowerCase()}.${(element.getAttribute('class') || element.parentElement?.getAttribute('class') || '').split(' ')[0]} ${ratio.toFixed(1)}`, words.slice(0, 24)])
  }
  return out
}
// What a screen says with no line: that there is none of something, though it was never read, or a spinner still turning.
function unread(page: Window): [string, string][] {
  const out: [string, string][] = [], walk = page.document.createTreeWalker(page.document.body, 4), shown = (element: Element): boolean => { const box = element.getBoundingClientRect(); return box.width > 3 && box.height > 3 }
  while (walk.nextNode()) { const words = walk.currentNode.textContent!.trim(), element = walk.currentNode.parentElement; if (element && shown(element) && /없습니다|없어요|없음/.test(words) && !/수 없/.test(words)) out.push(['says', words.slice(0, 60)]) }
  for (const each of page.document.querySelectorAll('.spinner, [role=status]')) if (shown(each)) out.push(['waits', label(each.closest('[role=dialog]') ?? each.parentElement ?? each).slice(0, 60)])
  return out
}
const lights = { left: 12, top: 11, right: 66, bottom: 25 }
// What does not fit: words or a button past the window's edge with nothing to roll them in by, words cut off without dots, a button whose middle is another's.
function misfit(page: Window & typeof globalThis): [string, string][] {
  const out: [string, string][] = [], name = (element: Element): string => `${element.tagName.toLowerCase()}.${(element.getAttribute('class') || element.parentElement?.getAttribute('class') || '').split(' ')[0]}`
  const rolls = (element: Element): boolean => { for (let each: Element | null = element; each; each = each.parentElement) if (/auto|scroll/.test(page.getComputedStyle(each).overflowX) && each.scrollWidth > each.clientWidth + 1) return true; return false }
  const rollsUp = (element: Element): boolean => { for (let each: Element | null = element; each; each = each.parentElement) if (/auto|scroll/.test(page.getComputedStyle(each).overflowY)) return true; return false }
  const layer = (element: Element): Element | null => element.closest('[role=dialog],[role=menu],[class*=layer]')
  // What has rolled out of its own list is not under what stands there.
  const rolledOut = (element: Element, x: number, y: number): boolean => { for (let each = element.parentElement; each; each = each.parentElement) if (page.getComputedStyle(each).overflowY !== 'visible') { const box = each.getBoundingClientRect(); if (x < box.left || x > box.right || y < box.top || y > box.bottom) return true } return false }
  const cutOff = (element: Element): boolean => {
    const range = page.document.createRange(); range.selectNodeContents(element); const words = range.getBoundingClientRect()
    for (let each: Element | null = element; each; each = each.parentElement) {
      const style = page.getComputedStyle(each), box = each.getBoundingClientRect()
      if (style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none' || /auto|scroll/.test(style.overflowX + style.overflowY)) return false
      if (/hidden|clip/.test(style.overflowX) && box.width > 3 && (words.right > box.right + 1 || words.left < box.left - 1)) return true
      if (/hidden|clip/.test(style.overflowY) && box.height > 3 && (words.bottom > box.bottom + 3 || words.top < box.top - 3)) return true
    }
    return false
  }
  for (const element of page.document.body.querySelectorAll('*')) {
    const looks = page.getComputedStyle(element)
    // A list that rolls down, yet something in it makes it wider than it is: it can be pushed sideways, and what stands at its end is not seen.
    if (/auto|scroll/.test(looks.overflowY) && element.clientHeight > 40 && element.scrollWidth > element.clientWidth + 2 && looks.overflowX !== 'hidden') out.push([`wide ${name(element)}`, label(element.closest('[role=dialog]') ?? element).slice(0, 60)])
    // A list that rolls inside something that rolls as well: two bars side by side, and the wheel moves the one and then the other.
    if (/auto|scroll/.test(looks.overflowY) && element.scrollHeight > element.clientHeight + 2 && element.clientHeight > 60 && !element.matches('textarea')) for (let each = element.parentElement; each; each = each.parentElement) if (/auto|scroll/.test(page.getComputedStyle(each).overflowY) && each.scrollHeight > each.clientHeight + 2) { out.push([`double ${name(element)} in ${name(each)}`, label(element.closest('[role=dialog]') ?? element).slice(0, 60)]); break }
    if (element.matches('.avatar-initials')) {
      const letter = element.getBoundingClientRect(), circle = element.closest('.avatar')!.getBoundingClientRect()
      if (circle.width > 3 && Math.abs(letter.left + letter.right - circle.left - circle.right) > 4) out.push([`letter ${element.closest('.avatar')!.parentElement!.className.split(' ')[0]}`, label(element)])
    }
    // The browser's own look: nothing of the app's was given to it.
    if (element.matches('input:not([type=radio],[type=checkbox],[type=range],[type=file],[type=color],[type=hidden]), textarea, select') && element.getBoundingClientRect().width > 3 && looks.borderTopWidth !== '0px' && (looks.borderTopStyle === 'inset' || element.getBoundingClientRect().height < 26)) out.push([`bare ${name(element)}`, label(element)])
    const own = [...element.childNodes].some(node => node.nodeType === 3 && node.textContent!.trim()), button = element.matches('button,[role=button],input,textarea,a')
    if (!own && !button) continue
    const box = element.getBoundingClientRect(), style = page.getComputedStyle(element)
    // Below the window (or above it) with nothing that rolls it into sight: it is never seen and never pressed.
    if (box.width > 3 && box.height > 3 && style.visibility !== 'hidden' && (box.bottom > page.innerHeight + 4 || box.top < -4) && !rollsUp(element) && element.checkVisibility({ opacityProperty: true })) out.push([`${box.top < -4 ? 'above' : 'below'} ${name(element)}`, label(element)])
    if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.top > page.innerHeight || style.visibility === 'hidden' || !element.checkVisibility({ opacityProperty: true })) continue
    const x = box.left + box.width / 2, y = box.top + box.height / 2
    if ((box.right > page.innerWidth + 1 || box.left < -1) && box.right > 0 && box.left < page.innerWidth && !rolls(element)) out.push([`edge ${name(element)}`, label(element)])
    if (own && cutOff(element)) out.push([`cut ${name(element)}`, label(element)])
    // On mac the window's own buttons lie over the page (hiddenInset, 12 px in and 11 down): no word and no button may stand under them.
    if (page.document.documentElement.dataset.platform === 'macOS' && box.left < lights.right && box.top < lights.bottom) {
      const range = page.document.createRange(); range.selectNodeContents(element)
      for (const part of button ? [box] : range.getClientRects()) {
        const left = Math.max(part.left, lights.left), right = Math.min(part.right, lights.right), up = Math.max(part.top, lights.top), down = Math.min(part.bottom, lights.bottom)
        if (right - left < 2 || down - up < 2) continue
        const there = page.document.elementFromPoint((left + right) / 2, (up + down) / 2)
        if (there && (element.contains(there) || there.contains(element)) && layer(there) === layer(element)) { out.push([`lights ${name(element)}`, label(element)]); break }
      }
    }
    // Dots where the harness's own short names stand: there the place is too small, not the name too long.
    if (own && looks.textOverflow === 'ellipsis' && element.scrollWidth > element.clientWidth + 1 && !/\blong\b|\bfar=/.test(starts.join())) out.push([`dots ${name(element)}`, label(element)])
    if (button && x > 0 && y > 0 && x < page.innerWidth && y < page.innerHeight) {
      const top = page.document.elementFromPoint(x, y)
      if (top && !element.contains(top) && !top.contains(element) && layer(top) === layer(element) && !top.closest('label')?.contains(element) && style.pointerEvents !== 'none' && !rolledOut(element, x, y)) out.push([`under ${name(element)} < ${name(top)}`, label(element)])
    }
  }
  return out
}
// #1014 (the user, 12-26: a button's ground did nothing, only its words did): a ground of its own — a colour or a line, rounded, no bigger than a row —
// round one thing that is pressed, reaching more than 3 px past it while nothing on it takes the press; and what is pressed but under 24 px either way.
function unpressed(page: Window & typeof globalThis): [string, string][] {
  const out: [string, string][] = [], name = (element: Element): string => `${element.tagName.toLowerCase()}.${(element.getAttribute('class') || element.parentElement?.getAttribute('class') || '').split(' ')[0]}`
  const takes = (element: Element): boolean => { const key = Object.keys(element).find(each => each.startsWith('__reactProps$')), props = key ? (element as unknown as Record<string, Record<string, unknown>>)[key]! : null
    return Boolean(props && ['onClick', 'onMouseDown', 'onPointerDown'].some(each => typeof props[each] === 'function')) || element.matches('button,a[href],label,input,textarea,select,summary') }
  for (const element of page.document.body.querySelectorAll('*')) {
    const box = element.getBoundingClientRect(), style = page.getComputedStyle(element)
    if (box.width < 4 || box.height < 4 || box.bottom < 0 || box.top > page.innerHeight || style.visibility === 'hidden' || style.pointerEvents === 'none' || !element.checkVisibility({ opacityProperty: true })) continue
    if (element.matches('button,[role=button],a[href]') && (box.width < 23.5 || box.height < 23.5) && !element.closest('label') && style.display !== 'inline') {
      // A press may reach past what is seen (::before, ::after): asked of the page itself, 12 px from the middle each way.
      const x = box.left + box.width / 2, y = box.top + box.height / 2, reaches = [[-11, 0], [11, 0], [0, -11], [0, 11]].every(([dx, dy]) => { const there = page.document.elementFromPoint(x + dx!, y + dy!); return there && (element.contains(there) || takes(there)) })
      if (!reaches) out.push([`small ${name(element)} ${Math.round(box.width)}×${Math.round(box.height)}`, label(element)])
    }
    if (box.height > 96 || box.width > 560 || takes(element) || parseFloat(style.borderTopLeftRadius) < 2 || (colour(style.backgroundColor)[3] < .03 && style.backgroundImage === 'none' && (style.borderTopWidth === '0px' || colour(style.borderTopColor)[3] < .03))) continue
    let above = element.parentElement; while (above && above !== page.document.body && !takes(above)) above = above.parentElement
    if (above && above !== page.document.body) continue
    const inside = [...element.querySelectorAll('*')].filter(each => takes(each) && !takes(each.parentElement!) && each.getBoundingClientRect().width > 3)
    if (inside.length !== 1) continue
    const one = inside[0]!.getBoundingClientRect(), rim = Math.max(one.left - box.left, box.right - one.right, one.top - box.top, box.bottom - one.bottom)
    if (rim > 3) out.push([`ground ${name(element)} > ${name(inside[0]!)} ${Math.round(rim)}px`, label(element)])
  }
  return out
}
// Words in the empty fields of what is on the screen, as if typed.
function write(page: Window & typeof globalThis): void {
  for (const each of page.document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('textarea, input:not([type]), input[type=text]')) {
    if (each.value || each.disabled || each.readOnly || each.closest('.search-field') || !each.getBoundingClientRect().width) continue
    Object.getOwnPropertyDescriptor((each.tagName === 'TEXTAREA' ? page.HTMLTextAreaElement : page.HTMLInputElement).prototype, 'value')!.set!.call(each, '가나다')
    each.dispatchEvent(new page.InputEvent('input', { bubbles: true, data: '가나다', inputType: 'insertText' }))
  }
}
async function settled(page: Window): Promise<void> { let before = -1; for (let turn = 0; turn < 24; turn++) { await wait(45); const now = page.document.body?.querySelectorAll('*').length ?? 0; if (now === before) return; before = now } }
// One load of the app: the way to a press, that press, and from there on whatever is new, until nothing is.
async function go(frame: HTMLIFrameElement, trip: Trip, pick: (trip: Trip, next: Step[]) => Step | null, found: (step: Step) => void): Promise<void> {
  let place = trip
  const said: string[] = [], add = (words: string) => { if (!/Download the React DevTools|\[vite\]|validateDOMNesting|not in this harness|play\(\) (?:request|failed)/.test(words)) said.push(words.slice(0, 400)) }
  frame.src = 'about:blank'; await wait(0)
  await new Promise<void>(resolve => { frame.onload = () => resolve(); frame.src = `/?${trip.start === 'plain' ? '' : trip.start}&n=${report.trips}` })
  const page = frame.contentWindow as Window & typeof globalThis
  shut(page); page.addEventListener('error', event => add(`error: ${event.message}`)); page.addEventListener('unhandledrejection', event => { const why = event.reason as Error; add(`rejected: ${why?.name ?? ''} ${why?.message ?? String(why)}`) })
  page.console.error = (...words: unknown[]) => { const all = words.map(String).join(' '); if (/The above error occurred|Uncaught|Minified React error|Maximum update depth/.test(all)) add('console: ' + all); else if (!/\[vite\]/.test(all) && !warned.has(all.slice(0, 160))) warned.set(all.slice(0, 160), told(place)) }
  const loaded = page.document
  for (let turn = 0; turn < 200 && !page.document.querySelector('#root > *'); turn++) await wait(40)
  await settled(page)
  let last: Step | null = null
  const make = async (step: Step): Promise<boolean> => {
    last = step
    const there = presses(page).find(each => each.step.how === step.how && each.step.what === step.what && each.step.nth === step.nth)
    if (!there) { lost.push(told(place)); return false }
    const calls = (page as unknown as { __harness: { calls: { method: string; args: unknown[] }[] } }).__harness.calls, had = calls.length
    press(page, step.how, there.element); report.presses++
    if (switches.has('twice') && step.how === 'click') { await wait(90); if (there.element.isConnected) press(page, step.how, there.element) }
    await settled(page); await wait(40)
    if (switches.has('words') && page.document === loaded) { write(page); await wait(60) }
    if (switches.has('twice') && page.document === loaded) {
      // An id made anew for each asking is no difference.
      const asked = calls.slice(had).filter(call => /^(send|save|create|delete|remove|add|join|leave|clear|publish|react|pin|forward|enqueue|report|block|invite|change|update|schedule|finish|appoint|resolve|revoke|reset|edit|queue|confirm|vote|close[PG]|set[A-Z]\w*(Chat|User|Pin|Rule|Privacy|Story|Friend|Reaction))/.test(call.method)).map(call => `${call.method} ${JSON.stringify(call.args).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'id')}`)
      for (const one of new Set(asked)) if (asked.filter(each => each === one).length > 1 && !twice.has(one.slice(0, 90))) twice.set(one.slice(0, 90), told(place))
    }
    // «다시 시작» loads the app again: that way ends there, and is no break.
    if (page.document !== loaded) { lost.push(`${told(place)} · the app was loaded again`); return false }
    if (!page.document.querySelector('#root > *')) add('nothing is left on the screen')
    return !said.length
  }
  const look = (): Step[] => {
    if (page.document !== loaded) return []
    const names = mounted(page), had = drawn.size
    for (const name of names) if (!drawn.has(name)) drawn.set(name, told(place))
    if (drawn.size > had && last) found(last)
    for (const words of new Set(said)) ended({ ...place, again: trip.again }, words)
    if (said.length || place.steps.length >= deep) return []
    // A state is what is drawn on it and what it is called, not what is written in its rows.
    const titles = [...page.document.querySelectorAll('h1,h2,h3,[role=dialog],[role=menu]')].map(each => label(each)).join('|'), state = `${trip.start}#${names.join()}#${titles}`
    if (states.has(state)) return []
    // A page behind another draws no frames: what slides or fades in would be found where it began.
    for (const each of page.document.getAnimations()) if (each.effect?.getComputedTiming().iterations !== Infinity) each.finish()
    for (const [what, words] of hardToRead(page)) if (!pale.has(`${trip.start} ${what}`)) pale.set(`${trip.start} ${what}`, `«${words}» · ${told(place)}`)
    for (const [what, words] of unpressed(page)) if (!dead.has(what)) dead.set(what, `«${words}» · ${told(place)}`)
    if (/\bcut\b/.test(trip.start)) for (const [what, words] of unread(page)) if (!none.has(`${what} ${words}`)) none.set(`${what} ${words}`, told(place))
    for (const [what, words] of misfit(page)) if (!off.has(`${trip.start} ${what}`)) off.set(`${trip.start} ${what}`, `«${words}» · ${told(place)}`)
    states.add(state); return presses(page).map(each => each.step)
  }
  for (const [index, step] of trip.steps.entries()) { place = { ...trip, steps: trip.steps.slice(0, index + 1) }; if (!await make(step)) { look(); return } }
  for (;;) {
    const step = pick(place, look())
    if (!step) return
    place = { ...place, steps: [...place.steps, step] }; report.doing = place; await make(step)
  }
}
async function run(): Promise<void> {
  const queue: Trip[] = before?.queue ?? starts.map(start => ({ start, steps: [] })), pressed = new Set<string>(before?.pressed), times = new Map<string, number>(before?.times)
  const keep = (doing: Trip | null, done = false): void => localStorage.setItem(kept, JSON.stringify({ queue, pressed: [...pressed], times: [...times], drawn: [...drawn], states: [...states], broken, warned: [...warned], pale: [...pale], dead: [...dead], none: [...none], off: [...off], twice: [...twice], lost, once, trips: report.trips, presses: report.presses, started: report.started, done, doing, since } satisfies Kept))
  // What has been pressed least comes first, then what is least like what has been pressed, then the shorter way.
  const cost = (step: Step, length: number): number => (times.get(`${step.how}|${step.what}`) ?? 0) * 3 + (times.get(`${step.how}/${step.kind}`) ?? 0) + length
  const count = (step: Step): void => { for (const id of [`${step.how}|${step.what}`, `${step.how}/${step.kind}`]) times.set(id, (times.get(id) ?? 0) + 1) }
  ended = (trip, said) => { if (trip.again) broken.push({ trip: told(trip), said }); else { once.push(`${told(trip)} · ${said}`); queue.unshift({ ...trip, again: true }) } }
  if (before?.doing) ended(before.doing, 'the page itself died, or was loaded again meanwhile')
  const frame = document.createElement('iframe'), [wide, high] = (switches.get('size') ?? '').split('x').map(Number); if (wide && high) { frame.style.width = `${wide}px`; frame.style.height = `${high}px` }
  document.getElementById('frames')!.append(frame)
  let since = before?.since ?? 0
  for (let here = 0; queue.length && since < enough && !report.stop; here++) {
    if (here >= Number(switches.get('rest') ?? 40)) { report.rest = true; document.getElementById('said')!.textContent += ' · resting: close this tab and open the address again in a new one'; return }
    const price = ({ steps }: Trip): number => steps.length ? cost(steps.at(-1)!, steps.length) : -1
    let best = 0
    for (let at = 1; at < queue.length; at++) if (price(queue[at]!) < price(queue[best]!)) best = at
    const trip = queue.splice(best, 1)[0]!, last = trip.steps.at(-1)
    if (!trip.again && last && (times.get(`${last.how}|${last.what}`) ?? 0) >= 4) { here--; continue }
    if (last) count(last)
    report.trips++; report.doing = trip; keep(trip); const had = drawn.size
    const pick = (place: Trip, next: Step[]): Step | null => {
      if (trip.again) return null
      const from = place.steps.at(-1)?.what ?? '', fresh = next.filter(step => { const id = `${place.start}|${from}|${step.how}|${step.what}|${step.nth}`; if (pressed.has(id) || (times.get(`${step.how}|${step.what}`) ?? 0) >= 4) return false; pressed.add(id); return true }).sort((a, b) => cost(a, 0) - cost(b, 0))
      const [first, ...rest] = fresh
      for (const step of rest) queue.push({ ...place, steps: [...place.steps, step] })
      if (first) count(first)
      document.getElementById('said')!.textContent = `${report.trips} loads · ${report.presses} presses · ${queue.length} waiting · ${states.size} states · ${drawn.size}/${parts.size} drawn · ${broken.length} broken`
      return first ?? null
    }
    // What led to something never drawn before is worth more of its kind.
    const found = (step: Step): void => { const id = `${step.how}/${step.kind}`; times.set(id, (times.get(id) ?? 0) - 3) }
    let late = 0
    await Promise.race([go(frame, trip, pick, found).catch(error => { broken.push({ trip: told(report.doing!), said: `the crawl itself: ${String(error)}` }) }), new Promise<void>(resolve => { late = window.setTimeout(() => { ended(report.doing!, 'did not end in 180 s'); resolve() }, 180000) })])
    clearTimeout(late); since = drawn.size > had ? 0 : since + 1; keep(null)
  }
  report.never = [...parts].filter(([name]) => !drawn.has(name)).map(([name, file]) => `${file}:${name}`).sort(); report.done = true; keep(null, true)
}
// `?hand`: nothing runs by itself. `everyScreenOpen('dark', ['상 상대', 'menu:메시지 149'], [380, 480], 0.6)` (or `box:ScheduleBox`, a box no press leads to: boxes.ts; or `css:2:.dialog-row`, the third of those) puts a window beside the others, goes the way whose
// presses begin with (or hold) those words, and answers with what does not fit there — a sheet of screens for an eye. The window's own buttons are drawn in.
async function open(start: string, words: string[], [wide, high]: [number, number], scale = 1): Promise<unknown> {
  const holder = document.createElement('div'), frame = document.createElement('iframe'), title = document.createElement('div'); title.textContent = `${start || 'plain'} ${wide}×${high} › ${words.join(' › ')}`
  holder.style.cssText = `width:${wide * scale}px;height:${high * scale + 16}px;overflow:hidden;margin:3px;font:10px system-ui`; frame.style.cssText = `width:${wide}px;height:${high}px;border:0;transform:scale(${scale});transform-origin:0 0;outline:1px solid #888`
  holder.append(title, frame); document.getElementById('frames')!.append(holder)
  await new Promise<void>(resolve => { frame.onload = () => resolve(); frame.src = `/?${start}&hand=${Math.random()}` })
  const page = frame.contentWindow as Window & typeof globalThis; shut(page)
  for (let turn = 0; turn < 200 && !page.document.querySelector('#root > *'); turn++) await wait(40)
  await settled(page)
  const missed: string[] = []
  for (const each of words) {
    if (each.startsWith('box:')) { const said = await showBox(page, each.slice(4)); if (said) missed.push(said); await settled(page); await wait(350); continue }
    if (each.startsWith('css:')) { const [, nth, one] = /^css:(?:(\d+):)?(.*)$/.exec(each)!, there = page.document.querySelectorAll(one!)[Number(nth ?? 0)]; if (!there) { missed.push(each); break } press(page, 'click', there); await settled(page); await wait(350); continue }
    const how = each.startsWith('menu:') ? 'menu' : 'click', what = each.replace(/^menu:/, ''), all = presses(page).filter(one => one.step.how === how), there = all.find(one => one.step.what === what) ?? all.find(one => one.step.what.startsWith(what)) ?? all.find(one => one.step.what.includes(what))
    if (!there) { missed.push(`${each} (${all.map(one => one.step.what.slice(0, 14)).slice(0, 60).join(' | ')})`); break }
    press(page, how, there.element); await settled(page); await wait(250)
  }
  for (const each of page.document.getAnimations()) if (each.effect?.getComputedTiming().iterations !== Infinity) each.finish()
  if (page.document.documentElement.dataset.platform === 'macOS') { const buttons = page.document.createElement('div'); buttons.style.cssText = 'position:fixed;left:12px;top:11px;z-index:99999;display:flex;gap:6px;pointer-events:none'; buttons.innerHTML = ['#ff5f57', '#febc2e', '#28c840'].map(one => `<i style="width:14px;height:14px;border-radius:50%;background:${one}"></i>`).join(''); page.document.documentElement.append(buttons) }
  return { missed, off: misfit(page).map(one => one.join(' ')), pale: hardToRead(page).map(one => one.join(' ')), dead: unpressed(page).map(one => one.join(' ')) }
}
// Several ways side by side from an empty sheet, `everyScreenSheet(['box:ScheduleBox', '상 상대 › menu:메시지 149'])`; what fits is left out of the answer.
async function sheet(ways: string[], size: [number, number] = [380, 480], scale = .75, start = 'dark'): Promise<unknown> {
  const holder = document.getElementById('frames')!, out: Record<string, unknown> = {}
  holder.replaceChildren(); holder.style.cssText = 'display:flex;flex-wrap:wrap'
  for (const way of ways) { const said = await open(start, way.split(' › '), size, scale) as { missed: string[]; off: string[]; pale: string[] }, off = said.off.filter(each => !each.startsWith('dots')); if (said.missed.length || off.length || said.pale.length) out[way] = { ...said, off } }
  return out
}
Object.assign(window, { everyScreenOpen: open, everyScreenSheet: sheet })
if (!switches.has('hand')) void run()
