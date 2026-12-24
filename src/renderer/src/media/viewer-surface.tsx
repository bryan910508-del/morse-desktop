import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { listenShortcuts } from '../app/shortcuts'
import { desktop } from '../app/store'
import { viewerWindowOf, setViewerWindow, onViewerWindow } from './viewer-place'

// #516: the three viewers (a chat's, a channel post's, a profile's) are drawn into a window of their own (main
// platform/viewer-surface.ts). The code runs here, in the chat window's page, so what a viewer asks, hears and holds is as before;
// only where it is drawn is another document. A viewer that cannot have its window is drawn over the chat window, as it was.
const storageKey = 'morse.viewerFullScreen'
// tdesktop keeps the choice (mediaViewPosition, media_view_overlay_widget.cpp:1153-1186) and begins with the full screen.
export function rememberedFullScreen(): boolean {
  try { return localStorage.getItem(storageKey) !== '0' } catch { return true }
}
function remember(on: boolean): void {
  try { localStorage.setItem(storageKey, on ? '1' : '0') } catch { /* per-viewer convenience only */ }
}
interface ViewerWindowState { fullScreen: boolean; toggleFullScreen: (() => void) | null }
const ViewerWindow = createContext<ViewerWindowState>({ fullScreen: false, toggleFullScreen: null })
export function useViewerWindow(): ViewerWindowState { return useContext(ViewerWindow) }
// Where a menu or a toast is drawn: over the viewer while there is one.
export function useSurface(): HTMLElement {
  return useSyncExternalStore(onViewerWindow, () => viewerWindowOf()?.document.body ?? document.body)
}

// The page's own rules, theme and language, in one step before anything is drawn (a <link> would come a moment later).
function dress(target: Window): () => void {
  const sheet = new (target as Window & typeof globalThis).CSSStyleSheet()
  sheet.replaceSync([...document.styleSheets].map(from => { try { return [...from.cssRules].map(rule => rule.cssText).join('\n') } catch { return '' } }).join('\n'))
  target.document.adoptedStyleSheets = [sheet]
  const from = document.documentElement, to = target.document.documentElement
  const copy = (): void => {
    for (const { name, value } of [...from.attributes]) to.setAttribute(name, value)
    for (const { name } of [...to.attributes]) if (!from.hasAttribute(name)) to.removeAttribute(name)
  }
  copy()
  const watch = new MutationObserver(copy)
  watch.observe(from, { attributes: true })
  return () => watch.disconnect()
}

export function InViewerWindow({ close, children }: { close(): void; children: ReactNode }) {
  const [place, setPlace] = useState<HTMLElement | 'here' | null>(null)
  const [fullScreen, setFullScreen] = useState(rememberedFullScreen)
  const latest = useRef({ close, fullScreen }); latest.current = { close, fullScreen }
  useEffect(() => {
    let alive = true, target: Window | null = null
    const undo: (() => void)[] = []
    void window.morse.viewerWindow(latest.current.fullScreen ? 'open-full' : 'open-small').then(() => {
      if (!alive) return
      target = window.open('about:blank', 'morse-viewer')
      if (!target) { setPlace('here'); return }
      undo.push(dress(target), listenShortcuts(target, desktop.value?.platform ?? 'unsupported'))
      // Closed from outside (a lock, ⌘W, the chat window hidden): the layer goes with it.
      target.addEventListener('pagehide', () => { if (alive) latest.current.close() })
      setViewerWindow(target); setPlace(target.document.body)
    }).catch(() => { if (alive) latest.current.close() })
    return () => {
      alive = false
      for (const step of undo) step()
      if (target) setViewerWindow(null)
      void window.morse.viewerWindow('close').catch(() => {})
    }
  }, [])
  useEffect(() => {
    if (!place || place === 'here') return
    place.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true })
    void window.morse.viewerWindow('show').catch(() => {})
  }, [place])
  const toggleFullScreen = (): void => {
    const next = !latest.current.fullScreen
    remember(next); setFullScreen(next)
    void window.morse.viewerWindow(next ? 'full' : 'small').catch(() => {})
  }
  if (!place) return null
  if (place === 'here') return <>{children}</>
  return createPortal(<ViewerWindow.Provider value={{ fullScreen, toggleFullScreen }}>{children}</ViewerWindow.Provider>, place)
}
