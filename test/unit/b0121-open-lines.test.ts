import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as dialogSearch from '../../src/shared/dialog-search'
import { chatListDraft } from '../../src/shared/chat-list-preview'

// The open lines a person feels, brought forward to 1-21 (review 12-20 19:4x; reports/desktop/2026-12-20-open-lines-user-felt.md). Each test is the one its
// fix came with on the after-March lines; the commit it comes from stands before it.

// 49d34586
// P2 gaps-63 = gaps-59 P2 (review «58 D1 다음»): a picture with text on the clipboard (Word, a web page) opened the files box
// and the text went nowhere — closing the box lost it. The text goes into the field at the caret first, so the box starts
// with it as the caption and gives it back to the field if closed unsent (takeComposerText); tdesktop keeps the text
// (history_widget.cpp:645-648 · :8023-8034, the exact rule in lib_ui UNVERIFIED).
test('G63-P2 a pasted picture with text keeps the text: in the field, the caption of the box, and back if closed unsent', async () => {
  const { readFileSync } = await import('node:fs')
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /event\.preventDefault\(\)\n\s*\/\/ P2 gaps-63 P2[^\n]*\n\s*const pastedText = textBesideFiles\(event\.clipboardData\?\.getData\('text\/plain'\) \?\? '', [^\n]*\n\s*if \(pastedText\) insertEmoji\(pastedText\)\n\s*void pasteFiles\(accountUid, chatId, files\.slice\(0, maxPhotoSelection\)/)
})

// 460128de
// ② (review 01:0x): a voice listened to for 10 minutes was closed and lost with a toast — the capture's grant (reserved 120 s ·
// preview 600 s, voice-captures.ts) ends then. The grant stays as it is; before it ends the recording goes the «보관» way the save
// button takes (writeVoiceDraft), so the preview closes and the recording stays in the chat's kept voice. tdesktop keeps no voice
// draft (no VoiceDraft in its sources), so Morse's own kept-voice path is the shape. Closing at the end stays as the last resort.
test('G41-2 a preview reaching its grant\'s end is kept, not lost: saved the «보관» way shortly before, closed only if that could not be', () => {
  const record = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  assert.match(record, /const saveRef = useRef\(save\); saveRef\.current = save/)
  assert.match(record, /const keep = setTimeout\(\(\) => \{ void saveRef\.current\(\) \}, Math\.max\(0, preview\.capture\.expiresAt - Date\.now\(\) - keepBeforeMs\)\)/)
  assert.match(record, /return \(\) => \{ clearTimeout\(keep\); clearTimeout\(timer\) \}/)
  assert.match(record, /const keepBeforeMs = 15_000/)
})

// 03760243
// Decide-86 F1 (review 12-16 08:4x; gaps-84 F1): a file received in a protected chat was written out as itself and handed to the
// system's program, and «Finder에서 보기» showed it — copied from there, the viewer's «저장» block meant nothing. iOS opens no
// such file outside the app and says «이 대화에서는 이 형식의 파일을 열 수 없어요» (MorseChatUIKitNativeMediaBubbleRow.swift
// :3183-3189, Translations file.protectedNotOpened). Now main refuses to write it out or show it, and the menus leave «폴더에서
// 보기» out. (iOS's in-app viewer for documents waits for its own plan: Chromium's PDF viewer saves and prints.)
test('D86-F1 a protected chat\'s file is neither opened outside nor shown in its folder', () => {
  const files = readFileSync('src/main/media/opened-files.ts', 'utf8')
  assert.match(files, /private readonly openable: \(chatId: string\) => boolean = \(\) => true,/)
  assert.match(files, /async open\(chatId: string, request: MediaRequest\): Promise<OpenOutcome> \{\n\s+this\.requireOpenable\(chatId\)\n\s+const file = await this\.write/)
  assert.match(files, /async show\(chatId: string, request: MediaRequest\): Promise<void> \{\n\s+this\.requireOpenable\(chatId\)\n/)
  assert.match(files, /private requireOpenable\(chatId: string\): void \{\n\s+if \(!this\.openable\(chatId\)\) throw new MediaFailure\(tr\('이 대화에서는 이 형식의 파일을 열 수 없어요'\)\)\n\s+\}/)
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /events\.files,\n\s+chatId => \{ const dialog = this\.index\.get\(chatId\)\?\.summary; return !dialog \|\| !this\.roomContentProtected\(dialog\) \},/)
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /savable && !copyProtected \? showInFolderItem\(accountUid, chatId, message, savable\.index\) : null,/)
  const shared = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(shared, /copyProtected \? null : showInFolderItem\(accountUid, chatId, message, part\.index, file\?\.state === 'ready'\)/)
  for (const language of ['en', 'ru', 'ja']) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${language}.json`, 'utf8')) as Record<string, string>
    assert.ok(table['이 대화에서는 이 형식의 파일을 열 수 없어요'], language)
  }
})

// d1e3bdd1
// P2 gaps-77 E4: an event message deleted (for everyone or for me) or its send cancelled still rang its reminder — the only way
// a reminder went was ringing or growing old. iOS cancels it in all of these (cancelChatEventReminder: ChatRoomView.swift:1685 ·
// MorseChatRoomSendPipeline.swift:392 · MorseMessageMutationJournal.swift:182). A reminder's id is its message's (event-box.tsx).
test('G77-E4 deleting an event message, or cancelling its send, cancels its reminder', async () => {
  const { EventReminders } = await import('../../src/main/accounts/event-reminders')
  const commands: { kind: string; id?: string }[] = []
  const shown: string[] = []
  const reminders = new EventReminders((async (command: { kind: string; id?: string }) => { commands.push(command); return command.kind === 'event-reminders' ? [] : undefined }) as never,
    { locked: () => false, show: content => { shown.push(content.chatId); return () => {} }, open: () => {} })
  await reminders.add({ id: 'm1', chatId: 'c1', title: '회의', eventStart: Date.now() + 60_000, fireAt: Date.now() + 50 })
  reminders.cancel(['m1'])
  await new Promise(resolve => setTimeout(resolve, 120))
  assert.deepEqual(shown, [], 'cancelled, it does not ring')
  assert.ok(commands.some(command => command.kind === 'event-reminder-remove' && command.id === 'm1'), 'and is forgotten')
  reminders.close()
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(request\.kind === 'delete'\) this\.eventReminders\?\.cancel\(\[request\.messageId\]\)/)
  assert.match(session, /await this\.hiddenMessages\.hide\(chatId, messageIds\)\n\s+this\.eventReminders\?\.cancel\(messageIds\)/)
  const deferred = session.slice(session.indexOf('  async cancelDeferred('))
  assert.match(deferred.slice(0, 1500), /this\.eventReminders\?\.cancel\(\[messageId\]\)/)
})

// 3c6e4f90
// P2 gaps-77 E5: a reminder waits on one timer, which stands still while the Mac sleeps — after waking it rang as late as the
// sleep was long, however long. tdesktop sets its timers again on waking (core/application.cpp:1063-1067 base::Timer::Adjust);
// iOS's system rings at the time. Now waking sets every reminder again from the clock: one now due rings, one long past (over
// the 10 minutes a reminder missed while Morse was closed is still shown) is forgotten as that one is.
test('G77-E5 waking sets the reminders again from the clock', async () => {
  const { EventReminders } = await import('../../src/main/accounts/event-reminders')
  const shown: string[] = []
  const reminders = new EventReminders((async (command: { kind: string }) => command.kind === 'event-reminders' ? [] : undefined) as never,
    { locked: () => false, show: content => { shown.push(content.chatId); return () => {} }, open: () => {} })
  const realNow = Date.now
  try {
    await reminders.add({ id: 'm1', chatId: 'c1', title: '회의', eventStart: realNow() + 3_600_000, fireAt: realNow() + 3_000_000 })
    const woke = realNow() + 3_000_500
    Date.now = () => woke
    reminders.resume()
    await new Promise(resolve => setTimeout(resolve, 30))
    assert.deepEqual(shown, ['c1'], 'due on waking, it rings at once')
  } finally { Date.now = realNow; reminders.close() }
  const index = readFileSync('src/main/index.ts', 'utf8')
  assert.match(index, /systemSuspended = false; refreshScreenLock\(\); updateScreenProtection\(\); windowState\.recover\(\); authentication\.resume\(\); updatePresence\(\)\n\s+for \(const session of accounts\.all\) session\.resumeReminders\(\)/)
})

// 3f566713
// #1: with the app locked a notification («Morse / 새 메시지») pressed did nothing — no window, the others left. tdesktop,
// locked by its passcode, brings the window to its lock screen and takes every notification away (notifications_manager.cpp:
// 1333-1340 showFromTray · setInnerFocus · system()->clearAll()). Nothing of the chat is opened behind the lock.
test('G36-1 locked, a notification pressed brings the window to its lock screen and takes every notification away', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  const locked = /if \(screenLocked && shutdown === 'running'\) \{ showWindow\(\); for \(const session of accounts\.all\) session\.clearNotifications\(\); return \}/g
  assert.equal((index.match(locked) ?? []).length, 3, 'a chat\'s, an inquiry room\'s and a channel\'s')
  assert.match(readFileSync('src/main/accounts/session.ts', 'utf8'), /clearNotifications\(\): void \{ this\.notifications\.clearShown\(\); this\.inquiryNotifications\.clearShown\(\); this\.channelNewPosts\.clearShown\(\) \}/)
  assert.match(readFileSync('src/main/messaging/notifications.ts', 'utf8'), /clearShown\(\): void \{ for \(const key of \[\.\.\.this\.displayed\.keys\(\)\]\) this\.remove\(key, 'cleared'\) \}/)
  assert.match(readFileSync('src/main/accounts/inquiry-notifications.ts', 'utf8'), /clearShown\(\): void \{ for \(const id of \[\.\.\.this\.shown\.keys\(\)\]\) this\.withdraw\(id\) \}/)
})

// e8ad79db
// P2 gaps-36 decisions (review 21:3x; reports/desktop/2026-12-14-p2-gaps-36.md «정할 것»).

// ①: a banner shown was taken away by itself after an hour. tdesktop takes one away only when its message is read, deleted or
// edited (notifications_manager.cpp clearFromItem · clearFromHistory · clearIncomingFromHistory — no timer). A message that
// expires by auto-delete still goes when it does (its deletion).
test('G36B-1 a shown banner stays until its message is read, deleted, edited or expires — no hour', () => {
  const notifications = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.doesNotMatch(notifications, /Math\.min\(60 \* 60 \* 1000/, 'no hour')
  assert.match(notifications, /const expires = expiry\(doc\)\s*if \(expires !== null\) entry\.timer = setTimeout\(\(\) => \{ if \(this\.displayed\.get\(key\) === entry\) this\.remove\(key, 'expired'\) \}, Math\.min\(2_147_483_647, Math\.max\(1, expires - serverNow\(\)\)\)\)/)
})

// 3f5cdbe9
// P2 gaps-84 P3: offline, «나에게만 고정» — kept on this device only — was refused with «대화를 다시 선택해 주세요.». iOS keeps it
// at once (ChatRoomView+MessageLoader.swift:1268-1318 toggleBookmark, no network). Only pinning for everyone waits for the
// connection now.
test('G84-P3 pinning for me works offline', () => {
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /if \(this\.closed \|\| this\.locked \|\| \(request\.scope === 'all' && \(this\.connection !== 'ready' \|\| !reader\)\) \|\| !history \|\| history\.dialog\.summary\.id !== chatId \|\| history\.dialog\.summary\.kind === 'secret'\) throw new Error\(tr\('대화를 다시 선택해 주세요\.'\)\)/)
  assert.match(session, /try \{ await reader!\.setPinnedForAll\(/)
})

// 7c9057a1
// P2 gaps-41 (reports/desktop/2026-12-14-p2-gaps-41.md) @ tdesktop 7.2.8.

// C1: the contacts box, the peer picker and the channel forward box found a contact by the name shown only — not by their own
// name nor their Morse ID, as the chat list does since gaps-2 ⑥ (peerSearchWords). tdesktop indexes a user by name, nameOrPhone and
// username alike (data/data_peer.cpp:1081-1103 fillNames).
test('G41-C1 a contact is found by the name shown, their own name or their Morse ID, in every box that lists contacts', () => {
  const matches = (dialogSearch as unknown as { contactMatches?: (contact: { displayName: string; originalName?: string; userId?: string; idShown?: boolean }, query: string) => boolean }).contactMatches
  assert.equal(typeof matches, 'function', 'dialog-search.ts contactMatches')
  const contact = { displayName: '엄마', originalName: '김영희', userId: 'younghee', idShown: true }
  for (const query of ['엄마', '김영', 'young', '@young', '']) assert.equal(matches!(contact, query), true, query)
  assert.equal(matches!(contact, '철수'), false)
  for (const file of ['src/renderer/src/boxes/contacts-box.tsx', 'src/renderer/src/boxes/peer-picker.tsx', 'src/renderer/src/boxes/channel-forward-box.tsx']) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(source, /searchFold\((?:item|contact)\.displayName\)\.includes\(searchFold\(query\)\)/, file)
    assert.match(source, /contactMatches\((?:item|contact), query\)/, file)
  }
})

// F2: several files in the box were titled «파일 보내기». tdesktop titles the box with how many (boxes/send_files_box.cpp:2404-2418
// lng_send_files_selected); the line «파일 {0}개» is the app's already.
test('G41-F2 several files in the send box are titled with how many', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /draft\.kind === 'file' \? items\.length > 1 \? tr\('파일 \{0\}개', \[items\.length\]\) : tr\('파일 보내기'\)/)
})

// V3: the recording's time had a comma before its tenths whatever the language («0:05,3»). tdesktop writes the locale's decimal point
// (history/view/controls/history_view_voice_record_bar.cpp:139-145 QLocale().decimalPoint()).
test('G41-V3 the recording\'s tenths follow the locale\'s decimal point', () => {
  const record = readFileSync('src/renderer/src/history/voice-record.tsx', 'utf8')
  assert.doesNotMatch(record, /padStart\(2, '0'\)\},\{Math\.floor/)
  assert.match(record, /const decimalPoint = new Intl\.NumberFormat\(\)\.formatToParts\(1\.5\)\.find\(part => part\.type === 'decimal'\)\?\.value \?\? '\.'/)
})

// 38e03372
// P2 gaps-69 B2-B4 (the files box, tdesktop boxes/send_files_box.cpp): B2 a click outside the box does not close it (:890
// setCloseByOutsideClick(false)); B3 Enter in the caption follows «Enter로 보내기» (:2074-2075); B4 the caption takes the focus when the
// box opens (:2556-2562). B1 (the caption back on close) is in since 1-07; B5 · B6 wait for the tiles of the after-March lines.
test('G69-B2-B4 the files box: no outside click, Enter by the setting, the caption focused', () => {
  const box = readFileSync('src/renderer/src/boxes/send-files-box.tsx', 'utf8')
  assert.match(box, /\}, keepOnOutsideClick: true\n\s+\}\)/)
  assert.match(box, /if \(sendsOnEnter\(event\.nativeEvent, platform, enterToSend\)\) \{ event\.preventDefault\(\); send\(\) \}/)
  assert.match(box, /<textarea rows=\{2\} maxLength=\{3000\} value=\{caption\} disabled=\{busy\} placeholder=\{tr\('설명 추가'\)\} data-autofocus/)
  assert.match(box, /<button className="button flat" data-autofocus=\{draft\.kind === 'file' \? true : undefined\}/)
  const ui = readFileSync('src/renderer/src/app/ui.ts', 'utf8'), layers = readFileSync('src/renderer/src/ui/layers.tsx', 'utf8')
  assert.match(ui, /keepOnOutsideClick: options\.keepOnOutsideClick/)
  assert.match(layers, /onMouseDown=\{event => \{ if \(top && dismissible && event\.target === event\.currentTarget && !\(typeof keepOnOutsideClick === 'function' \? keepOnOutsideClick\(\) : keepOnOutsideClick\)\) onDismiss\(\) \}\}/)
})

// 8d9151a6
// P2 gaps-13 ★1 (reports/desktop/2026-12-06-p2-gaps-13.md, overnight «더») @42f8a36d4: «typing» goes out only while the person types —
// tdesktop sends it on a text change from the keyboard (TextUpdateEvent::SendTyping), never while a message is edited (!_editMsgId),
// history_widget.cpp:2291-2306. Opening a chat with a draft (the field takes focus, ui.ts) told the other side someone was typing.
test('G13A-1 a key changes the field: typing for a few seconds; a draft opening or an edit: none', () => {
  const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
  assert.match(compose, /const \[keying, setKeying\] = useState\(false\), keyingTimer = useRef<ReturnType<typeof setTimeout> \| undefined>\(undefined\)/)
  assert.match(compose, /function change\(next: string\): void \{\n\s*if \(editing\) \{ setEditText\(next\); keepEdit\(editing, next\); return \}\n\s*setKeying\(true\); clearTimeout\(keyingTimer\.current\); keyingTimer\.current = setTimeout\(\(\) => setKeying\(false\), typingIdleMs\)\n\s*write\(next\)/)
  assert.match(compose, /useTypingReport\(accountUid, chatId, focused && loaded && !editing && keying && value\.trim\(\) !== '', value\)/)
  assert.match(compose, /useEffect\(\(\) => \(\) => clearTimeout\(keyingTimer\.current\), \[\]\)/)
  assert.match(readFileSync('src/renderer/src/app/typing.ts', 'utf8'), /export const typingIdleMs = 6000/)
})

// 3cd61dc7
// ②: a channel post's notification (the server's «channelPost» card in the channel's discussion chat) opened that discussion
// chat. tdesktop opens a channel's notification in the channel at its first unread — never exactly the post, never elsewhere
// (notifications_manager.cpp:1342-1346 openExactlyMessage needs !isBroadcast · :1366 ShowAtUnreadMsgId).
test('G36B-2 a channel post\'s notification opens the channel, not its discussion chat', () => {
  const notifications = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.match(notifications, /openChannel\?\(channelId: string\): void/)
  assert.match(notifications, /const postChannel = message\.kind === 'channelPost' && message\.system \? message\.channelPost\?\.channelId : undefined/)
  assert.match(notifications, /if \(postChannel && this\.host\.openChannel\) this\.host\.openChannel\(postChannel\)\s*else this\.host\.open\(hint\.chatId, message\.senderId === this\.uid \? message\.id : undefined\)/)
  assert.match(readFileSync('src/main/index.ts', 'utf8'), /openChannel: channelId => openNotificationChannel\(uid, channelId\)/)
})

// e29f0f4c
// P2 gaps-82 N1: a channel post read in the channel — here or on another device (the room's channel post read mark) — still rang
// as a notice: whether to show one looked at the discussion room's own read place only. tdesktop clears what is read
// (data_histories.cpp:276), iOS takes back the notices the mark covers (AppState.swift:7939-7945), and the server pushes no read
// post (index.js:1542). Now a post the mark covers is read (shared/unread-entry.ts postCovered), for a new notice and a shown one.
test('G82-N1 a channel post read in the channel is not announced', () => {
  const source = readFileSync('src/main/messaging/notifications.ts', 'utf8')
  assert.match(source, /if \(!reminder && \(readCovers\(dialog\.summary\.readPositions\[this\.uid\], readCursor\(message\.position\)\) \|\| postCovered\(message, dialog\.summary\.postReadMark\)\)\) return 'read-position'/)
  assert.match(source, /import \{ postCovered \} from '\.\.\/\.\.\/shared\/unread-entry'/)
})

// 5d191803
// P2 gaps-79 V2: «다른 언어로 텍스트 변환» that failed wiped the transcript already shown and put «오류가 발생했어요» in its place
// (and the menu went with it). iOS keeps the transcript it has (MorseVoiceTranscriptService.swift:334-336: a failure goes to
// failureCache, transcriptCache stays). Now a failed second writing-out keeps the first.
test('G79-V2 a failed writing-out again keeps the transcript shown', () => {
  const source = readFileSync('src/renderer/src/history/voice-transcripts.tsx', 'utf8')
  assert.match(source, /const kept = transcripts\.get\(key\)\?\.status === 'ok' \? transcripts\.get\(key\)! : null\n\s+const failed = \(status: Known\['status'\]\): void => \{ transcripts\.set\(key, kept \?\? \{ status, text: '' \}\) \}/)
  assert.match(source, /if \(result\.status === 'ok'\) transcripts\.set\(key, \{ status: 'ok', text: result\.text \}\); else failed\(result\.status\)\n\s+\} catch \{ failed\('failed'\) \}/)
})

// a24a4af3
// P2 gaps-83 D2: several messages deleted for everyone each said their own failure — a toast per message. iOS hands them over at
// once and says it once (ChatRoomView.swift:1709-1724); tdesktop sends one request. As the notice room already does here, several
// now fail quietly and one toast says so; one message keeps its own words.
test('G83-D2 several deleted for everyone say a failure once', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /if \(choice === 'everyone'\) \{\n\s+if \(messages\.length === 1\) \{ void deleteMessage\(accountUid, messages\[0\]!\); return \}\n\s+void Promise\.all\(messages\.map\(message => deleteMessage\(accountUid, message, true\)\)\)\.then\(done => \{ if \(done\.includes\(false\)\) controller\.toast\(tr\('메시지를 삭제하지 못했습니다\.'\), 'error'\) \}\)\n\s+return\n\s+\}/)
})

// 78577da3
// P2 gaps-54 (night queue «스스로», reports/desktop/2026-12-15-p2-gaps-54.md): drafts · the archive — S, no new words.

// D1: a draft of spaces and line breaks showed «작성 중: » over the last message; tdesktop does not count it as a draft
// (data/data_drafts.h:253-260 · data_drafts.cpp:74-80) — as this app's own hidden-chat check already trims (session.ts:2021).
test('G54-D1 a draft of nothing but spaces is no draft on the row', () => {
  assert.equal(chatListDraft({ kind: 'direct', draft: '   \n ' }, 0, false), '')
  assert.equal(chatListDraft({ kind: 'direct', draft: ' hi ' }, 0, false), ' hi ')
})

// A1: the archive left empty — its last chat taken out — stayed open with «아직 대화가 없습니다»; tdesktop closes it back to the
// list (window/window_session_controller.cpp:1652-1662).
test('G54-A1 the archive left empty closes back to the list', () => {
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.match(widget, /useEffect\(\(\) => \{ if \(archived && status === 'ready' && !query\.trim\(\) && !rows\.length && !hiddenStories\) controller\.setArchived\(false\) \}, \[archived, status, query, rows\.length, hiddenStories\]\)/)
})

// b7497c0c
// S3 (review 20:5x): the chosen messages were let go as the forward box opened, so a box closed without sending left nothing
// chosen. tdesktop lets them go in the box's success callback only (history_widget.cpp:10966-10978 → window_peer_menu.cpp:
// 3573-3574 · :3673-3674) — when the forward was made, a chat chosen for it or the sending done — never on cancel.
test('G35-S3 the chosen messages are let go once the forward is made, not when its box opens or is cancelled', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.doesNotMatch(widget, /showShareBox\(accountUid, (?:chosen|selected)\); setSelection\(null\)/)
  assert.match(widget, /showShareBox\(accountUid, chosen, undefined, \(\) => setSelection\(null\)\)/)
  assert.match(widget, /showShareBox\(accountUid, selected, undefined, \(\) => setSelection\(null\)\)/)
  const box = readFileSync('src/renderer/src/boxes/share-box.tsx', 'utf8')
  assert.match(box, /export function showShareBox\(accountUid: string, messages: ChatMessage\[\], origin: ShareOrigin = \{ kind: 'chat' \}, done\?: \(\) => void\): void/)
  assert.equal((box.match(/forwarded\(\)/g) ?? []).length, 3, 'the draft, the sending and the schedule each tell it')
  assert.doesNotMatch(box.slice(box.indexOf('const cancel = (): void => {'), box.indexOf('const cancel = (): void => {') + 200), /forwarded\(\)/, 'not on cancel')
})

// 17dafeec
// R2 (review 02:1x): a row's «읽음 / 읽지 않음으로 표시» changed the row at once, but the folder tabs' counts, the archive's badge and
// the «읽지 않음» tab waited for the server's copy. tdesktop changes the mark itself, so every count moves with it
// (data/data_histories.cpp:541 · :341-343). The counts read the row's shown unread (dialogFlags), the override included.
test('G40-R2 a row marked read or unread moves the folder counts, the unread tab and the archive badge at once', () => {
  const overrides = readFileSync('src/renderer/src/dialogs/dialog-overrides.ts', 'utf8')
  assert.match(overrides, /export function shownUnreadCount\(accountUid: string, dialog: DialogSummary\): number \{ const flags = dialogFlags\(accountUid, dialog\); return Math\.max\(flags\.unread, flags\.marked \? 1 : 0\) \}/)
  const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8')
  assert.doesNotMatch(widget, /effectiveUnreadCount\(/, 'every count reads what the row shows')
  assert.match(widget, /if \(folder === 'unread'\) return shownUnreadCount\(accountUid, dialog\) > 0/)
  assert.match(widget, /const archive = useMemo\(\(\) => archiveLine\(listed, channelRows, rowState, hiddenStories, dialog => shownUnreadCount\(accountUid, dialog\)\), \[listed, channelRows, rowState, hiddenStories, accountUid, overridesVersion\]\)/)
  assert.match(widget, /\}, \[withChannels, foldered, overridesVersion\]\)/)
  assert.match(readFileSync('src/renderer/src/dialogs/archive-placement.ts', 'utf8'), /hiddenStories: number, unreadOf: \(dialog: DialogSummary\) => number = effectiveUnreadCount\): ArchiveLine \| null/)
})

// 30e032d3, its own part only (the Esc order and the menu's order stay on the after-March lines)
// P2 gaps-39 2-1: «답장» chosen while editing ended the edit and dropped its words unasked. tdesktop keeps the edit and puts the reply into
// the draft behind it, shown once the edit is done (history_widget.cpp:10524-10535 — with _editMsgId, localDraft->reply only).
test('G39-2-1 a reply chosen while editing keeps the edit; the reply waits behind it', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  const start = widget.indexOf('const selectReply = useCallback('), body = widget.slice(start, start + 600)
  assert.ok(start > 0); assert.doesNotMatch(body, /setEditing\(null\)/)
})
