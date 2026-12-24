import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Release security pass 12-01 P3 (checklist 2, review 21:2x ③): a notification of X stays after X is blocked, and a reply
// typed into it went into X's queue — main looked only at the lock and the room (session.ts notificationReply); the
// composer refuses a blocked peer in the window only. Now the reply is refused for a blocked peer as a scheduled send is.
test('R-2 a notification reply to a blocked person is refused in main', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(!dialog\) throw new Error\(tr\('대화를 다시 선택해 주세요\.'\)\)\n\s+if \(blockedPeerOf\(dialog\.summary, this\.profile\.uid, this\.contacts\.snapshot\.blocked \?\? null\)\) throw new Error\(tr\('차단한 사용자입니다\. 차단을 해제한 뒤 메시지를 보낼 수 있어요\.'\)\)\n\s+await this\.delivery\.enqueueNoticeReply/)
})
