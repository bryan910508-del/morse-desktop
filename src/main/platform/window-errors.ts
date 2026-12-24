import { deviceRefusalFrom } from '../../shared/device-access'
import { OwnWords, ownText } from '../../shared/own-words'
import { fileWords } from './foreign-error'
import { maskReportText } from './problem-report'

// #476: what an error says once it leaves a handler for the window. This app's own words cross, marked as such; a
// device's refusal crosses as its code (shared/device-access.ts). Anyone else's words — fetch's, an abort's, Node's
// with a path in them, our own English for the log — stay here: one line in the log, and the
// window says the caller's words, or why when it is a full disk or a refused file (fileWords).
export function forWindow(channel: string, error: unknown, log: (line: string) => void): Error {
  const words = ownText(error)
  if (words !== null) return new OwnWords(words)
  if (deviceRefusalFrom(error)) return error as Error
  log(`${channel} ${maskedReason(error)}`)
  const file = fileWords(error)
  return file === null ? new Error('unworded') : new OwnWords(file)
}

// A path goes whole (a folder or a file can be named after a person), then an id, then what the problem report masks. A
// parse's words quote what it was reading, so only its name is kept.
export function maskedReason(error: unknown): string {
  if (!(error instanceof Error)) return typeof error
  const code = (error as { code?: unknown }).code, kind = `${error.name}${typeof code === 'string' || typeof code === 'number' ? ` ${code}` : ''}`
  if (error instanceof SyntaxError) return kind
  const words = error.message.replace(/(['"`])(?:file:\/\/|\/|[A-Za-z]:\\|\\\\).*?\1/g, '<path>')
    .replace(/(?:file:\/\/|(?<![\w:/.])\/(?=[^\s/]+\/)|\b[A-Za-z]:\\|\\\\).*/g, '<path>').replace(/[A-Za-z0-9_-]{16,}/g, '*')
  return `${kind} · ${maskReportText(words)}`.replace(/\s+/g, ' ').slice(0, 200)
}
