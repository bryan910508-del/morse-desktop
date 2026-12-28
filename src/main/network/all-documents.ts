import { pageSize, type FirestoreDocument } from './firestore-values'
import type { FirestoreReader } from './firestore-rpc'

// #1179: every document of a list that is shown whole. One question brings back a page (FirestoreReader.query refuses more), so a list asked for without a
// limit could not be read at all once it had 82 rows: the blocked people, the signed-in devices, the folders, a channel's blocked people.
export async function allDocuments(reader: Pick<FirestoreReader, 'query'>, parent: string, collectionId: string, signal: AbortSignal): Promise<FirestoreDocument[]> {
  const found: FirestoreDocument[] = []
  for (let after: string | null = null;;) {
    const rows: FirestoreDocument[] = await reader.query(parent, { from: [{ collectionId }], orderBy: [{ field: { fieldPath: '__name__' }, direction: 'ASCENDING' }],
      limit: { value: pageSize }, ...(after ? { startAt: { before: false, values: [{ referenceValue: after }] } } : {}) }, signal)
    found.push(...rows)
    const last = rows.at(-1)?.name ?? null
    if (rows.length < pageSize || last === after) return found
    after = last
  }
}
