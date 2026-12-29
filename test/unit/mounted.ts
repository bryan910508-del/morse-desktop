import * as React from 'react'

// A component run as React would run it, without a page: its hooks on slots of its own, its tree kept to be read and pressed (as b0241-record-on-754.test.ts
// does for the recorders). Components inside it are not run; they stand in the tree with the props they were given.
export type Drawn = { type: unknown; props: Record<string, unknown> }
const drawn = (node: unknown): node is Drawn => Boolean(node) && typeof node === 'object' && 'props' in (node as object) && 'type' in (node as object)
// Everything drawn, also what is handed over in another prop than its children (a box's buttons).
const flat = (node: unknown): Drawn[] => Array.isArray(node) ? node.flatMap(flat) : drawn(node) ? [node, ...Object.values(node.props).flatMap(flat)] : []
const wrote = (node: unknown): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(wrote).join('') : drawn(node) ? wrote(node.props.children) : ''
const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!

export interface Mounted { readonly all: Drawn[]; readonly text: string; find(words: string): Drawn; press(words: string): void; redraw(): void; batch(run: () => void): void; end(): void }
// `memo`: useMemo and useCallback keep what they made while what it stands on is the same, for a component whose effects stand on those.
export function mounted(element: unknown, memo = false): Mounted {
  if (!drawn(element)) throw new Error('nothing to draw')
  const component = element.type as (props: unknown) => unknown, props = element.props
  const slots: { value?: unknown; deps?: unknown[]; end?: (() => void) | void }[] = []
  let at = 0, tree: unknown, waiting: (() => void)[] = [], gone = false, busy = false, again = false
  const slot = () => slots[at] ? slots[at++]! : (slots.push({}), slots[at++]!)
  const same = (one?: unknown[], two?: unknown[]): boolean => Boolean(one && two && one.length === two.length && one.every((each, index) => Object.is(each, two[index])))
  const effect = (run: () => (() => void) | void, deps?: unknown[]): void => { const mine = slot(); if (!same(deps, mine.deps)) { mine.deps = deps; waiting.push(() => { mine.end?.(); mine.end = run() }) } }
  const kept = (make: () => unknown, deps?: unknown[]): unknown => { const mine = slot(); if (!same(deps, mine.deps)) { mine.deps = deps; mine.value = make() } return mine.value }
  const hooks = {
    useState: (init: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = typeof init === 'function' ? (init as () => unknown)() : init
      return [mine.value, (next: unknown) => { const value = typeof next === 'function' ? (next as (old: unknown) => unknown)(mine.value) : next; if (!Object.is(value, mine.value)) { mine.value = value; render() } }] },
    useRef: (value: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = { current: value }; return mine.value }, useEffect: effect, useLayoutEffect: effect,
    useMemo: (make: () => unknown, deps?: unknown[]) => memo ? kept(make, deps) : make(), useCallback: (call: unknown, deps?: unknown[]) => memo ? kept(() => call, deps) : call, useSyncExternalStore: (subscribe: (changed: () => void) => () => void, get: () => unknown) => { const mine = slot() as { value?: unknown; deps?: unknown[]; end?: (() => void) | void; get?: () => unknown }
      // Drawn again only when what is read of the store is another, as React does.
      mine.get = get; if (!mine.deps) { mine.deps = []; waiting.push(() => { mine.end = subscribe(() => { if (!Object.is(mine.get!(), mine.value)) render() }) }) } return mine.value = get() }, useContext: (context: { _currentValue?: unknown }) => context._currentValue
  }
  const render = (): void => {
    if (gone) return
    if (busy) { again = true; return }
    busy = true
    do {
      again = false; at = 0; const before = internals.H; internals.H = hooks
      try { tree = component(props) } finally { internals.H = before }
      const runs = waiting; waiting = []; for (const run of runs) run()
    } while (again)
    busy = false
  }
  render()
  // By what a button says, or its name where it only shows a picture.
  const find = (words: string): Drawn => { const one = flat(tree).find(each => each.type === 'button' && (each.props['aria-label'] === words || wrote(each).includes(words))); if (!one) throw new Error(`no «${words}»`); return one }
  return { get all() { return flat(tree) }, get text() { return wrote(tree) }, find, press(words) { const one = find(words); if (one.props.disabled) throw new Error(`«${words}» is off`); (one.props.onClick as (event: unknown) => void)({ preventDefault() {}, stopPropagation() {} }) },
    redraw() { render() },
    // One press that sets several things, drawn once after it as React does.
    batch(run) { busy = true; try { run() } finally { busy = false } render() },
    end() { gone = true; for (const each of slots) each.end?.() } }
}
export const settle = async (): Promise<void> => { for (let turn = 0; turn < 3; turn++) { for (let i = 0; i < 40; i++) await Promise.resolve(); await new Promise(resolve => setImmediate(resolve)) } }
