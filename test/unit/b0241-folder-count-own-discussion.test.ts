import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Found with #1037 (12-27): with the last chat taken out, a folder said «이 폴더에 대화가 없습니다» under a tab that said 1. The one it counted is the
// discussion room of this account's own channel, which the channel's row stands for: a folder has no row of it.
const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')

test('a folder\'s number, its colour and its «모두 읽음» take the chats the folder lists: none is this account\'s own channel\'s discussion room', () => {
  assert.match(widget, /const foldered = useMemo\(\(\) => listed\.filter\(dialog => !ownedChannelDiscussion\(dialog, accountUid\)\), \[listed, accountUid\]\)/)
  assert.match(widget, /tab === 'all' \|\| tab === 'unread' \? withChannels : foldered/, 'the two whose list has the channel\'s row')
  assert.match(widget, /return !channelId \|\| !rowState\(ownerRowId\(channelId\)\)\.archived/, 'not while that row is put away'); assert.equal(widget.match(/\[withChannels, foldered, overridesVersion\]/g)?.length, 2)
  assert.equal(widget.match(/customFolders\.map\(item => \[item\.id, foldered\.filter\(/g)?.length, 2); assert.equal(widget.match(/counts\.set\(tab\.id, tabChats\(tab\.id\)\.filter\(/g)?.length, 2)
  assert.doesNotMatch(widget, /customFolders\.map\(item => \[item\.id, listed\.filter/)
  // The list itself: the room is folded into the channel's row before a folder is asked.
  assert.match(widget, /if \(ownedChannelDiscussion\(dialog, accountUid\) && !\(archived && [^\n]*\) continue\n[\s\S]{0,200}?if \(inCustom\)/)
})

test('a channel\'s row leaves the archive by the same word as a chat\'s, here and on the phones', () => {
  assert.match(widget, /label: local\.archived \? tr\('보관 해제'\) : tr\('보관'\)/); assert.doesNotMatch(widget, /보관 취소/)
})
