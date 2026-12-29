import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import { noteCreationRequest, type NoteCreationRequest } from '../../shared/space-note-creation'
import { database, documents, timestamp, type WireObject } from './firestore-values'
import { object } from '../../shared/validation'
import { grpcDelivery, serverAnswered, type WriteDelivery } from './grpc-delivery'
export class NoteCreationFailure extends Error {
  // answered: the server spoke, so what became of the note can be looked at now.
  constructor(readonly delivery: WriteDelivery, readonly answered = false) { super(delivery === 'refused' ? 'Note creation refused' : 'Note creation unanswered') }
}
// #742: one that is there already, or lost a race, is looked for and not taken as refused: an earlier attempt may have made it.
const refusals = [status.INVALID_ARGUMENT, status.NOT_FOUND, status.PERMISSION_DENIED, status.UNAUTHENTICATED]
interface CommitClient { commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall }
export async function writeNoteCreation(client: CommitClient, auth: Metadata, uid: string, input: NoteCreationRequest, signal: AbortSignal): Promise<void> {
  const request = noteCreationRequest(input)
  if (request.ownerId !== uid) throw new NoteCreationFailure('refused')
  if (signal.aborted) throw new NoteCreationFailure('not-sent')
  // Keep the existing own spaceNotes fields; local request/draft metadata never goes on wire.
  const fields: WireObject = { title: { stringValue: request.title }, body: { stringValue: request.body }, isPinned: { booleanValue: request.pinned }, ...(request.folderId ? { folderId: { stringValue: request.folderId } } : {}) }
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: NoteCreationFailure): void => { if (settled) return; settled = true; signal.removeEventListener('abort', cancel); if (error) reject(error); else resolve() }
    const cancel = (): void => { call.cancel(); finish(new NoteCreationFailure('unknown')) }
    const call = client.commit({ database, writes: [
      { update: { name: `${documents}/users/${uid}/spaceNotes/${request.id}`, fields }, currentDocument: { exists: false }, updateTransforms: ['createdAt', 'updatedAt'].map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) }
    ] }, auth, { deadline: new Date(Date.now() + 30000) }, (error, response) => {
      if (error) { finish(new NoteCreationFailure(grpcDelivery(error, refusals), serverAnswered(error.code))); return }
      try {
        if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Incomplete note creation commit')
        timestamp(response.commitTime, ''); const result = object(response.writeResults[0]); timestamp(object(result.updateTime), '')
        if (!Array.isArray(result.transformResults) || result.transformResults.length !== 2) throw new Error('Missing note timestamps')
        for (const transform of result.transformResults) timestamp(object(object(transform).timestampValue), '')
        finish()
      } catch { finish(new NoteCreationFailure('unknown')) }
    })
    signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
  })
}
