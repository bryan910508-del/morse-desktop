// P2 gaps-7 ★2 (tdesktop Info::Profile::Members, info_profile_members.cpp:40 kEnableSearchMembersAfterCount · :233-240 @42f8a36d4):
// a group of 20 members or more gets a search over its member list, by name; the members are the ones already on this
// device, so nothing is asked of the server.
export const memberSearchFrom = 20
export function memberSearchShown(count: number): boolean { return count >= memberSearchFrom }
const fold = (text: string): string => text.normalize('NFKC').toLocaleLowerCase()
export function membersMatching<T extends { displayName: string }>(members: readonly T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return [...members]
  return members.filter(member => { const name = fold(member.displayName); return words.every(word => name.includes(word)) })
}
