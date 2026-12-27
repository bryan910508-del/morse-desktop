// #100 (reports/server/2026-11-29-night.md 덧 6 §3): who may pin or unpin a message for everyone in a room, as Telegram leaves
// it to whoever may pin (tdesktop PeerData::canPinMessages, data/data_peer.cpp:683-695; TI canManagePin,
// ChatController.swift:8365-8389). A 1:1, a secret chat and a plain private group: anyone in it (Telegram's default rights).
// A channel's discussion: the channel's owner or an admin with canPinMessages (main's `pins`). A public group: its creator
// only (TA ChatUsersActivity.java:3671 — a public group's members do not pin). Unknown: not.
// #100 ③ (contracts/group-member-rights.md §5): a plain private group's creator may turn «메시지 고정» off for its members
// (memberRights.pinMessages false — tdesktop's default restriction PinMessages); no field is open.
export interface PinRoom { kind: string; discussion?: boolean; pins?: boolean; publicGroup?: boolean; createdBy?: string; memberRights?: { pinMessages: boolean } }
export function canPinForAll(room: PinRoom | null | undefined, uid: string): boolean {
  if (!room) return false
  if (room.kind !== 'group') return true
  if (room.discussion) return room.pins === true
  if (room.publicGroup) return room.createdBy === uid
  return room.createdBy === uid || room.memberRights?.pinMessages !== false
}
