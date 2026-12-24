import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as presence from '../../src/shared/presence'

// Review 12-01 11:4x (#142): «온라인시 보내기» is offered only where Telegram-iOS offers «Send When Online» — a person whose
// exact last seen is shown and who is not online now (ChatMessageDisplaySendMessageOptions.swift:198-207 @f1dd7a2dbd), never
// the notifications account (777000; Morse's official accounts). Saved Messages, a group, a secret chat, a hidden last seen
// and someone online now do not show it; before, every chat showed it and main refused all but a 1:1.
const offered = (presence as unknown as { sendWhenOnlineOffered?(value: presence.PeerPresence | null | undefined): boolean }).sendWhenOnlineOffered

test('O-1 an exact last seen that has passed is offered; online now, hidden, rough or unknown is not', () => {
  assert.equal(typeof offered, 'function', 'sendWhenOnlineOffered')
  assert.equal(offered!({ s: 'present', t: 1700000000 }), true)
  for (const value of [{ s: 'online' }, { s: 'hidden' }, { s: 'lastWeek' }, { s: 'lastMonth' }, { s: 'longTimeAgo' }, { s: 'none' }, { s: 'present' }, null, undefined] as (presence.PeerPresence | null | undefined)[])
    assert.equal(offered!(value), false, JSON.stringify(value))
})

test('O-2 the composer\'s send menu shows the row by that rule, not in every chat', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.doesNotMatch(compose, /dialog \? \{ label: tr\('온라인시 보내기'\)/)
  assert.match(compose, /onlineOk \? \{ label: tr\('온라인시 보내기'\)/)
  // From 1-07 the composer asks the shared rule (forward-sheet.ts onlineSendOffered, which asks sendWhenOnlineOffered).
  assert.match(compose, /const onlineOk = Boolean\(dialog\) && onlineSendOffered\(\{ chatId, kind: dialog!\.kind, official: Boolean\(dialog!\.official\), peerDeleted: Boolean\(dialog!\.peerDeleted\), peerUid: onlinePeer, peer: onlinePresence \}, `memo_\$\{accountUid\}`\)/)
  assert.match(readFileSync('src/shared/forward-sheet.ts', 'utf8'), /return onlineSendRefusal\(chat, savedId\) === null && sendWhenOnlineOffered\(chat\.peer\)/)
})

test('O-3 from 2-18, an attachment\'s and a voice\'s send menu offer it by the same rule (a new 1:1 not made yet keeps it)', () => {
  const rows = readFileSync('src/renderer/src/history/deferred-send.tsx', 'utf8')
  assert.match(rows, /return onlineSendOffered\(\{ chatId, kind: dialog\.kind, official: Boolean\(dialog\.official\), peerDeleted: Boolean\(dialog\.peerDeleted\), peerUid: peer,\s*peer: peer \? snapshot\?\.presence\[peer\] \?\? null : null \}, `memo_\$\{accountUid\}`\)\n/)
  assert.match(rows, /if \(!dialog\) return Boolean\(snapshot\?\.pendingDirects\.some\(item => item\.chatId === chatId\)\)/)
})
