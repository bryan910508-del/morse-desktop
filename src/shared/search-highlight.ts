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
