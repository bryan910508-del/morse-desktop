import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { classifyLink, schemeLinkTarget } from '../../src/shared/text-links'
import { stickerPackLinkURL, stickerPackShareText, validStickerSetId } from '../../src/shared/sticker-pack-link'
import { contentReportCategories, reportRequest, type ReportTarget } from '../../src/shared/reports'
import { reportFields } from '../../src/main/api/account-tools'
import { setLanguage, tr } from '../../src/shared/i18n'

// Review 11-23 11:24 (handoff/deep-queue-1123-day.md «Desktop» 3; contracts/sticker-pack-link.md §2 · §5 · §7): a sticker
// pack is shared as Telegram's addstickers link, keyed in stage 1 by the pack's id — https://talky-a38c3.web.app/
// addstickers/<setId> and morse:// (talky://) addstickers/<setId> — and opens the pack sheet inside the app, as tdesktop
// opens tg://addstickers?set= (core/local_url_handlers.cpp:2025-2026) and copies the set's link from its box
// (boxes/sticker_set_box.cpp:827-830). Another maker's name is not shown (§7-2); a stranger's pack can be reported (§7-3).

const id = 'AbCdEfGhIjKlMnOpQr12'

test('the link is the pack\'s id under /addstickers/ on Morse\'s web host; only a pack id makes one', () => {
  assert.ok(validStickerSetId(id))
  assert.equal(stickerPackLinkURL(id), `https://talky-a38c3.web.app/addstickers/${id}`)
  for (const bad of ['', 'short', `${id}x`, 'AbCdEfGhIjKlMnOpQr1_', 'AbCdEfGhIjKlMnOpQr1/', 'ÄbCdEfGhIjKlMnOpQr12', 42, null]) {
    assert.equal(validStickerSetId(bad), false, String(bad))
  }
  assert.throws(() => stickerPackLinkURL('nope'))
  // The share text: the link first, then the pack's title (review 11-23 13:4x, iOS MorseStickerCopy.shareText 1ad3faf0).
  assert.equal(stickerPackShareText('고양이', id), `https://talky-a38c3.web.app/addstickers/${id}\n[고양이] 스티커팩`)
})

// Review 11-23 13:4x (reports/ios/2026-11-23-sticker-pack-link.md §4): the share words and the not-found line are iOS's
// bytes in ko · en · ru — the link leads, since a link card draws the first link and a title is the maker's own words
// (Telegram sends the link alone); a pack the link names that is not there is iOS's linkPackNotFound.
test('the share words and a missing pack read as iOS writes them, in each language', () => {
  const link = `https://talky-a38c3.web.app/addstickers/${id}`
  const said = { ko: `${link}\n[고양이] 스티커팩`, en: `${link}\nSticker pack [고양이]`, ru: `${link}\nНабор стикеров [고양이]` } as const
  const missing = { ko: '스티커팩을 찾을 수 없어요.', en: 'Sticker pack not found.', ru: 'Набор стикеров не найден.' } as const
  try {
    for (const lang of ['ko', 'en', 'ru'] as const) {
      setLanguage(lang)
      assert.equal(stickerPackShareText('고양이', id), said[lang], lang)
      assert.equal(tr('스티커팩을 찾을 수 없어요.'), missing[lang], lang)
      assert.throws(() => stickerPackLinkURL('nope'), { message: missing[lang] })
      // Review 11-23 20:2x ①: «링크 복사» is iOS's copyLink in every Desktop screen that has it.
      assert.equal(tr('링크 복사'), { ko: '링크 복사', en: 'Copy Link', ru: 'Копировать ссылку' }[lang], lang)
    }
  } finally { setLanguage('ko') }
  // The words a pack link opens to when the pack is gone are that line (main sticker-packs.ts, the by-id read).
  assert.match(readFileSync('src/main/accounts/sticker-packs.ts', 'utf8'), /status: 'none', pack: null, highlighted: null, installed: false, busy: false, message: tr\('스티커팩을 찾을 수 없어요\.'\)/)
  // The old title-first line is gone from the dictionaries.
  for (const file of ['en', 'ru']) assert.equal(readFileSync(`src/shared/i18n/${file}.json`, 'utf8').includes('스티커팩을 공유했어요'), false, file)
})

