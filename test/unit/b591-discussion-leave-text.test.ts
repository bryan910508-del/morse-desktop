import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import en from '../../src/shared/i18n/en.json'
import ru from '../../src/shared/i18n/ru.json'

// B591 (contract ⑥): leaving a channel's discussion room asks with the three apps' one title and one of two texts —
// the channel owner keeps the channel and comes back by opening the room — and no line about being its only member.
test('the owner is told the channel stays and opening the room brings them back, in the three apps\' words', () => {
  const owner = '채팅 목록에서 사라지고 새 댓글 알림도 오지 않아요. 채널과 관리 권한은 그대로이고, 채널에서 토론방을 열면 다시 들어와요.'
  const member = '채팅 목록에서 사라지고, 새 댓글과 채널의 새 게시물 알림이 오지 않아요. 채널 구독은 그대로이고, 채널에서 토론방을 열면 다시 들어올 수 있어요.'
  const source = readFileSync('src/renderer/src/channels/discussion-leave.ts', 'utf8')
  assert.ok(source.includes(`target.owner ? tr('${owner}')\n        : tr('${member}')`), 'the owner branch comes first')
  assert.match(source, /confirmBox\(\{ title: tr\('채널 토론방에서 나갈까요\?'\), text, confirm: tr\('나가기', \[\], 'channel'\)/)
  assert.doesNotMatch(source, /소유자 동기화|혼자/)
  assert.equal((en as Record<string, string>)['채널 토론방에서 나갈까요?'], 'Leave the channel discussion?')
  assert.equal((en as Record<string, string>)[owner], 'It will leave your chat list and you won\'t get new comment notifications. The channel and your admin rights stay as they are; opening the discussion from the channel brings you back.')
  assert.equal((ru as Record<string, string>)[member], 'Чат пропадёт из списка, и уведомления о новых комментариях и новых постах канала приходить не будут. Подписка на канал сохранится — чтобы вернуться, откройте обсуждение из канала.')
})
