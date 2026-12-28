// P2 gaps-84 F4: a file name is cut in its middle, as tdesktop (history_view_document.cpp:1057-1063 elisionMiddle) and iOS
// (byTruncatingMiddle) cut it — the extension and the few characters before it stay whole, the rest gives way.
// Whole letters are counted: a Mac writes 정 as three characters, and an emoji may be several. A name with letters that run
// right to left stays in one piece, for the two halves are drawn left to right.
const letters = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const rightToLeft = /[\u0590-\u08FF\u200F\u202A-\u202E\u2066-\u2069\uFB1D-\uFDFF\uFE70-\uFEFC]/
export function fileNameEnds(name: string): [string, string] {
  const line = name.replace(/\s+/g, ' ')
  if (rightToLeft.test(line)) return [line, '']
  const chars = Array.from(letters.segment(line), part => part.segment)
  const dot = chars.lastIndexOf('.')
  const start = dot > 0 && chars.length - dot <= 11 ? Math.max(0, dot - 3) : Math.max(0, chars.length - 4)
  return [chars.slice(0, start).join(''), chars.slice(start).join('')]
}
