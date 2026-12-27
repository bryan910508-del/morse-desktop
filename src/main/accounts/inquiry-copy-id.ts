import { createHash } from 'node:crypto'

// #837: the id a forwarded message has in an inquiry room, made from the press it comes from: pressed again — the box said that not every room was
// reached, or its answer never came — the copy that is in a room, or waits to go there, stays one (inquiry-send-table.ts; the server keeps one message per
// id). In the form of the room's other ids, a version 4 UUID in capitals.
export function inquiryCopyId(operationId: string, inquiryId: string, part: number): string {
  const hash = createHash('sha256').update(JSON.stringify([operationId, inquiryId, part])).digest('hex').toUpperCase()
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-${'89AB'[Number.parseInt(hash[16]!, 16) % 4]}${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}
