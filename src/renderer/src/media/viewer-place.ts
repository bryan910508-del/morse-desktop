// #516: the viewer's own window while there is one (viewer-surface.tsx), for what must know of it without drawing it: the keys
// (app/shortcuts.ts), a menu and a toast.
let current: Window | null = null
const listeners = new Set<() => void>()
export function viewerWindowOf(): Window | null { return current && !current.closed ? current : null }
export function setViewerWindow(next: Window | null): void { current = next; for (const listener of [...listeners]) listener() }
export function onViewerWindow(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }
