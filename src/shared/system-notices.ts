import { locale, tr } from './i18n'

// B113 / A13-5: Morse's official notice chat «Morse», as Telegram's service notifications from 777000 — a 1:1 with the
// reserved account `morse-system`, read-only, written by the server alone (chats/system_{uid}, type 'system').
export const systemNoticeUid = 'morse-system'

// A notice's systemEvent (server morse-system-notices.js eventFields): the kind, and what it knows of the event.
export interface SystemNotice {
  kind: string
  deviceLabel?: string; platform?: string; appVersion?: string; country?: string; ip?: string
  // A reset's date (milliseconds), drawn in this window's own language.
  resetAt?: number
}

// Where a sign-in came from: the device's name (else its platform), the country, the IP — those it has, as the server
// joins them for its fallback (fallbackText `where`).
function where(notice: SystemNotice): string {
  return [notice.deviceLabel || notice.platform, notice.country, notice.ip ? `IP ${notice.ip}` : ''].filter(Boolean).join(' · ')
}

// The words for a notice in this window's language (contracts/A13-5 §5), drawn when it is shown, as Telegram draws its
// service messages from their action rather than from stored text. An unknown kind shows the server's own text.
export function systemNoticeText(notice: SystemNotice, fallback: string): string {
  switch (notice.kind) {
    case 'newLogin': return tr('새 로그인이 있었습니다: {0}. 본인이 아니면 설정 › 개인 계정 및 보안 › 활성 세션에서 그 세션을 종료하세요.', [where(notice)])
    // S2 (12-25): it reaches one's own new device too, so it tells what happened and what to do; a device not told leaves no brackets.
    case 'passwordStage': return where(notice) ? tr('이 계정에 로그인하려는 기기({0})에 2단계 인증 비밀번호를 물었습니다. 본인이 아니면 설정 › 개인 계정 및 보안 › 복구 코드에서 새 코드를 만드세요. Apple·Google 계정을 연결했다면 그 계정의 비밀번호도 바꾸세요.', [where(notice)])
      : tr('이 계정에 로그인하려는 기기에 2단계 인증 비밀번호를 물었습니다. 본인이 아니면 설정 › 개인 계정 및 보안 › 복구 코드에서 새 코드를 만드세요. Apple·Google 계정을 연결했다면 그 계정의 비밀번호도 바꾸세요.')
    case 'passwordEnabled': return tr('2단계 인증을 켰습니다.')
    case 'passwordChanged': return tr('2단계 인증 비밀번호를 바꿨습니다.')
    case 'passwordDisabled': return tr('2단계 인증을 껐습니다.')
    case 'hintChanged': return tr('2단계 인증 힌트를 바꿨습니다.')
    case 'passwordResetRequested': {
      const date = notice.resetAt ? new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(notice.resetAt) : ''
      return tr('2단계 인증 재설정이 요청됐습니다. {0}부터 비밀번호를 끌 수 있습니다. 본인이 아니면 설정 › 개인 계정 및 보안 › 2단계 인증에서 취소하세요.', [date])
    }
    case 'passwordResetCancelled': return tr('2단계 인증 재설정 요청을 취소했습니다.')
    case 'passwordResetDone': return tr('2단계 인증 비밀번호를 재설정해 껐습니다.')
    // A3 §9: a recovery code made by the account's Apple or Google identity, said on every other session.
    case 'backupCodeReset': return tr('복구 코드를 새로 만들었습니다. 만든 기기: {0}. 본인이 아니면 설정 › 개인 계정 및 보안 › 활성 세션에서 로그인된 기기를 확인하세요.', [where(notice)])
    default: return fallback.trim() || tr('Morse 알림')
  }
}

// A sign-in this person may not have made leads to where its session can be ended (contracts/A13-5 §3-4: «설정 ›
// 개인정보 › 활성 세션»), and so does a recovery code they may not have made (#817); a two-step reset to the two-step verification screen, where a reset nobody asked for is cancelled (A13-2 ③).
// A sign-in stopped at the password has made no session, so there is nobody to end there: whoever it was knew the recovery code (or
// another way in), and that is what is changed (S3, reports/server/2026-12-25-user-eyes.md).
export function systemNoticeShortcut(notice: SystemNotice): 'sessions' | 'two-step' | 'recovery-code' | null {
  if (notice.kind === 'passwordStage') return 'recovery-code'
  if (notice.kind === 'newLogin' || notice.kind === 'backupCodeReset') return 'sessions'
  return notice.kind.startsWith('passwordReset') ? 'two-step' : null
}
