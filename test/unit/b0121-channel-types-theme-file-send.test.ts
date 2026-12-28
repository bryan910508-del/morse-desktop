import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { Attachments } from '../../src/renderer/src/history/message'
import { localChatMessage } from '../../src/renderer/src/history/local-media'
import type { LocalOutgoing } from '../../src/shared/delivery'

const words = (language: string) => JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>

// #490 (contracts/490-channel-two-types.md 1 · 2, user 12-21 «권장대로해라»): a channel is public or private, as Telegram has two
// kinds (ChannelVisibilityController.swift:764-765). A channel written as 'invite' keeps its document and reads as private.
test('#490: no «초대» kind of channel is offered or named; an old one reads as private and stays as it is written', () => {
  const box = readFileSync('src/renderer/src/channels/channel-access-box.tsx', 'utf8'), section = readFileSync('src/renderer/src/channels/channel-section.tsx', 'utf8')
  assert.match(box, /const types = \{ public: tr\('공개', \[\], 'type'\), private: tr\('비공개', \[\], 'type'\) \}/)
  assert.match(box, /<Choices name="access-type" options=\{types\} value=\{shownType\(next\.type\)\}/, 'an old one is the private choice, already chosen: only a press on the other one changes it')
  assert.match(box, /const shownType = \(type: ChannelAccessSettings\['type'\]\): keyof typeof types => type === 'invite' \? 'private' : type/)
  assert.match(box, /return \[types\[shownType\(value\.type\)\],/)
  assert.match(box, /\{next\.type !== 'public' && <p className="box-note channel-access-note">\{tr\('초대 링크를 받은 사람만 구독할 수 있어요'\)\}<\/p>\}/)
  assert.match(section, /invite: tr\('비공개 채널'\)/)
  // The document's own word is still read and kept: older apps write it.
  assert.match(readFileSync('src/shared/channel-access-edit.ts', 'utf8'), /\['public', 'private', 'invite'\]\.some/)
  for (const language of ['en', 'ru', 'ja']) assert.equal(words(language)['초대 전용 채널'], undefined, language)
  assert.deepEqual(['en', 'ru', 'ja'].map(language => words(language)['초대 링크를 받은 사람만 구독할 수 있어요']),
    ['Only people with an invite link can join', 'Вступить можно только по ссылке-приглашению', '招待リンクを受け取った人だけが参加できます'])
})

// #491 (user 12-21: «내가 클래식으로 안 했는데 «지금 모습» 이라고 표시된 건 버그다»): the words go; the order and the chosen ring stay.
test('#491: «클래식» stays first and carries no «지금 모습»', () => {
  const picker = readFileSync('src/renderer/src/settings/chat-theme-picker.tsx', 'utf8')
  assert.doesNotMatch(picker, /지금 모습|chat-theme-caption/)
  assert.doesNotMatch(readFileSync('src/renderer/src/styles/info.css', 'utf8'), /지금 모습|chat-theme-caption/)
  for (const language of ['en', 'ru', 'ja']) assert.equal(words(language)['지금 모습'], undefined, language)
  assert.match(readFileSync('src/shared/chat-theme-choices.ts', 'utf8'), /chatThemeOrder[^=]*= \[\s*'classic'/)
  assert.match(picker, /aria-pressed=\{chosen === id\}/)
})

// #496 (user 12-21): a file on its way up fills its ring with a ✕ in the middle and says «what has gone / all of it» under its
// name, as one coming down already does — tdesktop: the radial's historyFileThumbCancel and FormatDownloadText(offset, size)
// for an upload as for a download (history_view_document.cpp:972 · :1755 · :1775).
const item = (extra: Partial<LocalOutgoing>): LocalOutgoing => ({ id: 'm1', chatId: 'c1', sequence: 1, text: '', createdAt: 1790121600000, state: 'uploading', reason: '', busy: true, retryable: false,
  media: { kind: 'file', parts: [{ index: 0, name: 'a.pdf', size: 5 * 1024 * 1024 }], caption: '', metadata: {} } as unknown as LocalOutgoing['media'], ...extra } as LocalOutgoing)
const draw = (local: { progress: number | null; going: boolean; cancel?(): void }) => renderToStaticMarkup(createElement(Attachments, { accountUid: 'me', chatId: 'c1', message: localChatMessage(item({}), 'me'), own: true, onOpen: () => {}, local }))

test('#496: a file going up says how much has gone, and its press stops it', () => {
  const half = draw({ progress: .5, going: true, cancel: () => {} })
  assert.match(half, /<small>2\.5 MB \/ 5\.0 MB<\/small>/)
  assert.match(half, /<button type="button" class="file-message sending" aria-label="a\.pdf · 업로드 취소">/, 'not disabled: the press is the cancel')
  assert.match(half, /lucide-x[^"]*file-message-stop/)
  assert.match(draw({ progress: null, going: true, cancel: () => {} }), /<small>0 KB \/ 5\.0 MB<\/small>/, 'nothing has gone yet')
})

test('#496: with nothing to stop it stays as it was', () => {
  const still = draw({ progress: null, going: false })
  assert.match(still, /disabled=""/); assert.match(still, /<small>보내는 중<\/small>/); assert.doesNotMatch(still, /file-message-stop/)
  assert.doesNotMatch(draw({ progress: .5, going: true }), /file-message-stop/)
})
