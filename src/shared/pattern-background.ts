// The user's decision 12-06 18:2x and the review's 18:4x (나): the «Morse 패턴» picture left the app (no maker or rights
// record). A background once chosen from it was saved as a copy of the person's own photo, with no mark of where it came
// from, so it is known by what it is: exactly the size the background preparation gives that picture (473 × 1024 — under
// maxBackgroundEdge, so kept as it was) and a 64-bit difference hash within 8 bits of the picture's. Measured 12-06 18:5x on
// chat_bg_9.jpg (af21f07c): re-encoded at JPEG 85 · 60 · 40 the hash moves 0 · 1 · 0 bits. A photo of the person's own would
// have to be that exact size and look alike cell by cell.
export const patternPicture = { width: 473, height: 1024, hash: 0x3572ac5e6d6a6a35n, distance: 8 } as const

export function patternSize(width: number, height: number): boolean {
  return width === patternPicture.width && height === patternPicture.height
}

export function patternCopy(width: number, height: number, hash: bigint): boolean {
  return patternSize(width, height) && hammingDistance(hash, patternPicture.hash) <= patternPicture.distance
}

export function hammingDistance(a: bigint, b: bigint): number {
  let rest = (a ^ b) & 0xffffffffffffffffn, count = 0
  while (rest) { rest &= rest - 1n; count++ }
  return count
}

// The mean brightness ((R+G+B)/3 — the same whichever order the channels come in) of 9 × 8 cells, each pixel shared between
// the cells it overlaps by the part it covers. pixels: four bytes a pixel, the fourth unused.
export function luminanceGrid(pixels: Uint8Array, width: number, height: number): number[] {
  const columns = 9, rows = 8
  if (width < 1 || height < 1 || pixels.length < width * height * 4) throw new Error('pixels')
  const spans = (size: number, cells: number): Array<Array<[number, number]>> => Array.from({ length: size }, (_, at) => {
    const from = at * cells / size, to = (at + 1) * cells / size, parts: Array<[number, number]> = []
    for (let cell = Math.floor(from); cell < Math.min(cells, Math.ceil(to)); cell++) {
      const part = Math.min(to, cell + 1) - Math.max(from, cell)
      if (part > 0) parts.push([cell, part])
    }
    return parts
  })
  const across = spans(width, columns), down = spans(height, rows)
  const sums = new Float64Array(columns * rows), weights = new Float64Array(columns * rows)
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const at = (y * width + x) * 4, value = (pixels[at]! + pixels[at + 1]! + pixels[at + 2]!) / 3
    for (const [row, rowPart] of down[y]!) for (const [column, columnPart] of across[x]!) {
      const cell = row * columns + column, part = rowPart * columnPart
      sums[cell]! += value * part; weights[cell]! += part
    }
  }
  return Array.from(sums, (sum, cell) => sum / weights[cell]!)
}

// A bit, row by row, where a cell is brighter than the one to its right (8 × 8 = 64).
export function differenceHash(grid: readonly number[]): bigint {
  if (grid.length !== 72) throw new Error('grid')
  let hash = 0n
  for (let row = 0; row < 8; row++) for (let column = 0; column < 8; column++) {
    hash = (hash << 1n) | (grid[row * 9 + column]! > grid[row * 9 + column + 1]! ? 1n : 0n)
  }
  return hash
}
