// P2 gaps-11 #11 (tdesktop compose search, history_view_compose_search.cpp:152-168): a search result marks the words found —
// each word of the query, any case — in its text.
export function highlightParts(text: string, query: string): { text: string; match: boolean }[] {
  const words = [...new Set(query.split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length)
  if (!words.length || !text) return text ? [{ text, match: false }] : []
  const pattern = new RegExp(`(${words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'giu')
  const out: { text: string; match: boolean }[] = []
  let at = 0
  for (const found of text.matchAll(pattern)) {
    const start = found.index ?? 0
    if (start > at) out.push({ text: text.slice(at, start), match: false })
    out.push({ text: found[0], match: true })
    at = start + found[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at), match: false })
  return out
}

// #342: what a room's search marks in a bubble it found, by the rule of both phones (MorseRoomSearchMark.range · RoomSearchHighlight.kt): any case, where
// the query starts a word, else where it first is — a room's search finds letters anywhere — on to that word's end, as Telegram's setHighlightedText goes
// (ChatMessageCell.java:12957-13040); one a bubble. Null when the words shown do not have it: a file found by its name, a message shown translated.
const wordBreaks = ' !"#$%&\'()*+,-./:;<=>?@[\\]^_`{|}~\n'
// Letter by letter, so the place stays the text's: a small letter may be longer than its capital.
const small = (text: string): string => Array.from({ length: text.length }, (_, at) => { const lower = text[at]!.toLowerCase(); return lower.length === 1 ? lower : text[at]! }).join('')
export function foundRun(text: string, query: string): { start: number; end: number } | null {
  const body = small(text), wanted = small(query.trim())
  if (!wanted) return null
  let start = body.indexOf(wanted)
  for (let at = start; at >= 0; at = body.indexOf(wanted, at + 1)) if (at === 0 || wordBreaks.includes(body[at - 1]!)) { start = at; break }
  if (start < 0) return null
  let end = start + wanted.length
  while (end < body.length && !wordBreaks.includes(body[end]!)) end++
  return { start, end }
}
