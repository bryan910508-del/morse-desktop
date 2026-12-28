// Carried from the line after March (tests of 57f60172, aacdbb64).
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
// P2 gaps-89 S (reports/desktop/2026-12-16-p2-gaps-89.md R1 · R2 · R6): the «읽은 사람» list as tdesktop's «Seen by».
const widget = (): string => readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')

test('G89-R1 a read time says today, yesterday or the date with its time (FormatReadDate, api_who_reacted.cpp:702-727)', () => {
  assert.match(widget(), /\{typeof reader\.readAt === 'number' && <small>\{tr\('\{0\}에 읽음', \[savedFromTime\(reader\.readAt\)\]\)\}<\/small>\}/)
  assert.doesNotMatch(widget(), /tr\('\{0\}에 읽음', \[dialogTime\(/)
})
test('G89-R2 a reader opens as a person, as the reactions list does — not in a discussion room, not a withdrawn account (context_menu.cpp:2531-2541)', () => {
  const source = widget()
  assert.match(source, /<ReadersBox accountUid=\{accountUid\} chatId=\{chatId\} messageId=\{message\.id\} people=\{!owner\?\.discussion\} close=\{close\} \/>/)
  assert.match(source, /const gone = withdrawnIn\(dialogById\(desktop\.value, chatId\), accountUid\)/)
  assert.match(source, /people && !gone\.has\(reader\.uid\) \? <button key=\{reader\.uid\} type="button" className="peer-row" onClick=\{\(\) => \{ close\(\); controller\.openPersonInfo\(reader\.uid, reader\.name\) \}\}>\{row\}<\/button>\s*: <div key=\{reader\.uid\} className="peer-row">\{row\}<\/div>/)
})
test('G89-R6 a reader\'s photo by the person photo rule the reactions list uses; a discussion room\'s from the room alone (review 18:4x)', () => {
  const source = widget()
  assert.match(source, /const row = <><UserAvatar uid=\{reader\.uid\} name=\{reader\.name\} size=\{36\} roomOnly=\{!people\} \/><span className="peer-row-text">/)
  assert.match(source, /import \{ UserAvatar \} from '\.\.\/ui\/user-avatar'/)
})
