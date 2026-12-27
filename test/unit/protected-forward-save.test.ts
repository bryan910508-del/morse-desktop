import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { canForwardMessage } from '../../src/shared/forward'
import { selectionActions, selectionMenuRows } from '../../src/shared/message-selection'
import type { ChatMessage } from '../../src/shared/model'

// Backlog #80 follow-up (review 11-28 05:0x 1): the value that leaves a discussion group of a channel that is not public out
// of screenshots and keeps its words from being copied also keeps its messages from being forwarded and its media from being
// saved, as tdesktop's one !allowsForwarding() does — the forward rows follow PeerData::allowsForwarding
// (data/data_peer.cpp:1739-1748; HistoryItem::allowsForward), and hasCopyMediaRestriction (history_inner_widget.cpp:3917-3919)
// takes «Save image» · «Copy image» · «Save GIF» · «Save as» away (:3075 · :3113 · :3125 · :3641) while «Show in folder»
// (:3120) and a sticker's «Add to favorites» (:3637) stay. Android blocks the forwards the same way (MessageDeletion.kt:38-39).

const text = (id: string, extra: Partial<ChatMessage> = {}) => ({ id, chatId: 'c', senderId: 'me', kind: 'text', text: `${id} 글`, position: { seconds: 1, nanoseconds: 0, id },
  serverConfirmed: true, readEligible: true, encrypted: false, system: false, version: '1:0', reactions: [], ...extra }) as unknown as ChatMessage

test('one value: a protected room forwards nothing; an open room (a public channel’s discussion) forwards as before', () => {
  assert.equal(canForwardMessage(text('a')), true)
  assert.equal(canForwardMessage(text('a'), false), true)
  assert.equal(canForwardMessage(text('a'), true), false)
  assert.deepEqual(selectionMenuRows(selectionActions([text('a'), text('b')], () => true, true)), ['copy', 'forward', 'delete', 'clear'])
  assert.deepEqual(selectionMenuRows(selectionActions([text('a'), text('b')], () => true, false)), ['delete', 'clear'])
  const forward = readFileSync('src/shared/forward.ts', 'utf8')
  assert.match(forward, /export const canForwardMessage = \(message: ChatMessage, roomProtected = false\): boolean => !roomProtected && \(canForwardText\(message\) \|\| canForwardMedia\(message\)\)/)
})

test('the session decides it once: the list’s mark, the menu’s «전달» check, a forward draft read again, and saving', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /private roomContentProtected\(dialog: DialogSummary\): boolean \{/)
  assert.match(session, /const contentProtected = this\.roomContentProtected\(dialog\)/)
  assert.match(session, /forward: !this\.locked && !dialog\.summary\.service && canForwardMessage\(message, this\.roomContentProtected\(dialog\.summary\)\)/)
  assert.match(session, /!message\.serverConfirmed \|\| !canForwardMessage\(message, this\.roomContentProtected\(dialog\.summary\)\)\) return null/)
  assert.match(session, /new MediaSession\(credentials, \(chatId, request\) => this\.mediaResourceFor\(chatId, request\) \?\? this\.mediaResourceNow\(chatId, request\),\n\s+\(requestId, loaded, total\) => \{ if \(!this\.closed\) events\.mediaProgress\(requestId, loaded, total\) \},\n\s+chatId => \{ const dialog = this\.index\.get\(chatId\)\?\.summary; return !dialog \|\| !this\.roomContentProtected\(dialog\) \}\)/)
  const media = readFileSync('src/main/media/media-session.ts', 'utf8')
  assert.match(media, /private readonly savable: \(chatId: string\) => boolean = \(\) => true\) \{\}/)
  assert.match(media, /if \(!this\.savable\(owner\.chatId\)\) throw new MediaFailure\(tr\('이 대화의 미디어는 저장할 수 없습니다\.'\)\)/)
  const en = JSON.parse(readFileSync('src/shared/i18n/en.json', 'utf8')) as Record<string, string>
  assert.ok(en['이 대화의 미디어는 저장할 수 없습니다.'])
})

// Decide-86 F1 (review 12-16 08:4x; iOS file.protectedNotOpened): «폴더에서 보기» goes as well — a file shown there could be copied.
test('the discussion group’s menu and viewer: no «전달», «저장», «이미지 복사» or «폴더에서 보기»; sticker favourites stay', () => {
  const history = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(history, /canForwardMessage\(message, copyProtected\) \? \{ label: tr\('전달'\)/)
  assert.match(history, /savable && (?:!downloading && )?!copyProtected && message\.kind !== 'sticker' \? \{ label: message\.kind === 'voice' \? tr\('파일로 저장'\) : tr\('저장'\)/)
  assert.match(history, /savable\?\.kind === 'image' && !copyProtected \? \{ label: tr\('이미지 복사'\)/)
  assert.match(history, /savable && !copyProtected \? showInFolderItem\(accountUid, chatId, message, savable\.index\) : null/)
  assert.match(history, /message\.kind === 'sticker' && savable \? \(favourite\?\.favourite/)
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /\{!copyProtected && <button className="media-viewer-button" aria-label=\{tr\('저장'\)\}/)
  assert.match(viewer, /\{!copyProtected && <button className="button primary" disabled=\{saving\} onClick=\{\(\) => \{ void save\(\) \}\}>\{tr\('저장'\)\}<\/button>\}/)
  assert.match(viewer, /if \(!ready \|\| saving \|\| copyProtected\) return/)
})
