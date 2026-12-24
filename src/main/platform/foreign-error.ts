import { tr } from '../../shared/i18n'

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

// #476 (review 12-21 04:1x): the two a person can put right themselves — a full disk, and a file this app may not open or
// save — by the system's code, never by its words (they hold a path). A line or a program the system refused is neither.
export function fileWords(error: unknown): string | null {
  const { code, syscall } = (error instanceof Error ? error : {}) as { code?: unknown; syscall?: unknown }
  if (typeof syscall !== 'string' || /^(?:connect|bind|listen|accept|send|recv|getaddrinfo|spawn|kill)/.test(syscall)) return null
  return code === 'ENOSPC' || code === 'EDQUOT' ? tr('컴퓨터 저장 공간이 부족합니다. 공간을 비운 뒤 다시 시도해 주세요.')
    : code === 'EACCES' || code === 'EPERM' ? tr('이 파일을 열거나 저장할 권한이 없습니다.') : null
}
