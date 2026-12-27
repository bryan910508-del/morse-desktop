import { MorseCallableFailure } from '../network/morse-callable'
import { tr } from '../../shared/i18n'

// #839: why a friend's invite link did not open (contracts/invite-check.md §2; the phones' words, InviteLinkService.words(for:)). The function's own
// answers have no `transport`: DEADLINE_EXCEEDED there is a link past its time, and without an answer the same code is this computer's own wait.
export function inviteFailureText(error: unknown): string {
  if (!(error instanceof MorseCallableFailure)) return tr('초대 링크를 열지 못했습니다. 링크를 다시 확인해 주세요.')
  if (error.delivery === 'not-sent' || error.transport) return tr('연결이 끊겨 초대 링크를 열지 못했어요. 다시 눌러 주세요.')
  switch (error.status) {
    case 'DEADLINE_EXCEEDED': return tr('초대 링크의 기한이 지났어요. 새 링크를 보내 달라고 해 주세요.')
    case 'ALREADY_EXISTS': return tr('이미 쓴 초대 링크예요. 새 링크를 보내 달라고 해 주세요.')
    case 'INVALID_ARGUMENT': return tr('내가 만든 초대 링크예요.')
    case 'NOT_FOUND': return tr('초대 링크를 찾을 수 없어요. 기한이 지난 링크일 수 있어요.')
    default: return tr('초대 링크를 열지 못했습니다. 링크를 다시 확인해 주세요.')
  }
}
