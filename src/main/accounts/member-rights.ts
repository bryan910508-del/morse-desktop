import type { MemberRightsEdit, MemberRightsResult } from '../../shared/group-member-rights'
import { FirestoreReader, type ReadCredentials } from '../network/firestore-rpc'
import { MemberRightsWriteFailure } from '../network/member-rights-write'
import type { FirestoreDocument } from '../network/firestore-values'
import { tr } from '../../shared/i18n'

// #100 ③: the «멤버 권한» box's saves, one at a time per opened member list (as GroupAnnouncementEditor).
export class MemberRightsEditor {
  private closed = false
  private selection: string | null = null
  private active: { request: MemberRightsEdit; abort: AbortController; task: Promise<MemberRightsResult> } | null = null
  private attempts = new Map<string, { request: MemberRightsEdit; task: Promise<MemberRightsResult> }>()
  constructor(private readonly auth: ReadCredentials, private readonly source: (request: MemberRightsEdit, exact: boolean) => FirestoreDocument) {}
  open(requestId: string): void { if (this.selection !== requestId) { this.pause(); this.selection = requestId; this.attempts.clear() } }
  dismiss(requestId: string): void { if (this.selection === requestId) { this.pause(); this.selection = null; this.attempts.clear() } }
  pause(): void { this.active?.abort.abort() }
  prune(): void { if (this.active) { try { this.source(this.active.request, false) } catch { this.pause() } } }
  save(request: MemberRightsEdit): Promise<MemberRightsResult> {
    if (this.closed || this.selection !== request.requestId) throw new Error(tr('현재 그룹 정보를 다시 열어 주세요.'))
    const previous = this.attempts.get(request.id)
    if (previous) {
      if (JSON.stringify(previous.request) !== JSON.stringify(request)) throw new Error(tr('같은 저장 요청의 내용을 바꿀 수 없습니다.'))
      return previous.task
    }
    if (this.active || this.attempts.size >= 100) throw new Error(tr('진행 중인 저장을 마치고 그룹 정보를 다시 열어 주세요.'))
    this.source(request, true)
    const abort = new AbortController()
    const task = this.write(request, abort.signal).finally(() => { if (this.active?.abort === abort) this.active = null })
    this.active = { request, abort, task }; this.attempts.set(request.id, { request, task }); return task
  }
  private async write(request: MemberRightsEdit, signal: AbortSignal): Promise<MemberRightsResult> {
    let reader: FirestoreReader | null = null
    try {
      reader = new FirestoreReader(this.auth)
      await reader.setMemberRights(request, signal, () => this.source(request, true))
      return { outcome: 'saved', message: tr('멤버 권한을 저장했습니다.') }
    } catch (error) {
      return { outcome: error instanceof MemberRightsWriteFailure && error.uncertain ? 'uncertain' : 'rejected',
        message: error instanceof MemberRightsWriteFailure ? error.message : tr('멤버 권한 저장을 시작하지 못했습니다. 연결과 최신 그룹 정보를 확인해 주세요.') }
    } finally { reader?.close() }
  }
  async close(): Promise<void> { this.closed = true; this.pause(); await this.active?.task; this.attempts.clear(); this.selection = null }
}
