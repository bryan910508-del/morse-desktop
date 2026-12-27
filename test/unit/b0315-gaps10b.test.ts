import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-10 next three (reports/desktop/2026-12-05-p2-gaps-10.md #10 · #11 · #16, «정함(권장)») @42f8a36d4:
// #10 adding people to a group keeps its members in the list, checked and greyed (add_participants_box.cpp:874-879).
// #11 the add box starts with «링크로 초대» where this account may share the group's links (:913-946).
// #16 the forward box shows the chats chosen as chips at its top, ✕ takes one off (peer_list_box.cpp:363-377 · :134-140).
test('G10B-1 the people picker keeps a group\'s members, checked and not to be pressed', () => {
  const picker = readFileSync('src/renderer/src/boxes/peer-picker.tsx', 'utf8')
  assert.match(picker, /members\?: ReadonlySet<string>/)
  assert.match(picker, /const member = members\?\.has\(contact\.uid\) === true, checked = member \|\| selected\.includes\(contact\.uid\)/)
  assert.match(picker, /disabled=\{disabled \|\| member \|\| \(!checked && full\)\}/)
  const boxes = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  assert.match(boxes, /<PeerPicker accountUid=\{accountUid\} selected=\{selected\} members=\{members\} max=\{max\}/)
})

test('G10B-2 «링크로 초대» heads the add box where the group\'s links may be shared', () => {
  const boxes = readFileSync('src/renderer/src/boxes/group-boxes.tsx', 'utf8')
  assert.match(boxes, /\{linkOwner && linksOn && <button type="button" className="peer-row invite-link-row" disabled=\{busy\} onClick=\{\(\) => \{ close\(\); showGroupInviteLinksBox\(accountUid, dialog\.id\) \}\}>/)
  for (const file of ['en', 'ru', 'ja']) assert.ok((JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, unknown>)['링크로 초대'], file)
})

test('G10B-3 the forward box shows its chosen chats as chips', () => {
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  assert.match(box, /\{chips\.length > 0 && <div className="peer-chips">\{chips\.map\(chip => <button key=\{chip\.id\} type="button" className="peer-chip" disabled=\{busy\} onClick=\{chip\.remove\}>/)
})
