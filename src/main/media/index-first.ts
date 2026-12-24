// #628: a phone writes an MP4 with its index (moov) after the pictures, so a player reads the end of the file before it can show
// anything. A post's video that goes as it was picked (#612) is given the index first — what every encoder's «fast start» does —
// with nothing else changed: the same boxes, the index's own places in the file (stco · co64) moved by what now lies before them.
// The file comes back as it was when it needs nothing (the index is first, or it is written in fragments), and when anything in it
// is not understood.
interface Box { type: string; at: number; start: number; end: number }
const holders = new Set(['trak', 'mdia', 'minf', 'stbl'])
export function indexFirst(file: Buffer): Buffer {
  const boxes = (start: number, end: number): Box[] => {
    const found: Box[] = []
    while (start < end) {
      if (start + 8 > end || found.length > 100_000) throw new Error('Unreadable MP4')
      let length = file.readUInt32BE(start), header = 8
      if (length === 1) { if (start + 16 > end) throw new Error('Unreadable MP4'); length = Number(file.readBigUInt64BE(start + 8)); header = 16 } else if (length === 0) length = end - start
      if (length < header || start + length > end) throw new Error('Unreadable MP4')
      found.push({ type: file.toString('latin1', start + 4, start + 8), at: start, start: start + header, end: start + length }); start += length
    }
    return found
  }
  try {
    const top = boxes(0, file.length), data = top.find(box => box.type === 'mdat'), index = top.filter(box => box.type === 'moov')
    // A last box whose length is «to the end of the file» would take in what is put after it.
    if (!data || index.length !== 1 || index[0]!.at < data.at || top.some(box => box.type === 'moof') || file.readUInt32BE(top.at(-1)!.at) === 0) return file
    const moov = index[0]!, size = moov.end - moov.at, moved = Buffer.from(file.subarray(moov.at, moov.end)); let places = 0
    // What lay between the pictures' start and the index goes back by the index's own size; the rest stays where it is.
    const place = (at: number): number => { if (at < data.at || at >= file.length) throw new Error('Outside the pictures'); return at < moov.at ? at + size : at }
    const walk = (start: number, end: number): void => {
      for (const box of boxes(start, end)) {
        if (holders.has(box.type)) { walk(box.start, box.end); continue }
        // Places of another kind (protected samples), or an index packed away: not understood.
        if (box.type === 'saio' || box.type === 'cmov') throw new Error('Other places')
        if (box.type !== 'stco' && box.type !== 'co64') continue
        const count = file.readUInt32BE(box.start + 4), width = box.type === 'stco' ? 4 : 8, first = box.start + 8 - moov.at
        if (box.start + 8 + count * width > box.end) throw new Error('Unreadable MP4')
        for (let each = 0; each < count; each++) {
          const at = first + each * width
          if (width === 4) moved.writeUInt32BE(place(moved.readUInt32BE(at)), at); else moved.writeBigUInt64BE(BigInt(place(Number(moved.readBigUInt64BE(at)))), at)
        }
        places += count
      }
    }
    walk(moov.start, moov.end)
    if (!places) return file
    return Buffer.concat([file.subarray(0, data.at), moved, file.subarray(data.at, moov.at), file.subarray(moov.end)], file.length)
  } catch { return file }
}
