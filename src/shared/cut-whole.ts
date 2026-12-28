// #1096: text that is given a longest length is cut between characters as they are seen. A plain slice counts code units, and an emoji or a flag
// at the cut left half of itself («�») at the end of a notification.
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export function cutWhole(value: string, max: number): string {
  if (value.length <= max) return value
  let end = 0
  for (const each of letters.segment(value)) {
    const next = each.index + each.segment.length
    if (next > max) break
    end = next
  }
  return value.slice(0, end || max) // one letter longer than all there is room for
}
// A name inside a notification's line, before the words: over 40 letters it ends with «…», so that the words are still seen (the review, 12-27: the
// same on the three apps). A name standing alone as the title keeps its 80.
export function nameInLine(name: string): string {
  return name.length <= 40 ? name : `${cutWhole(name, 40).trimEnd()}…`
}
