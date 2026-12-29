import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { canPinForAll } from '../../src/shared/pin-permission'

// #100 (review 11-29 04:1x, reports/server/2026-11-29-night.md 덧 6): in a group or a channel's discussion any member can pin
// or unpin «모두에게 고정», where Telegram leaves it to whoever may pin — tdesktop PeerData::canPinMessages
// (data/data_peer.cpp:683-695: a group's member unless restricted, a channel's creator or an admin with the right), TI
// canManagePin (ChatController.swift:8365-8389), a public group's members not (TA ChatUsersActivity.java:3671). Without it
// the bar's ✕ hides the pin on this device only (TI ChatControllerLoadDisplayNode.swift:3496-3538). Morse's four kinds of
// room as the server report §3 has them: a 1:1, a secret chat and a plain private group — a participant; a discussion —
// the channel's owner or an admin with canPinMessages; a public group (isPublic) — its creator only. Rules unchanged.

test('who pins for everyone: a 1:1 and a private group — anyone in it; a discussion — owner or pinning admin; a public group — its creator', () => {
  assert.equal(canPinForAll({ kind: 'direct' }, 'me'), true)
  assert.equal(canPinForAll({ kind: 'secret' }, 'me'), true)
  assert.equal(canPinForAll({ kind: 'group', createdBy: 'other' }, 'me'), true)
  assert.equal(canPinForAll({ kind: 'group', discussion: true, pins: true, createdBy: 'other' }, 'me'), true)
  assert.equal(canPinForAll({ kind: 'group', discussion: true, pins: false, createdBy: 'me' }, 'me'), false)
  assert.equal(canPinForAll({ kind: 'group', discussion: true }, 'me'), false)
  assert.equal(canPinForAll({ kind: 'group', publicGroup: true, createdBy: 'me' }, 'me'), true)
  assert.equal(canPinForAll({ kind: 'group', publicGroup: true, createdBy: 'other' }, 'me'), false)
  assert.equal(canPinForAll(null, 'me'), false)
})

test('main says which discussion this account pins in and which group is public', () => {
  const authority = readFileSync('src/main/accounts/channel-delete-authority.ts', 'utf8')
  assert.match(authority, /export function channelPinsMessages\(uid: string, channel: FirestoreDocument, admin: FirestoreDocument \| undefined\): boolean \{/)
  assert.match(authority, /mapField\(admin\.fields, 'permissions'\)\.canPinMessages\?\.booleanValue === true/)
  assert.match(readFileSync('src/main/accounts/channel-discussion-history.ts', 'utf8'), /dialog\.summary\.pins = channelPinsMessages\(this\.uid, channel, batch\.rows\.get\(`\$\{path\}\/admins\/\$\{this\.uid\}`\)\)/)
  assert.match(readFileSync('src/main/network/firestore-values.ts', 'utf8'), /\.\.\.\(kind === 'group' && boolField\(f, 'isPublic'\) \? \{ publicGroup: true \} : \{\}\),/)
})

test('without the right: no «모두에게 고정», no unpinning a pin for everyone, and the bar\'s ✕ hides it here only', () => {
  const bar = readFileSync('src/renderer/src/history/pinned-bar.tsx', 'utf8')
  assert.match(bar, /\{canPinAll && <button type="button" className="button primary block" onClick=\{\(\) => pin\('all'\)\}>\{tr\('모두에게 고정'\)\}<\/button>\}/)
  assert.match(bar, /if \(item\.forAll && canPinAll\) await trackWrite\(window\.morse\.pinMessage\(accountUid, \{ chatId, messageId, scope: 'all', pin: false \}\)\)/)
  assert.match(bar, /const hideHere = current\.forAll && !current\.forMe && !canPinAll/)
  assert.match(bar, /hidePinHere\(accountUid, chatId, current\.id\)/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /const canPinAll = !message\.alone && canPinForAll\(dialogRef\.current, accountUid\)/)
})
