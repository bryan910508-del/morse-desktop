// A Firestore time in milliseconds, or null. The apps' own reads (gRPC) give {seconds, nanos}, the seconds as letters; a function's
// answer gives it as letters whole (RFC 3339). One that expects only the second never sees a time in a document.
export function wireTimeMs(raw: unknown): number | null {
  if (typeof raw === 'string') { const at = Date.parse(raw); return Number.isFinite(at) ? at : null }
  if (!raw || typeof raw !== 'object') return null
  const { seconds, nanos } = raw as { seconds?: unknown; nanos?: unknown }, whole = Number(seconds ?? 0), part = Number(nanos ?? 0)
  return Number.isSafeInteger(whole) && whole >= 0 && whole <= 253402300799 && Number.isSafeInteger(part) && part >= 0 && part < 1e9 ? whole * 1000 + Math.floor(part / 1e6) : null
}