test('a pack link in a message, or in Morse\'s own schemes, is the pack — anything near it is not', () => {
  assert.deepEqual(classifyLink(`https://talky-a38c3.web.app/addstickers/${id}`), { kind: 'stickerSet', url: `https://talky-a38c3.web.app/addstickers/${id}`, setId: id })
  for (const scheme of ['morse', 'talky']) {
    assert.equal(schemeLinkTarget(`${scheme}://addstickers/${id}`), `https://talky-a38c3.web.app/addstickers/${id}`)
    assert.deepEqual(classifyLink(`${scheme}://addstickers/${id}`), { kind: 'stickerSet', url: `https://talky-a38c3.web.app/addstickers/${id}`, setId: id })
  }
  // Review 11-23 20:5x (S2): tdesktop takes the key, then `?` or the end — (\?|$) on the raw address
  // (core/local_url_handlers.cpp:2025 @42f8a36d4, TryConvertUrlToLocal :1980 strips no fragment): a query, and anything after
  // it, is ignored and the pack opens; a fragment straight after the key, or a slash, is no pack link.
  for (const tail of ['?x=1', '?', '?x=1#a', '?#a']) {
    assert.deepEqual(classifyLink(`https://talky-a38c3.web.app/addstickers/${id}${tail}`), { kind: 'stickerSet', url: `https://talky-a38c3.web.app/addstickers/${id}`, setId: id }, tail)
  }
  for (const near of [`https://talky-a38c3.web.app/addstickers/${id}#a`, `https://talky-a38c3.web.app/addstickers/${id}#a?x`,
    `https://talky-a38c3.web.app/addstickers/${id}/`, `https://talky-a38c3.web.app/addstickers//${id}`, `https://talky-a38c3.web.app/x/../addstickers/${id}`, `https://talky-a38c3.web.app/addstickers/${id}/more`, 'https://talky-a38c3.web.app/addstickers/short', `https://example.com/addstickers/${id}`,
    `http://talky-a38c3.web.app/addstickers/${id}`]) {
    assert.equal(classifyLink(near).kind, 'external', near)
  }
  assert.equal(schemeLinkTarget('morse://addstickers/short'), null)
  assert.equal(schemeLinkTarget(`morse://addstickers/${id}/x`), null)
  assert.equal(schemeLinkTarget(`morse://addstickers/${id}?set=1`), null)
})

test('a stranger\'s pack is reported as itself (type stickerSet), with the content reasons, in the fields the rule takes', () => {
  const request = reportRequest({ target: { type: 'stickerSet', targetId: id }, category: 'copyright', extra: '' })
  assert.deepEqual(request.target, { type: 'stickerSet', targetId: id } satisfies ReportTarget)
  assert.deepEqual(contentReportCategories.map(item => item.id), ['spam', 'hate', 'scam', 'adult', 'violence', 'copyright', 'other'], 'GroupReportCategory, as the rule')
  assert.throws(() => reportRequest({ target: { type: 'stickerSet', targetId: id }, category: 'impersonation', extra: '' }), 'a person\'s reasons are not a pack\'s')
  const fields = reportFields('me', { ...request, extra: '설명' }, 1_800_000_000_000)
  assert.deepEqual(Object.keys(fields).sort(), ['category', 'createdAt', 'extra', 'reporterId', 'targetId', 'type'], 'isValidReport stickerSet hasOnly (server f25c7329)')
  assert.deepEqual(fields.type, { stringValue: 'stickerSet' })
})

const sheet = readFileSync('src/renderer/src/history/sticker-pack-sheet.tsx', 'utf8')
const links = readFileSync('src/renderer/src/app/links.ts', 'utf8')
const main = readFileSync('src/main/index.ts', 'utf8')

