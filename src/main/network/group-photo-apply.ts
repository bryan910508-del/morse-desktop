import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import { groupPhotoVersion } from '../../shared/group-photo-upload'
import { groupPhotoUploadURL } from '../storage/group-photo-upload-table'
import { database, documents, documentVersion, timestamp, type FirestoreDocument, type WireObject } from './firestore-values'
import { tr } from '../../shared/i18n'

export class GroupPhotoApplyFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('저장됐는지 확인하지 못했어요. 다시 열어 확인해 주세요.') : tr('저장하지 못했어요. 그사이 바뀌었거나 권한이 없어졌을 수 있어요. 다시 열어 확인해 주세요.')) }
}
interface CommitClient {
  commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
}
export async function applyGroupPhoto(client: CommitClient, auth: Metadata, edit: { id: string; chatId: string; version: string; url: string }, doc: FirestoreDocument, signal: AbortSignal): Promise<void> {
  const request = { ...edit, version: groupPhotoVersion(edit.version), url: groupPhotoUploadURL(edit.url, edit.chatId, edit.id) }, path = `${documents}/chats/${request.chatId}`
  if (signal.aborted || doc.name !== path || !doc.updateTime || documentVersion(doc) !== request.version) throw new GroupPhotoApplyFailure(false)
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: GroupPhotoApplyFailure): void => {
      if (settled) return
      settled = true; signal.removeEventListener('abort', cancel)
      if (error) reject(error); else resolve()
    }
    const cancel = (): void => { call.cancel(); finish(new GroupPhotoApplyFailure(true)) }
    const call = client.commit({ database, writes: [{ update: { name: path, fields: { photoURL: { stringValue: request.url }, cachedPhotoURL: { stringValue: request.url } } },
      updateMask: { fieldPaths: ['photoURL', 'cachedPhotoURL'] }, currentDocument: { updateTime: doc.updateTime } }] }, auth,
    { deadline: new Date(Date.now() + 30000) }, (error, response) => {
      if (error) {
        const definite = [status.ABORTED, status.ALREADY_EXISTS, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT, status.NOT_FOUND, status.PERMISSION_DENIED, status.UNAUTHENTICATED].includes(error.code)
        finish(new GroupPhotoApplyFailure(!definite)); return
      }
      try {
        if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Invalid group photo apply commit')
        timestamp(response.commitTime, ''); finish()
      } catch { finish(new GroupPhotoApplyFailure(true)) }
    })
    signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
  })
}
