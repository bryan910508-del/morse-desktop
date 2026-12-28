// #927 (the user, 12-25: «기기마다 다르면 안 된다»): a message's menu in one order on the three apps — the iPhone's (ChatOverlays.swift:205-440), which
// Android took on 12-25 — whatever the room. What only this computer offers stands beside what it belongs to: a file still coming down, its
// folder and its name by the save, the chosen words by the copy, and «여기까지 선택» — there only while messages are chosen — by the choice.
export const messageMenuOrder = ['favourite', 'reply', 'copyChosen', 'copy', 'translate', 'translateOther', 'transcribe', 'cancelDownload', 'save', 'showInFolder', 'copyFileName', 'copyImage',
  'edit', 'takeBackVote', 'pin', 'closePoll', 'forward', 'report', 'delete', 'select', 'selectUpTo'] as const
export type MessageMenuRow = typeof messageMenuOrder[number]
export type MessageMenuRows<T> = Partial<Record<MessageMenuRow, T | null>>
export function messageMenu<T>(rows: MessageMenuRows<T>): T[] {
  return messageMenuOrder.flatMap(row => { const entry = rows[row]; return entry ? [entry] : [] })
}
