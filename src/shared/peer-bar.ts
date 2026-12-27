// B52 (Telegram R-64, HistoryWidget's «unknown person» bar — ContactStatus: Block · Add contact · ×): a 1:1 the other
// person opened, while they are not a contact, not blocked, not withdrawn and the bar has not been closed. A room
// without createdBy (made before the field) never shows it: who wrote first is not known there. Answering does not
// hide it; adding the contact, blocking or closing it does — closing on every device of the account
// (users/{me}/settings/peerBar_{peer}).
export interface PeerBarFacts {
  accountUid: string
  chatId: string
  kind: 'direct' | 'group' | 'secret'
  createdBy?: string
  peerUid: string | null
  peerDeleted?: boolean
  // null while not known yet: the bar waits rather than flashing.
  contact: boolean | null
  blocked: boolean | null
  hidden: boolean | null
  // #172 (contracts/archive-unknown.md §3): the server archived and muted this new chat from a stranger (dialog_ operationId
  // «server-autoarchive-», dialog-preference-watch.ts autoArchivedPreference) — tdesktop PeerBarSetting::AutoArchived.
  autoArchived?: boolean
}
// #172 (contracts/archive-unknown.md §4 · §6): which bar a stranger's 1:1 shows — tdesktop ContactStatus picks
// UnarchiveOrBlock for an auto-archived chat in place of the add bar (history_view_contact_status.cpp:809-810); the add bar's
// × (hidden) does not take that one away.
export function peerBarKind(facts: PeerBarFacts): 'none' | 'add' | 'unarchive' {
  const peer = facts.peerUid
  const stranger = facts.kind === 'direct' && Boolean(peer) && peer !== facts.accountUid && !facts.chatId.startsWith('memo_') && facts.createdBy === peer
    && !facts.peerDeleted && facts.contact === false && facts.blocked === false
  if (!stranger) return 'none'
  if (facts.autoArchived) return 'unarchive'
  return facts.hidden === false ? 'add' : 'none'
}
export function peerBarShown(facts: PeerBarFacts): boolean { return peerBarKind(facts) !== 'none' }
// Whether the bar's setting is worth reading at all: everything else already says it would be shown.
export function peerBarWorthAsking(facts: PeerBarFacts): boolean { return peerBarShown({ ...facts, hidden: false }) }
