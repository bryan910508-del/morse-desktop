import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Release security pass 12-01 P3 (checklist 1, review 21:2x ③): who may pin for everyone (#100 canPinForAll — a
// discussion: the channel's owner or a pinning admin; a public group: its creator) was asked only by the window; main
// wrote chats/{id}.pinnedForAllMessageIds for any request. Main asks the same now (tdesktop PeerData::canPinMessages decides
// for both the menu and the request, data/data_peer.cpp:683-695); the server rule stays the last word.
test('S-1 main refuses «모두에게 고정» where canPinForAll says no', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(request\.scope === 'me'\) \{ await this\.pins\.setForMe\(chatId, request\.messageId, request\.pin\); return 'done' \}\n(?:\s+\/\/[^\n]*\n)*\s+if \(!canPinForAll\(this\.index\.get\(chatId\)\?\.summary \?\? history\.dialog\.summary, this\.profile\.uid\)\) throw new Error\(tr\('고정 방식을 다시 선택해 주세요\.'\)\)/)
  assert.match(session, /import \{ canPinForAll \} from '\.\.\/\.\.\/shared\/pin-permission'/)
})
