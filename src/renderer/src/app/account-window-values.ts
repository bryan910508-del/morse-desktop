import { forgetArchivePlacement } from '../dialogs/archive-placement'
import { forgetNamePrompt } from '../auth/name-prompt'
import { forgetRecentSearch } from '../dialogs/recent-search'
import { forgetRoomTargets } from './translate-target'
import { forgetPinsHiddenHere } from '../history/pins-hidden-here'
import { forgetVideoPositions } from '../media/viewer-position'
import { forgetNotesRow } from '../dialogs/notes-row-state'
import { forgetAllInquiryRows } from '../dialogs/inquiry-row-state'
import { forgetRecentReactions } from '../history/recent-reactions'
import { forgetQuickReaction } from './quick-reaction'
import { forgetJoinApprovedLines } from '../channels/join-approved-line'
import { forgetUnsentReplies } from '../stories/story-reply-unsent'
import { forgetUnsentBoxes } from './unsent-boxes'

// B594 덧: what this window keeps for an account on this device goes when the account leaves this Desktop for good
// (signed out, deleted, its sign-in revoked) — the closes in which main purges the account's own stores
// (main/index.ts forgetAccountWindowValues). tdesktop's Main::SessionSettings, archiveInMainMenu among them, go with the
// session. #574: so do the notes row, the inquiry rows, the recent reactions and the approved-join lines. #81 ⓐ: the chats chosen
// from searches (morse.recentSearch) go too — they name this account's chats. Review 11-30 18:0x ③: so do the pins hidden here
// (morse.pinsHiddenHere). Review 12-05 13:28 ①: and where its videos were left (morse.videoPositions).
export function forgetAccountWindowValues(accountUid: string): void {
  forgetArchivePlacement(accountUid)
  // backlog #66: whether «이름을 정해 주세요» was shown here.
  forgetNamePrompt(accountUid)
  forgetRecentSearch(accountUid)
  // #119: the languages chosen for this account's rooms.
  forgetRoomTargets(accountUid)
  forgetPinsHiddenHere(accountUid)
  forgetVideoPositions(accountUid)
  forgetNotesRow(accountUid); forgetAllInquiryRows(accountUid); forgetRecentReactions(accountUid); forgetQuickReaction(accountUid); forgetJoinApprovedLines(accountUid); forgetUnsentReplies(accountUid); forgetUnsentBoxes(accountUid)
}
// Asked when the window starts and on each 'accounts-forgotten' — a close while the window was not listening still counts.
export function takeForgottenAccounts(): void {
  void window.morse.takeForgottenAccounts().then(uids => { for (const uid of uids) forgetAccountWindowValues(uid) }).catch(() => {})
}
