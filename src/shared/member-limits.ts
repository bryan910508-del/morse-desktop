// B581 (contracts/B581-member-cap.md §1 · §7, review 18:2x): how many people a room may hold, as the server sets it in
// app_config/limits — groupMembersMax (a group, its creator counted) and discussionMembersMax (a channel's discussion, its
// owner counted). A field counts only as a whole number of 1 or more (a Firestore 3.0 is whole, as the server's
// Number.isInteger takes it; the string "3" is not); otherwise a group holds 100 and a discussion has no cap — the
// server's own reading (morse-member-limits.js capOf · limitsFrom). The app uses them only to stop adding people ahead
// of the server, whose refusal stays the last word; Telegram's clients keep chat_size_max · megagroup_size_max the same way.
export interface MemberLimits { groupMembersMax: number; discussionMembersMax: number | null }
export const defaultMemberLimits: MemberLimits = Object.freeze({ groupMembersMax: 100, discussionMembersMax: null })
// The most people a room may hold as Desktop reads it (firestore-values decodeDialog takes up to 10,000), not a cap: a
// group above a lowered cap can still be left or have people removed (B581 §7), so leaving is bound by this alone.
export const roomMembersMax = 10000

// #1173 (contracts/1173-discussion-size.md): how many people one channel's discussion may hold, its owner's choice in channels/{id}.discussionMembersMax. No
// field = the app's own most (discussionMembersMax above; 1,000 while that is not known), and choosing the most takes the field away, so that it goes on
// following the app's. The server's rule takes whole numbers from 2 to 200,000; anything else there is read as no field, as the server reads it.
export const discussionSizeDefaultMax = 1000
export const discussionSizeMin = 2
const discussionSizeRuleMax = 200000
export const discussionSizes = [500, 300, 100, 50] as const
export function discussionSizeOf(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= discussionSizeMin && value <= discussionSizeRuleMax ? value : null
}
// What is typed by hand: digits alone, from 2 to the most. The most itself is the first row's choice (null = no field); undefined = cannot be saved.
export function typedDiscussionSize(text: string, max: number): number | null | undefined {
  if (!/^\d{1,6}$/.test(text.trim())) return undefined
  const value = Number(text)
  return value < discussionSizeMin || value > max ? undefined : value === max ? null : value
}
// The rows under the most: none that is the most or above it, and a number of one's own first when it is none of them.
export function discussionSizeRows(size: number | null, max: number): number[] {
  const rows: number[] = discussionSizes.filter(value => value < max)
  return size !== null && size < max && !rows.includes(size) ? [size, ...rows] : rows
}

// One Firestore value (REST form): an integerValue (a decimal string) or a doubleValue (a number).
export function memberCapOf(value: unknown): number | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as { integerValue?: unknown; doubleValue?: unknown }
  const number = typeof raw.integerValue === 'string' && /^-?\d{1,16}$/.test(raw.integerValue) ? Number(raw.integerValue)
    : typeof raw.doubleValue === 'number' ? raw.doubleValue : NaN
  return Number.isSafeInteger(number) && number >= 1 ? number : null
}

// app_config/limits as read (null when there is no such document).
export function memberLimitsFrom(doc: { fields?: unknown } | null | undefined): MemberLimits {
  const fields = doc?.fields && typeof doc.fields === 'object' ? doc.fields as Record<string, unknown> : {}
  return {
    groupMembersMax: memberCapOf(fields.groupMembersMax) ?? defaultMemberLimits.groupMembersMax,
    discussionMembersMax: memberCapOf(fields.discussionMembersMax)
  }
}

// How many a group may still take in one pick: never past its cap (its creator and current members counted) and never
// more than the 99 one request carries (groupMembersRequest · groupCreateRequest).
export function groupRoomLeft(cap: number, members: number): number { return Math.min(99, Math.max(0, cap - members)) }