test('a pack link opens the pack sheet in the app, for the chat on screen; a link waits for sign-in and the lock as the others', () => {
  assert.match(links, /if \(target\.kind === 'stickerSet'\) return showStickerPackSheetById\(accountUid, target\.setId, [^)]*\)/)
  assert.match(links, /ui\(\)\.chatId/)
  // The scheme link is held in main and taken by the window only with an account and no lock (main.tsx takeOpenLink).
  const window = readFileSync('src/renderer/src/main.tsx', 'utf8')
  assert.match(window, /event\.type === 'open-link' && desktop\.value\?\.activeAccountUid && !desktop\.value\.appLock\.locked\) takeOpenLink\(\)/)
})

test('the sheet: every pack\'s more menu shares and copies its link (as the channel\'s, through main); a stranger\'s pack is reported; no maker\'s name', () => {
  assert.match(sheet, /actions=\{more\}/)
  assert.match(sheet, /const more = [^\n]*aria-label=\{tr\('더 보기', \[\], 'menu'\)\}/)
  assert.match(sheet, /<EllipsisVertical size=\{18\} \/><\/button>/)
  assert.match(sheet, /label: tr\('공유 문구 복사'\)/)
  assert.match(sheet, /label: tr\('링크 복사'\)/)
  assert.match(sheet, /window\.morse\.copyStickerPackLink\(accountUid, pack\.id, kind\)/)
  assert.match(sheet, /label: tr\('공유 문구 복사'\), [^\n]*onSelect: \(\) => copy\('text'\)/)
  assert.match(sheet, /label: tr\('링크 복사'\), [^\n]*onSelect: \(\) => copy\('link'\)/)
  assert.match(sheet, /!owner \? \{ label: tr\('신고'\), [^\n]*showReportBox\(accountUid, \{ type: 'stickerSet', targetId: pack\.id \}/)
  assert.doesNotMatch(sheet, /ownerName/, 'another maker\'s name is not shown (§7-2)')
  // Main copies the link of the pack the sheet shows, as it copies a channel's link of the channel it lists.
  assert.match(main, /handle\('copy-sticker-pack-link', \(uid, setId, kind\) => \{/)
  assert.match(main, /clipboard\.writeText\(accounts\.requireActive\(identifier\(uid\)\)\.stickerPackLink\(identifier\(setId\), kind === 'link' \? 'link' : 'text'\)\)/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), packs = readFileSync('src/main/accounts/sticker-packs.ts', 'utf8')
  assert.match(session, /const pack = this\.stickerPacks\.shownPack\(setId\)\s*\n\s*return kind === 'link' \? stickerPackLinkURL\(pack\.id\) : stickerPackShareText\(pack\.title, pack\.id\)/)
  assert.match(packs, /if \(!pack \|\| pack\.id !== setId\) throw/, 'only the pack the sheet shows')
})

// Review 11-23 11:4x (O-a): a pack link pressed inside an inquiry room opens a sheet that sends into that room, as
// Telegram's set box sends into the chat it was opened from and a 1:1 inquiry room takes stickers (B246). The room's
// place (StickerSheetPlace, channel-inquiry-panel.tsx) goes with the link; a chat's link keeps the chat on screen.
test('a pack link pressed in an inquiry room sends into that room; in a chat, into the chat', () => {
  assert.match(links, /export async function openLink\(accountUid: string, url: string, place: StickerSheetTarget \| null = null, skipConfirmation = false\): Promise<void>/)
  assert.match(links, /if \(target\.kind === 'stickerSet'\) return showStickerPackSheetById\(accountUid, target\.setId, place \?\? \(ui\(\)\.chatId \? \{ kind: 'chat', chatId: ui\(\)\.chatId! \} : null\)\)/)
  const text = readFileSync('src/renderer/src/history/linked-text.tsx', 'utf8')
  assert.equal(text.match(/const place = useContext\(StickerSheetPlace\)/g)?.length, 2, 'the text\'s links and its link card')
  assert.match(text, /void openLink\(accountUid, target, place, event\.metaKey \|\| event\.ctrlKey\)/)
  assert.match(text, /void openLink\(accountUid, url, place\)/)
  const panel = readFileSync('src/renderer/src/channels/channel-inquiry-panel.tsx', 'utf8')
  assert.match(panel, /<StickerSheetPlace\.Provider value=\{sheetPlace\}>/, 'the room provides its place to what it draws')
})
