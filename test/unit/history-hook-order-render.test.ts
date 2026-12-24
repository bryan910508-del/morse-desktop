import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as React from 'react'

// P1 (Phase1 7da350aa, 11-29 00:4x): opening a 1:1 from the list, or a channel's discussion, dropped the window to
// «화면을 불러오지 못했습니다» — TypeError «reading 'length'» at areHookInputsEqual ← useDesktop ← useBlockedUids ←
// HistoryWidget. A render test here, as the unit suite has no DOM: HistoryWidget is called as React would call it, with a
// dispatcher that counts the hooks, once for each room state a window passes through. React needs the same hooks at the
// same places on every render (rules of hooks), so every state must count the same.

// The renderer's modules touch window and document as they load; a stand-in that answers anything lets them load in Node.
const anything: unknown = new Proxy(function () {}, {
  get: (_target, key) => key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : anything,
  apply: () => anything, construct: () => anything as object
})
for (const name of ['window', 'document', 'localStorage', 'sessionStorage', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver', 'getComputedStyle', 'HTMLElement', 'Element', 'Node', 'Image', 'CSS'])
  if (!(name in globalThis)) Object.defineProperty(globalThis, name, { value: anything, configurable: true, writable: true })
const loaded = Promise.all([import('../../src/renderer/src/app/store'), import('../../src/renderer/src/history/history-widget')])

type Hooks = { count: number; canCompose: boolean }
function dispatcher(hooks: Hooks): Record<string, unknown> {
  const counted = <T extends (...args: never[]) => unknown>(f: T): T => ((...args: never[]) => { hooks.count++; return f(...args) }) as T
  const state = (init: unknown): [unknown, () => void] => {
    let value = typeof init === 'function' ? (init as () => unknown)() : init
    // The field's state as main says it: writable or not (OutgoingSnapshot.canCompose).
    if (value && typeof value === 'object' && 'canCompose' in value) value = { ...(value as object), canCompose: hooks.canCompose }
    return [value, () => {}]
  }
  return {
    useState: counted(state), useReducer: counted((_r: unknown, init: unknown, make?: (v: unknown) => unknown) => [make ? make(init) : init, () => {}]),
    useRef: counted((value: unknown) => ({ current: value })), useMemo: counted((make: () => unknown) => make()), useCallback: counted((f: unknown) => f),
    useEffect: counted(() => undefined), useLayoutEffect: counted(() => undefined), useInsertionEffect: counted(() => undefined),
    useImperativeHandle: counted(() => undefined), useDebugValue: counted(() => undefined),
    useContext: counted((context: { _currentValue?: unknown }) => context._currentValue), useSyncExternalStore: counted((_s: unknown, get: () => unknown) => get()),
    useId: counted(() => 'id'), useTransition: counted(() => [false, (f: () => void) => f()]), useDeferredValue: counted((value: unknown) => value),
    useOptimistic: counted((value: unknown) => [value, () => {}]), useActionState: counted((_a: unknown, value: unknown) => [value, () => {}, false]),
    use: counted((value: unknown) => value), useEffectEvent: counted((f: unknown) => f)
  }
}
const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!
async function hooksFor(snapshot: unknown, canCompose: boolean): Promise<number> {
  const [{ desktop }, { HistoryWidget }] = await loaded
  ;(desktop as unknown as { current: unknown }).current = snapshot
  const hooks: Hooks = { count: 0, canCompose }, before = internals.H
  internals.H = dispatcher(hooks)
  try { HistoryWidget({ accountUid: 'me', chatId: 'c1', oneColumn: false, leftmost: false }) } finally { internals.H = before }
  return hooks.count
}
const room = (patch: Record<string, unknown>) => ({ id: 'c1', kind: 'direct', title: '시험', participantUids: ['me', 'peer'], participantNames: {}, readPositions: {}, unreadCount: 0, muted: false, archived: false, pinned: false, ...patch })
const snapshotWith = (dialogs: unknown[], blocked: string[] = []) => ({ revision: 1, activeAccountUid: 'me', dialogs, openDialogs: [], pendingDirects: [], connection: 'ready', accounts: [], preferences: {}, contacts: { blocked } })

test('HistoryWidget calls the same hooks while its room arrives, becomes writable, is a discussion or a blocked person', async () => {
  const counts = {
    none: await hooksFor(snapshotWith([]), false),
    loading: await hooksFor(snapshotWith([room({})]), false),
    direct: await hooksFor(snapshotWith([room({})]), true),
    discussion: await hooksFor(snapshotWith([room({ kind: 'group', participantUids: ['me', 'peer', 'third'], linkedChannelId: 'ch1' })]), true),
    blocked: await hooksFor(snapshotWith([room({})], ['peer']), true)
  }
  assert.ok(counts.direct > 50, JSON.stringify(counts))
  assert.deepEqual(new Set(Object.values(counts)).size, 1, JSON.stringify(counts))
})
