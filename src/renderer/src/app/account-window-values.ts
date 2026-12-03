import { forgetArchivePlacement } from '../dialogs/archive-placement'

// B594 덧: what this window keeps for an account on this device goes when the account leaves this Desktop for good
// (signed out, deleted, its sign-in revoked) — the closes in which main purges the account's own stores
// (main/index.ts forgetAccountWindowValues). tdesktop's Main::SessionSettings, archiveInMainMenu among them, go with the
// session. The other values this window keeps per account (morse.notesRow, morse.inquiryRows, the recent reactions, the
// approved-join lines) are not in this change.
export function forgetAccountWindowValues(accountUid: string): void {
  forgetArchivePlacement(accountUid)
}
// Asked when the window starts and on each 'accounts-forgotten' — a close while the window was not listening still counts.
export function takeForgottenAccounts(): void {
  void window.morse.takeForgottenAccounts().then(uids => { for (const uid of uids) forgetAccountWindowValues(uid) }).catch(() => {})
}
