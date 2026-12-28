// P2 gaps-65 = gaps-58 (review 10:0x «세 앱 줄»): when a message's reaction chips show their people's photos instead of numbers —
// iOS MorseReactionPeerPhotoRule.showsAvatars / avatarSlots (MorseReactionPeerPhotoRule.swift:61-73), tdesktop
// history_view_reactions.cpp:947-976: in a 1:1 always, else only while all the reactions together are three or fewer; a chip
// shows up to its count, two in a 1:1 and three otherwise.
export const maxReactionsWithFaces = 3
export function reactionFacesShown(counts: readonly number[], privateChat: boolean): boolean {
  const total = counts.reduce((sum, count) => sum + Math.max(0, count), 0)
  return total > 0 && (privateChat || total <= maxReactionsWithFaces)
}
export function reactionFaceSlots(count: number, privateChat: boolean): number {
  return Math.max(0, Math.min(count, privateChat ? 2 : maxReactionsWithFaces))
}
