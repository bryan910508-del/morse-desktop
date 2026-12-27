import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as invite from '../../src/shared/group-invite'

// P2 gaps-15 #11 (reports/desktop/2026-12-06-p2-gaps-15.md, overnight) @42f8a36d4: the number of people a new invite link takes can be
// typed — tdesktop's usage list ends with «custom» (edit_invite_link.cpp:318-327, lng_group_invite_usage_custom). Here a number from
// 1 up to the server's 100,000 (groupInviteUsageMax, which groupInviteRequest already takes).
test('G15C-1 a typed number is a whole number from 1 to the server\'s most', () => {
  const custom = (invite as unknown as Record<string, unknown>).groupInviteCustomUsage as ((raw: string) => number) | undefined
  assert.equal(typeof custom, 'function', 'group-invite.ts groupInviteCustomUsage')
  assert.equal(custom!('25'), 25)
  assert.equal(custom!('0'), 1, 'at least one')
  assert.equal(custom!('-4'), 1)
  assert.equal(custom!('7.8'), 7, 'whole people')
  assert.equal(custom!('250000'), 100000, 'the server\'s most')
  assert.equal(custom!(''), 1); assert.equal(custom!('abc'), 1)
  assert.doesNotThrow(() => invite.groupInviteRequest({ chatId: 'c1', expiresInSeconds: 86400, usageLimit: custom!('250000'), title: '' }))
})

test('G15C-2 the form offers «직접 입력» and then a number field', () => {
  const box = readFileSync('src/renderer/src/boxes/group-invite-box.tsx', 'utf8')
  assert.match(box, /<option value=\{-1\}>\{tr\('직접 입력'\)\}<\/option>/)
  assert.match(box, /\{customUsage && <input type="number" min=\{1\} max=\{groupInviteUsageMax\} step=\{1\} value=\{usage\} aria-label=\{tr\('들어올 수 있는 사람 수'\)\} onChange=\{event => setUsage\(groupInviteCustomUsage\(event\.target\.value\)\)\} \/>\}/)
  for (const file of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${file}.json`, 'utf8')) as Record<string, string>
    for (const key of ['직접 입력', '들어올 수 있는 사람 수']) assert.ok(table[key], `${file}: ${key}`)
  }
})
