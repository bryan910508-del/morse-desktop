import { tr } from './i18n'
// Review 11-21 22:3x: the account has no recovery code at all — the server's old-code path answers «Backup code not
// configured.» (failed-precondition with no reason, talky-security.js verifyBackupForUid) — and only its Apple or Google
// identity shown again makes one (updateBackupCode's provider path, A3 §6 3-1d). The same words in main and the window.
export const noBackupCodeText = (): string => tr('이 계정에는 복구 코드가 없어요. Apple 또는 Google로 확인하고 새로 만들어 주세요.')
// #579: said before a sign-out — the account stays on the server, and only these open it again.
// 다-11 (#806): what only this computer has, deleted with the account when it is logged out here (delivery-worker.ts 'close' with purge).
export const onlyHereNote = (): string => tr('이 컴퓨터에만 있는 대화 배경, 연락처의 개인 사진, «나에게만 고정», 일정 알림도 지워져요.')
export const signInAgainNote = (): string => tr('다시 로그인하려면 복구 코드가 필요해요. 연결해 둔 Apple 또는 Google 계정으로도 로그인할 수 있어요. 둘 다 없으면 이 계정을 다시 열 수 없어요.')
