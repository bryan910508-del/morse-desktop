import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import { channelTagsEdit, type ChannelTagsEdit } from '../../shared/channel-tags'
import { database, documents, documentVersion, timestamp, type FirestoreDocument, type WireObject } from './firestore-values'
import { tr } from '../../shared/i18n'

export class ChannelTagsWriteFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('저장됐는지 확인하지 못했어요. 다시 열어 확인해 주세요.') : tr('저장하지 못했어요. 그사이 바뀌었거나 권한이 없어졌을 수 있어요. 다시 열어 확인해 주세요.')) }
}
interface CommitClient {
  commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
}
export async function writeChannelTags(client: CommitClient, auth: Metadata, edit: ChannelTagsEdit, doc: FirestoreDocument, signal: AbortSignal): Promise<void> {
  const request = channelTagsEdit(edit), path = `${documents}/channels/${request.channelId}`
  if (signal.aborted || doc.name !== path || !doc.updateTime || documentVersion(doc) !== request.version) throw new ChannelTagsWriteFailure(false)
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: ChannelTagsWriteFailure): void => {
      if (settled) return
      settled = true; signal.removeEventListener('abort', cancel)
      if (error) reject(error); else resolve()
    }
    const cancel = (): void => { call.cancel(); finish(new ChannelTagsWriteFailure(true)) }
    const call = client.commit({ database, writes: [{ update: { name: path, fields: { tags: { arrayValue: { values: request.tags.map(tag => ({ stringValue: tag })) } } } },
      updateMask: { fieldPaths: ['tags'] }, currentDocument: { updateTime: doc.updateTime } }] }, auth,
    { deadline: new Date(Date.now() + 30000) }, (error, response) => {
      if (error) {
        const definite = [status.ABORTED, status.ALREADY_EXISTS, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT, status.NOT_FOUND, status.PERMISSION_DENIED, status.UNAUTHENTICATED].includes(error.code)
        finish(new ChannelTagsWriteFailure(!definite)); return
      }
      try {
        if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Invalid channel tags commit')
        timestamp(response.commitTime, ''); finish()
      } catch { finish(new ChannelTagsWriteFailure(true)) }
    })
    signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
  })
}
