// A group sender's name in its own colour, one of twenty, the same person the same colour in the three apps (contract
// chat-themes-draft.md §6, #235 — decided with the themes, review 12-06 21:4x). Light: the table read against light
// bubbles (4.50 on #F5F6F8, 4.87 on white — iOS claude/ios-0301-sender-name-contrast, Android e672cfa5). Dark and black:
// iOS's dark table as it is (MorseChatBubbleLayoutMetrics.swift groupSenderNameColor, 1.0.28 1ffe59ca :809-821).
// The theme does not change it (decisions: «그룹 이름 표는 테마와 상관없이 그대로»).
export const groupNameColors = {
  light: ['#2D6ED6', '#2B73BA', '#287D74', '#277F5F', '#477E35', '#537C3B', '#92692D', '#9B6530', '#8C6C32', '#7C55A3',
    '#6D58A6', '#A55379', '#9A496C', '#4E6FA2', '#4E6790', '#5D7667', '#60766D', '#6C6AA6', '#4A7598', '#7E6A43'],
  dark: ['#6FA8FF', '#5F9BFF', '#6FC1B6', '#58B9A8', '#86B36A', '#75AA57', '#C7A66B', '#D1A15A', '#C79A5B', '#B38AC9',
    '#A981C2', '#C98EA1', '#BE7F97', '#8FA8C9', '#7F9CBC', '#9FB0A1', '#8FA194', '#A7A4C8', '#95B8D1', '#B5A87D']
} as const

// Java's String.hashCode over UTF-16 units with 32-bit wraparound, then floorMod — as Android's
// MessengerView.groupSenderColor and iOS's senderPaletteIndex take it, so one uid is one colour everywhere.
export function groupNameColorIndex(senderId: string): number {
  let hash = 0
  for (let index = 0; index < senderId.length; index++) hash = (Math.imul(hash, 31) + senderId.charCodeAt(index)) | 0
  const size = groupNameColors.light.length
  return ((hash % size) + size) % size
}
