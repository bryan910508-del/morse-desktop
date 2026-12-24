import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Release security pass 12-01 P3 (checklists 4 · 11, review 21:2x ③): a reply from an inquiry room's notification went
// into the room's queue while the screen was locked (the chat's notification reply refuses then, session.ts
// notificationReply), and skipped the composer's text rule (inquiryText: length, the server's markers). Now it is refused
// while locked, as the chat's, and its words go through inquiryText first.
test('R-1 an inquiry notification reply is refused while locked and checked as the composer\'s words', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /reply: \(inquiryId, text\) => \{ if \(this\.closed \|\| this\.locked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\); return this\.channelInquiries\.noticeReply\(inquiryId, text\) \},/)
  const inquiries = readFileSync('src/main/accounts/channel-inquiries.ts', 'utf8')
  assert.match(inquiries, /async noticeReply\(inquiryId: string, text: string\): Promise<void> \{\n\s+const words = text\.trim\(\)\n\s+if \(!words\) return\n\s+inquiryText\(words\)\n\s+this\.allowed\(\)/)
})
