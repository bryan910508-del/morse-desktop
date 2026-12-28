// Carried from the line after March (tests of 53086a34).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import type { MenuEntry } from '../../src/renderer/src/ui/popup-menu'
const labels = (entries: MenuEntry[]): string[] => entries.filter((entry): entry is Exclude<MenuEntry, null | false | 'separator'> => Boolean(entry) && entry !== 'separator').map(entry => (entry as { label: string }).label)

// P2 gaps-65 = gaps-58 (review 10:0x «칩 사진 규칙 = 세 앱 줄, iOS 꼴 읽고 같은 규칙»): a chip showed its people's photos when it
// alone had three or fewer. iOS MorseReactionPeerPhotoRule (showsAvatars · avatarSlots, MorseReactionPeerPhotoRule.swift:61-73)
// is tdesktop's (history_view_reactions.cpp:947-976): in a 1:1 always, else only while all the message's reactions together
// are three or fewer; a chip shows up to its count (two in a 1:1, three otherwise).
test('G65-58 the reaction chips\' photos follow the three apps\' rule', async () => {
  const { reactionFacesShown, reactionFaceSlots } = await import('../../src/shared/reaction-faces')
  assert.equal(reactionFacesShown([2, 2], false), false, 'a group: four together, numbers')
  assert.equal(reactionFacesShown([2, 1], false), true)
  assert.equal(reactionFacesShown([2, 2], true), true, 'a 1:1: always')
  assert.equal(reactionFacesShown([0], true), false, 'nothing to show')
  assert.equal(reactionFaceSlots(5, true), 2)
  assert.equal(reactionFaceSlots(5, false), 3)
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8')
  assert.match(message, /const facesShown = reactionFacesShown\(message\.reactions\.map\(reaction => reaction\.count\), layout\.direct === true\)/)
  assert.match(message, /const faces = facesShown && reaction\.users && reaction\.users\.length >= Math\.min\(reaction\.count, reactionFaceSlots\(reaction\.count, layout\.direct === true\)\) \? reaction\.users\.slice\(0, reactionFaceSlots\(reaction\.count, layout\.direct === true\)\) : null/)
  assert.match(readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8'), /roomOnly, direct: dialog\?\.kind === 'direct',/)
})
