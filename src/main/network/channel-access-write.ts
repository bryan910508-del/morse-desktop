import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import { channelAccessRequest, type ChannelAccessRequest } from '../../shared/channel-access-edit'
import { database, documents, documentVersion, stringField, timestamp, type FirestoreDocument, type WireObject } from './firestore-values'
import { object } from '../../shared/validation'
// discussionFull: B581 §3 ③ — joinChannelDiscussion refused with failed-precondition, details.reason 'discussion-full'.
export class ChannelAccessFailure extends Error {
  constructor(readonly uncertain: boolean, readonly discussionFull = false) { super(uncertain ? 'Channel access change unanswered' : 'Channel access change refused') }
}
interface CommitClient {
  commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
}
export async function writeChannelAccess(client: CommitClient, auth: Metadata, uid: string, edit: ChannelAccessRequest, doc: FirestoreDocument, signal: AbortSignal): Promise<void> {
  const request = channelAccessRequest(edit), path = `${documents}/channels/${request.channelId}`, next = request.next
  if (request.mode !== 'edit' || signal.aborted || doc.name !== path || !doc.updateTime || documentVersion(doc) !== request.version || stringField(doc.fields, 'ownerId', 160) !== uid) throw new ChannelAccessFailure(false)
  const fields: Record<string, WireObject> = { type: { stringValue: next.type }, isPublic: { booleanValue: next.type === 'public' }, joinPolicy: { stringValue: next.joinPolicy }, chatMode: { stringValue: next.chatMode }, discussionHistoryVisible: { booleanValue: next.historyVisible } }
  if (next.category) fields.category = { stringValue: next.category }
  // #1173: written only when it changed (a server before the fifth pair knows no such field), and taken away for the app's own most.
  const sized = next.discussionSize !== request.settings.discussionSize
  if (sized && next.discussionSize !== undefined) fields.discussionMembersMax = { integerValue: String(next.discussionSize) }
  // #1215 §2: when the way people join changed, so that the links sent before follow it; written only then.
  const joining = next.joinPolicy !== request.settings.joinPolicy ? { updateTransforms: [{ fieldPath: 'joinPolicyAt', setToServerValue: 'REQUEST_TIME' }] } : {}
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: ChannelAccessFailure): void => {
      if (settled) return
      settled = true; signal.removeEventListener('abort', cancel)
      if (error) reject(error); else resolve()
    }
    const cancel = (): void => { call.cancel(); finish(new ChannelAccessFailure(true)) }
    const call = client.commit({ database, writes: [{ update: { name: path, fields }, updateMask: { fieldPaths: ['type', 'isPublic', 'joinPolicy', 'chatMode', 'discussionHistoryVisible', 'category', ...(sized ? ['discussionMembersMax'] : [])] }, ...joining, currentDocument: { updateTime: doc.updateTime } }] }, auth,
      { deadline: new Date(Date.now() + 30000) }, (error, response) => {
        if (error) { finish(new ChannelAccessFailure(![status.ABORTED, status.ALREADY_EXISTS, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT, status.NOT_FOUND, status.PERMISSION_DENIED, status.UNAUTHENTICATED].includes(error.code))); return }
        try {
          if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Incomplete settings commit')
          timestamp(response.commitTime, ''); timestamp(object(object(response.writeResults[0]).updateTime), ''); finish()
        } catch { finish(new ChannelAccessFailure(true)) }
      })
    signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
  })
}
