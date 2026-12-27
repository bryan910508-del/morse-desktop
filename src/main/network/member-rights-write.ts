import type { ClientUnaryCall, Metadata, ServiceError } from '@grpc/grpc-js'
import { status } from '@grpc/grpc-js'
import { memberRightsEdit, type MemberRightsEdit } from '../../shared/group-member-rights'
import { database, documents, documentVersion, timestamp, type FirestoreDocument, type WireObject } from './firestore-values'
import { tr } from '../../shared/i18n'

// #100 ③: the creator's one write of chats/{c}.memberRights (mask memberRights only, both keys, the room as last read) —
// the server's rule takes nothing else in the same write (contracts/group-permissions.md §3).
export class MemberRightsWriteFailure extends Error {
  constructor(readonly uncertain: boolean) { super(uncertain ? tr('멤버 권한 저장 결과를 확인하지 못했습니다. 다시 저장하지 않고 현재 그룹 정보를 확인해 주세요.') : tr('그룹 정보가 변경되었거나 저장 권한을 확인하지 못했습니다. 최신 정보에서 다시 편집해 주세요.')) }
}
interface CommitClient {
  commit(request: WireObject, metadata: Metadata, options: { deadline: Date }, callback: (error: ServiceError | null, response: WireObject) => void): ClientUnaryCall
}
export function memberRightsWrite(edit: MemberRightsEdit, doc: FirestoreDocument): WireObject {
  const request = memberRightsEdit(edit), path = `${documents}/chats/${request.chatId}`
  return { update: { name: path, fields: { memberRights: { mapValue: { fields: { pinMessages: { booleanValue: request.pinMessages }, changeInfo: { booleanValue: request.changeInfo } } } } } },
    updateMask: { fieldPaths: ['memberRights'] }, currentDocument: { updateTime: doc.updateTime } }
}
export async function writeMemberRights(client: CommitClient, auth: Metadata, edit: MemberRightsEdit, doc: FirestoreDocument, signal: AbortSignal): Promise<void> {
  const request = memberRightsEdit(edit), path = `${documents}/chats/${request.chatId}`
  if (signal.aborted || doc.name !== path || !doc.updateTime || documentVersion(doc) !== request.version) throw new MemberRightsWriteFailure(false)
  await new Promise<void>((resolve, reject) => {
    let settled = false
    const finish = (error?: MemberRightsWriteFailure): void => {
      if (settled) return
      settled = true; signal.removeEventListener('abort', cancel)
      if (error) reject(error); else resolve()
    }
    const cancel = (): void => { call.cancel(); finish(new MemberRightsWriteFailure(true)) }
    const call = client.commit({ database, writes: [memberRightsWrite(request, doc)] }, auth, { deadline: new Date(Date.now() + 30000) }, (error, response) => {
      if (error) {
        const definite = [status.ABORTED, status.ALREADY_EXISTS, status.FAILED_PRECONDITION, status.INVALID_ARGUMENT, status.NOT_FOUND, status.PERMISSION_DENIED, status.UNAUTHENTICATED].includes(error.code)
        finish(new MemberRightsWriteFailure(!definite)); return
      }
      try {
        if (!Array.isArray(response.writeResults) || response.writeResults.length !== 1 || !response.commitTime) throw new Error('Invalid member rights commit')
        timestamp(response.commitTime, ''); finish()
      } catch { finish(new MemberRightsWriteFailure(true)) }
    })
    signal.addEventListener('abort', cancel, { once: true }); if (signal.aborted) cancel()
  })
}
