import type { BackupCodeChange } from '../../../shared/model'
import { controller } from '../app/ui'
import { BackupCodeBox } from './backup-code-box'
import { tr } from '../../../shared/i18n'

const identityAgainNote = (): string => tr('확인한 지 오래되어 아직 적용하지 못했어요. 다시 확인하면 위 코드를 마저 적용해요.')
const unconfirmedNote = (): string => tr('변경 결과를 확인하지 못했어요. 이 새 코드와 이전 코드를 모두 보관해 두세요.')
// A3 §10: a change that waited past seven days is not sent again — both codes are kept by the person, and a new one made.
const expiredNote = (previous?: string): string => previous
  ? tr('변경을 확인하지 못했습니다. 위 새 코드와 이전 코드 {0} 중 하나가 지금 코드예요. 둘 다 적어 두고 새 코드를 다시 만들어 주세요.', [previous])
  : tr('변경을 확인하지 못했습니다. 위 새 코드를 적어 두고 새 코드를 다시 만들어 주세요.')
export const notConnectedNote = (): string => tr('계정은 만들어졌지만 이 기기 연결을 마치지 못했어요. 창을 닫은 뒤 이 복구 코드로 연결해 주세요.')
export const signupUnsureNote = (): string => tr('계정이 만들어졌는지 확인하지 못했어요. 이 복구 코드를 적어 두세요. 연결된 뒤 이 코드로 로그인해 보고, 안 되면 다른 ID로 새로 만들어 주세요.')
const changeNote = (result: BackupCodeChange): string | null => result.expired ? expiredNote(result.previous) : result.needsProof ? identityAgainNote() : result.confirmed ? null : unconfirmedNote()

// #579: main keeps a new code until its box is closed with its button; a lock, another account or a quit only takes the box, and it
// opens again. `closed`: the ones the button closed in this window, against a list read just before.
const open = new Set<string>(), closed = new Set<string>()
export function showBackupCode(result: BackupCodeChange, userId?: string, notice: string | null = changeNote(result)): void {
  const code = result.backupCode
  closed.delete(code)
  if (open.has(code)) return
  open.add(code)
  controller.showLayer(close => <BackupCodeBox code={code} userId={userId} notice={notice} close={() => { closed.add(code); void window.morse.confirmBackupCode(code).catch(() => {}); close() }} />,
    { dismissible: false, afterUnlock: true, onClose: () => { open.delete(code) } })
}
export async function showWaitingCodes(): Promise<void> {
  for (const shown of await window.morse.shownBackupCodes().catch(() => [])) {
    if (!closed.has(shown.backupCode)) showBackupCode(shown, shown.userId || undefined, shown.unsure ? signupUnsureNote() : shown.connected ? changeNote(shown) : notConnectedNote())
  }
}
