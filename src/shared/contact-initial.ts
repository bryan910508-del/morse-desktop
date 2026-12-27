// P2 gaps-10 #6 (review 12-05 19:1x): the contacts list by name in sections, as tdesktop's ContactsBoxController
// (peer_list_controllers.cpp:766-771 · :781-792 @42f8a36d4) — but by the Korean initial consonant, better than tdesktop's
// first letter, which for Korean gives a section per syllable («김 · 이 · 박 …»). Double consonants go to their base,
// Latin letters to A–Z upper, anything else to «#»; the sections keep the list's own order.
const choseong = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
const base: Record<string, string> = { 'ㄲ': 'ㄱ', 'ㄸ': 'ㄷ', 'ㅃ': 'ㅂ', 'ㅆ': 'ㅅ', 'ㅉ': 'ㅈ' }
const consonants = new Set(choseong)
export function contactInitial(name: string): string {
  const first = [...name.trim()][0]
  if (!first) return '#'
  const code = first.codePointAt(0)!
  if (code >= 0xac00 && code <= 0xd7a3) { const lead = choseong[Math.floor((code - 0xac00) / 588)]!; return base[lead] ?? lead }
  if (consonants.has(first)) return base[first] ?? first
  const latin = first.normalize('NFKD')[0]!
  return /^[A-Za-z]$/.test(latin) ? latin.toUpperCase() : '#'
}
export function initialSections<T>(items: readonly T[], nameOf: (item: T) => string): { initial: string; items: T[] }[] {
  const out: { initial: string; items: T[] }[] = []
  for (const item of items) {
    const initial = contactInitial(nameOf(item)), last = out.at(-1)
    if (last && last.initial === initial) last.items.push(item)
    else out.push({ initial, items: [item] })
  }
  return out
}
