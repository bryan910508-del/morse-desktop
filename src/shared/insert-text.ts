// Backlog #81 ⓔ: a piece (an emoji) written at the caret, over a selection, as iOS MorseEntityKeyboard insertEmoji and the
// chat's field do (history/compose.tsx insertEmoji); nothing when it would pass the field's limit. A caret past the end — a
// field not drawn yet — lands at the end.
export function insertAtCaret(text: string, start: number, end: number, piece: string, max: number): { text: string; caret: number } | null {
  const from = Math.max(0, Math.min(start, text.length)), to = Math.max(from, Math.min(end, text.length))
  const next = text.slice(0, from) + piece + text.slice(to)
  if (next.length > max) return null
  return { text: next, caret: from + piece.length }
}

// #1148: words put into a field from elsewhere go after what is written there, on a line of their own.
export const wordsAfter = (written: string, words: string): string => written.trim() ? `${written.replace(/\s+$/, '')}\n${words}` : words

// #660: the words on the clipboard beside pasted pictures, for the caption. Files copied in Finder come with their names as those words: not
// something the person wrote (tdesktop takes no text when the clipboard holds files, and does beside a bare image, history_widget.cpp:645-648).
export function textBesideFiles(text: string, names: readonly string[]): string {
  const known = new Set(names.flatMap(name => { const whole = name.normalize('NFC'); return [whole, whole.replace(/\.[^.]+$/, '')] }))
  const lines = text.normalize('NFC').split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean)
  return lines.every(line => known.has(line) || known.has(line.replace(/^.*\//, ''))) ? '' : text
}
