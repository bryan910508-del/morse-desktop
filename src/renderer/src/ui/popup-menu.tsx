import { createPortal } from 'react-dom'
import { useSurface } from '../media/viewer-surface'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { useShortcut } from '../app/shortcuts'

// value: what the item is set to now, at its end.
export interface MenuAction { label: string; value?: string; icon?: ReactNode; danger?: boolean; disabled?: boolean; onSelect(): void }
export type MenuEntry = MenuAction | 'separator' | null | false | undefined
interface MenuRequest { id: number; x: number; y: number; entries: MenuEntry[]; header?: ReactNode; button?: boolean; onClose?(): void }

let current: MenuRequest | null = null, sequence = 0
// gaps-3 #10: where the last menu opened, so a choice of it can open its own choices there (a submenu's place).
let lastPoint: { x: number; y: number } | null = null
const listeners = new Set<() => void>()
function change(next: MenuRequest | null): void {
  const previous = current
  current = next
  for (const listener of [...listeners]) listener()
  if (previous && previous !== next) previous.onClose?.()
}
const subscribe = (listener: () => void): (() => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }

// Ui::PopupMenu: a single in-window menu. Opening another replaces it.
export const popupMenu = {
  // button: under a button at the end of a row — the point is the menu's right edge, and the keyboard goes into the menu and back to the button.
  open(point: { x: number; y: number }, entries: MenuEntry[], options: { header?: ReactNode; button?: boolean; onClose?(): void } = {}): void {
    if (!entries.some(entry => entry && entry !== 'separator')) return
    lastPoint = point
    change({ id: ++sequence, x: point.x, y: point.y, entries, ...options })
  },
  // The next choices of a menu's item, where that menu was (its item closed it first).
  openAgain(entries: MenuEntry[]): void { if (lastPoint) popupMenu.open(lastPoint, entries) },
  close(): void { if (current) change(null) },
  // The open menu gives way to a larger choice in its place — tdesktop's reactions selector grows over its menu
  // (Selector::expand, history_view_reactions_selector.cpp:1014-1070). The same menu: nothing is closed.
  expand(header: ReactNode): void {
    if (!current) return
    current = { ...current, id: ++sequence, entries: [], header }
    for (const listener of [...listeners]) listener()
  },
  // The open menu's items as they are now, while what they are about is still being read. The same menu too.
  renew(entries: MenuEntry[]): void {
    if (!current) return
    current = { ...current, id: ++sequence, entries }
    for (const listener of [...listeners]) listener()
  },
  get isOpen(): boolean { return current !== null }
}

export function pointFor(event: { clientX: number; clientY: number } | null, element?: Element | null): { x: number; y: number } {
  if (event && (event.clientX || event.clientY)) return { x: event.clientX, y: event.clientY }
  const bounds = element?.getBoundingClientRect()
  return bounds ? { x: bounds.left + Math.min(18, bounds.width / 2), y: bounds.bottom } : { x: window.innerWidth / 2, y: window.innerHeight / 2 }
}

export function usePopupMenuOpen(): boolean { return useSyncExternalStore(subscribe, () => current !== null) }

export function MenuHost() {
  const request = useSyncExternalStore(subscribe, () => current)
  const element = useRef<HTMLDivElement>(null)
  // #516: over the viewer when it is there, in its own window; the names below are that window's.
  const surface = useSurface(), document = surface.ownerDocument, window = document.defaultView ?? globalThis.window
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null), keyboard = useRef<HTMLElement | null>(null)
  useShortcut(200, command => {
    if (!current) return false
    if (command === 'back') popupMenu.close()
    return true
  })
  useLayoutEffect(() => {
    setPosition(null)
    if (!request || !element.current) return
    const { width, height } = element.current.getBoundingClientRect()
    const left = Math.max(8, Math.min(request.button ? request.x - width : request.x, window.innerWidth - width - 8))
    const top = request.y + height + 8 > window.innerHeight ? Math.max(8, request.y - height) : request.y
    setPosition({ left, top })
  }, [request])
  useEffect(() => {
    if (!request) return
    // Where the keyboard was before any of this menu's choices took it.
    const previous = keyboard.current ??= document.activeElement as HTMLElement | null
    if (!element.current?.contains(document.activeElement)) element.current?.focus({ preventScroll: true })
    const outside = (event: MouseEvent): void => { if (!element.current?.contains(event.target as Node)) popupMenu.close() }
    const dismiss = (): void => popupMenu.close()
    window.addEventListener('mousedown', outside, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('mousedown', outside, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
      if (current) return
      keyboard.current = null
      if (previous?.isConnected) previous.focus?.({ preventScroll: true })
    }
  }, [request])
  // The menu takes the keyboard once it is in its place: hidden while measured, it could not (the effect above runs before that).
  useLayoutEffect(() => { if (position && request?.button && !element.current?.contains(document.activeElement)) element.current?.focus({ preventScroll: true }) }, [position])
  if (!request) return null
  const entries = request.entries.filter((entry): entry is MenuAction | 'separator' => Boolean(entry))
  const move = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) || !element.current) return
    event.preventDefault()
    const items = [...element.current.querySelectorAll<HTMLButtonElement>('button[role=menuitem]:not(:disabled)')]
    if (!items.length) return
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : event.key === 'ArrowDown' ? (index + 1) % items.length : (index <= 0 ? items.length - 1 : index - 1)
    items[next]!.focus()
  }
  return createPortal(<div ref={element} className="popup-menu" role="menu" tabIndex={-1} onKeyDown={move} onContextMenu={event => event.preventDefault()}
    // Measured from the window's left edge: measured where it was asked for, one near the right edge was squeezed, and then grew past its place.
    style={position ? { left: position.left, top: position.top } : { left: 0, top: request.y, visibility: 'hidden' }}>
    {request.header && <div className="popup-menu-header">{request.header}</div>}
    {entries.map((entry, index) => entry === 'separator' ? <hr key={`separator-${index}`} /> :
      <button key={`${entry.label}-${index}`} type="button" role="menuitem" className={entry.danger ? 'danger' : undefined} disabled={entry.disabled}
        onClick={() => { popupMenu.close(); entry.onSelect() }}>{entry.icon}<span>{entry.label}</span>{entry.value && <small>{entry.value}</small>}</button>)}
  </div>, surface)
}
