// The boxes an MP4, a MOV, an M4A or a HEIC is made of, and how one is emptied where it stands: every box keeps its size, so nothing that points into the
// file moves.
export interface Box { type: string; start: number; body: number; end: number }
export function boxes(bytes: Buffer, from: number, to: number): Box[] {
  const list: Box[] = []
  for (let start = from; start + 8 <= to;) {
    let size = bytes.readUInt32BE(start), body = start + 8
    if (size === 1) {
      if (start + 16 > to) break
      size = bytes.readUInt32BE(start + 8) * 0x100000000 + bytes.readUInt32BE(start + 12); body = start + 16
    } else if (size === 0) size = to - start
    if (size < body - start || start + size > to) break
    list.push({ type: bytes.toString('latin1', start + 4, start + 8), start, body, end: start + size })
    start += size
  }
  return list
}
export const within = (bytes: Buffer, box: Box | undefined, type: string): Box | undefined => box && boxes(bytes, box.body, box.end).find(each => each.type === type)
export function blank(bytes: Buffer, box: Box): void { bytes.write('free', box.start + 4, 'latin1'); bytes.fill(0, box.body, box.end) }
// mvhd · tkhd · mdhd begin alike: a version, three flag bytes, then when it was made and changed (32 bits each, 64 in version 1).
export function noTimes(bytes: Buffer, box: Box | undefined): void {
  if (!box) return
  const length = bytes[box.body] === 1 ? 16 : 8
  if (box.body + 4 + length <= box.end) bytes.fill(0, box.body + 4, box.body + 4 + length)
}
// What a «meta» holds. It begins with four more bytes in an MP4, not in a MOV; QuickTime's «keys» name what its «ilst» says, by number.
export interface Notes { inside: Box[]; keys: Box[] | null; items: Box[] | null }
export function notesOf(bytes: Buffer, meta: Box): Notes {
  const inside = boxes(bytes, /^(?:hdlr|mhdr|keys|ilst|free)$/.test(bytes.toString('latin1', meta.body + 4, meta.body + 8)) ? meta.body : meta.body + 4, meta.end)
  const keys = inside.find(box => box.type === 'keys'), list = inside.find(box => box.type === 'ilst')
  return { inside, keys: keys ? boxes(bytes, keys.body + 8, keys.end) : null, items: list ? boxes(bytes, list.body, list.end) : null }
}
// One of those notes says nothing any more. One called by its number stays, its name and its words written over: a player may give up the whole film over
// a number it finds no name for (Android's own, by that app's code; not measured here). Any other is a box like the rest.
export function unsay(bytes: Buffer, notes: Notes, item: Box): void {
  const key = notes.keys?.[bytes.readUInt32BE(item.start + 4) - 1]
  if (!key) return blank(bytes, item)
  bytes.fill('-', key.body, key.end, 'latin1')
  for (const value of boxes(bytes, item.body, item.end)) if (value.type === 'data' && value.body + 8 <= value.end) bytes.fill(0x20, value.body + 8, value.end); else blank(bytes, value)
}
