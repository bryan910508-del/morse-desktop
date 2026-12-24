// The window moved to a screen of another scale (a 1x monitor, the Mac's own 2x one), or its zoom changed.
export function onScaleChange(changed: () => void): () => void {
  let query: MediaQueryList
  const watch = (): void => { query = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`); query.addEventListener('change', moved) }
  const moved = (): void => { query.removeEventListener('change', moved); watch(); changed() }
  watch()
  return () => query.removeEventListener('change', moved)
}
