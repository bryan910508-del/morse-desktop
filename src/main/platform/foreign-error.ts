// Review 11-21 21:4x (B), reports/desktop/2026-11-21-server-english-sweep.md: an error made outside this app's own words —
// fetch's TypeError, an abort or a timeout (DOMException), a parse or a range error, a Node system error (EACCES …) —
// carries English that must not reach the screen; the work that met it says its own words instead.
export function foreignError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (error instanceof TypeError || error instanceof SyntaxError || error instanceof RangeError) return true
  if (error.name === 'AbortError' || error.name === 'TimeoutError') return true
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' && /^E[A-Z0-9_]{2,}$/.test(code)
}
