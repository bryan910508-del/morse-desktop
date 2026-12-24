import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #660 (review 12-24): a photo copied in Finder and pasted went out with its file name under it.
test('#660 a pasted file\'s name is not its caption; words beside a picture still are', async () => {
  const { textBesideFiles } = await import('../../src/shared/insert-text') as unknown as { textBesideFiles?(text: string, names: string[]): string }
  assert.ok(textBesideFiles, 'textBesideFiles')
  assert.equal(textBesideFiles('IMG_1234.jpg', ['IMG_1234.jpg']), ''); assert.equal(textBesideFiles('IMG_1234', ['IMG_1234.jpg']), '')
  for (const line of ['\n', '\r', '\r\n']) assert.equal(textBesideFiles(`가족 사진.png${line}b.mov`, ['가족 사진.png', 'b.mov']), '')
  assert.equal(textBesideFiles('가족.png'.normalize('NFD'), ['가족.png'.normalize('NFC')]), '', 'however its letters are put together')
  assert.equal(textBesideFiles('/Users/a/사진/b.png', ['b.png']), '')
  assert.equal(textBesideFiles('어제 찍은 것', ['image.png']), '어제 찍은 것'); assert.equal(textBesideFiles('b.png\n봐 봐', ['b.png']), 'b.png\n봐 봐'); assert.equal(textBesideFiles('', ['b.png']), '')
})

test('#660 the chat\'s field and the channel\'s post box both ask', () => {
  assert.match(readFileSync('src/renderer/src/history/compose.tsx', 'utf8'), /const pastedText = textBesideFiles\(event\.clipboardData\?\.getData\('text\/plain'\) \?\? '', Array\.from\(event\.clipboardData\?\.files \?\? \[\]\)\.map\(file => file\.name\)\)/)
  assert.match(readFileSync('src/renderer/src/channels/channel-post-box.tsx', 'utf8'), /const beside = textBesideFiles\(event\.clipboardData\.getData\('text\/plain'\), Array\.from\(event\.clipboardData\.files\)\.map\(file => file\.name\)\)/)
})
