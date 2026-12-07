import { findTextLinks, linkTarget } from '../../../shared/text-links'

// B588 (contracts/B588-note-links.md, review 17:3x): a note's links are found by the same finder as message bubbles
// (findTextLinks), every one of them rather than a first one, web addresses only — mail addresses and phone numbers
// stay text on every app — and none inside code: a ``` block (to its closing fence, or the end when it has none) or
// `inline code`. Only drawing changes; the note's text is the same character for character.
export interface NotePart { text: string; link?: string }

export function noteCodeRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const fence of text.matchAll(/```[\s\S]*?(?:```|$)/g)) ranges.push([fence.index, fence.index + fence[0].length])
  const inFence = (at: number): boolean => ranges.some(([start, end]) => at >= start && at < end)
  for (const code of text.matchAll(/`[^`\n]+`/g)) if (!inFence(code.index)) ranges.push([code.index, code.index + code[0].length])
  return ranges
}

export function noteParts(text: string): NotePart[] {
  const code = noteCodeRanges(text)
  const links = findTextLinks(text).filter(link => link.kind === 'url' && !code.some(([start, end]) => link.start < end && link.end > start))
  const parts: NotePart[] = []
  let at = 0
  for (const link of links) {
    if (link.start > at) parts.push({ text: text.slice(at, link.start) })
    parts.push({ text: link.text, link: linkTarget(link) })
    at = link.end
  }
  if (at < text.length) parts.push({ text: text.slice(at) })
  return parts
}
