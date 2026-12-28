import { historyReadable } from '../network/firestore-values'
import { serverNow } from '../network/server-clock'
import type { ChatMessage, MessagePosition, Preferences } from '../../shared/model'
import type { NotificationHint } from '../../shared/notifications'
import { readCovers, readCursor } from '../../shared/read-receipts'
import { postCovered } from '../../shared/unread-entry'
import { callIsNews } from '../../shared/call-line'
import { alerting, notificationAlerts } from '../../shared/notification-alerts'
import type { NotificationCommand } from '../storage/notification-protocol'
import type { FirestoreReader } from '../network/firestore-rpc'
import { decodeMessage, documents, expiry, stringField, unlessBeforeMyLine, type FirestoreDocument, type ReadDialog } from '../network/firestore-values'
import { tr } from '../../shared/i18n'
import { notifyView, type NotifyView } from '../../shared/notify-view'
import { messageListPreview } from '../../shared/chat-list-preview'
import { eventLine } from '../../shared/event-date'
import { channelNotice, type ChannelNotice } from '../accounts/channel-notification-info'
import { watchMessages } from '../accounts/held-messages'
import { cutWhole, nameInLine } from '../../shared/cut-whole'

// picture (P2 gaps #6): the chat's picture as this account holds it, only where the words show.
export interface NotificationContent { chatId: string; title: string; body: string; silent: boolean; picture?: { bytes: Buffer; mime: string } }
// Backlog #56 (tdesktop notifications_manager_mac_un.mm:303-342): what a shown notification offers beside its click — a
// reply written in it, and «읽음으로 표시». The platform draws them where it can (macOS).
export interface NotificationActions { reply?(text: string): void; read?(): void }
// tdesktop Manager::getNotificationOptions (window/notifications_manager.cpp:1095-1106): neither where the notification hides
// the message's words (no preview, the app locked) nor on this account's own message; no reply where the room takes no
// text, nor for a channel's post (peer->isBroadcast()).
export function notificationActions(facts: { detailed: boolean; own: boolean; writable: boolean; channelPost: boolean }): { reply: boolean; read: boolean } {
  const read = facts.detailed && !facts.own
  return { reply: read && facts.writable && !facts.channelPost, read }
}
export interface NotificationHost {
  preferences(): Preferences
  locked(): boolean
  // F-RT-004 (tdesktop System and Manager::getNotificationOptions, window/notifications_manager.cpp:1084-1088): what
  // drops a chat's notification — the app closing, the computer asleep — apart from what only hides its words, the app's
  // own lock (passcodeLocked → hideEverything). A screen locked by the system or a person away from the computer neither
  // drops nor hides it: the system's notification centre keeps it. Without them `locked` drops, as before.
  dropped?(): boolean
  hidden?(): boolean
  foreground(chatId: string): boolean
  // Decide-86b N4: a discussion chat whose channel screen is open and read — its post cards are on view.
  channelOnView?(chatId: string): boolean
  // The window is in front and being used (iOS «앱 사용 중»).
  appActive(): boolean
  show(content: NotificationContent, click: () => void, dismiss: () => void, actions?: NotificationActions): (() => void) | null
  // Backlog #56: whether the chat takes a text from this account; a reply written in its notification, and «읽음».
  canReply?(chatId: string): boolean
  // readTo: the newest of the chat's notifications the reply took away (1-21 review ⑥).
  // Review 11-30 18:0x ④: it settles once the words are queued, or refuses — a refusal is told (replyFailed).
  reply?(chatId: string, message: { id: string; position: MessagePosition; categoryId?: string }, text: string, readTo: MessagePosition): Promise<void>
  read?(chatId: string, position: MessagePosition): void
  // P2 gaps #6: the picture this account already holds for the chat (tdesktop: the history peer's userpic), or null.
  picture?(chatId: string): Promise<{ bytes: Buffer; mime: string } | null>
  // B378 ②: flash the taskbar button or bounce the Dock icon once for a new message (the shell skips a window in front).
  alert?(): void
  // F-MB-003: messageId when the notice is this account's own message — tdesktop opens exactly it (item->out(),
  // window/notifications_manager.cpp:1343-1346); otherwise the chat opens at its first unread.
  open(chatId: string, messageId?: string): void
  // P2 gaps-36 ② (review 21:3x; notifications_manager.cpp:1342-1346 · :1366): a channel post's notice opens the channel itself, at its
  // first unread — not the discussion chat its card came through.
  openChannel?(channelId: string): void
  report(message: string): void
  // rh-3: why a shown notification was taken back (tap-check.log) — a reason code, never the chat or the message.
  withdrawn?(reason: string): void
}
// Who asked to look at the shown notifications again: the chat list's rebuild (a read on another device lands here),
// the window coming into use, a chat opened, the preferences, or a reconnect.
export type ResumeCause = 'list' | 'focus' | 'history' | 'preferences' | 'lock' | 'other'
interface Context { ready: boolean; reader: FirestoreReader | null; dialogs: Map<string, ReadDialog> }
interface Pending extends NotificationHint { at: number }
// What a shown notification says, so that only a change to it counts as an edit: the message's document also changes when
// it is marked delivered or read, gets a reaction, or the server finishes sending a scheduled one, and none of those make
// the words shown out of date (tdesktop takes a notification back only with its message, history.cpp:742).
interface Displayed { chatId: string; doc: FirestoreDocument; position: MessagePosition; shown: string; title: string; detailed: NotifyView; forwarded: number; close(): void; stop(): void; timer?: ReturnType<typeof setTimeout> }
// backlog #209 (tdesktop window/notifications_manager.cpp:847-910 · :926-944): forwarded messages of one sender in one chat, each
// within 2 s of the newest, wait together; a second with no more (kWaitingForAllGroupedDelay, :65), or another kind of message
// in the chat, shows them as one — the newest's notification, «{count} forwarded messages» (:1601-1611).
interface ForwardGroup { senderId: string; time: number; count: number; hint: Pending; doc: FirestoreDocument; message: ChatMessage; signal: AbortSignal; timer?: ReturnType<typeof setTimeout> }
const forwardGroupGap = 2000, forwardGroupWait = 1000
// The card keeps the post's first 180 characters, or the server's own words when the post has none.
export function channelPostNotice(doc: FirestoreDocument, fallbackTitle: string): { title: string; body: string } {
  const text = stringField(doc.fields, 'text', 1000).trim(), kind = stringField(doc.fields, 'mediaType', 32)
  const generic = text === '새 게시물' || text === '새 사진 게시물' || text === '새 영상 게시물'
  return { title: stringField(doc.fields, 'channelName', 512).trim() || fallbackTitle, body: postWords(generic ? '' : text, kind) }
}
export function postWords(text: string, kind: string): string {
  return text || (kind === 'image' ? tr('📷 새 사진 게시물') : kind === 'video' ? tr('🎬 새 영상 게시물') : tr('새 게시물이 올라왔어요'))
}
const clean = (value: string, max: number) => cutWhole(value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' '), max)
// The title and words of a message's notification: the chat (or the channel) over the message, or only that something came.
export function noticeText(message: ChatMessage, doc: FirestoreDocument, chatTitle: string, view: NotifyView, forwarded = 1): { title: string; body: string } {
  // onChannelPostCreated's push: the channel's name over the post's words, or a line for a photo or video post.
  const post = message.kind === 'channelPost' ? channelPostNotice(doc, chatTitle) : null
  const generic = post ? tr('새 게시물이 올라왔어요') : tr('새 메시지가 도착했습니다.')
  if (view === 'nothing') return { title: 'Morse', body: generic }
  // gaps-3 #4 (ShowName): the chat's (or channel's) name over tdesktop's lng_notification_preview line — no words, no sender.
  if (view === 'name') return { title: clean(post ? post.title : chatTitle, 80), body: generic }
  if (post) return { title: clean(post.title, 80), body: clean(post.body, 240) }
  // backlog #209: several forwarded at once say how many (lng_forward_messages), the sender before it as on one message.
  if (forwarded > 1) return { title: clean(chatTitle, 80), body: clean(`${message.senderName ? `${nameInLine(message.senderName)}: ` : ''}${tr('전달된 메시지 {0}개', [forwarded])}`, 240) }
  return { title: clean(chatTitle, 80), body: clean(`${message.senderName ? `${nameInLine(message.senderName)}: ` : ''}${messageWords(message)}`, 240) }
}
// A message's own words for a notice — P2 gaps-12 ★1: the chat list's line for it (messageListPreview: a poll's question, a file's
// name, an event's title, a contact), then its caption, as tdesktop builds both from the media's preview (data_media_types.cpp
// :2439-2445 · :1341-1342). A channel post keeps its own word (reaction notices); nothing to say is «메시지».
export function messageWords(message: ChatMessage): string {
  if (message.kind === 'text') return eventLine(message) ?? message.text
  if (message.kind === 'channelPost') return [tr('게시물', [], 'kind'), message.caption].filter(Boolean).join(' · ')
  return [messageListPreview(message) || tr('메시지'), message.caption].filter(Boolean).join(' · ')
}
export const cleanNotice = clean
// P2 gaps 11-27 #5: a shown notification is its message's own, as tdesktop's request identifier is the manager, the chat
// and the message (platform/mac/notifications_manager_mac_un.mm:431-435) — a chat's next message is a notification more.
const shownKey = (chatId: string, messageId: string): string => `${chatId}/${messageId}`

export class AccountNotifications {
  private closed = false
  private generation = new AbortController()
  private pending = new Map<string, Pending>()
  private recent = new Set<string>()
  private displayed = new Map<string, Displayed>()
  private groups = new Map<string, ForwardGroup>()
  // This account's own messages known to have been sent at the time set for them (sentLater).
  private readonly later = new Set<string>()
  private task: Promise<void> | null = null
  private wake?: ReturnType<typeof setTimeout>
  constructor(private readonly uid: string, private readonly ownerSignal: AbortSignal,
    private readonly context: () => Context, private readonly host: NotificationHost,
    private readonly claim: (command: NotificationCommand) => Promise<boolean>,
    // B545: this account's reaction notices, which go with its notifications (resume, reads, pause, close).
    private readonly reactions?: { resume(cause: ResumeCause): void; observed(chatId: string, position: MessagePosition): void; pause(): void; close(): void }) {}

  private dropped(): boolean { return this.host.dropped ? this.host.dropped() : this.host.locked() }
  receive(hint: NotificationHint): void {
    if (this.closed || this.ownerSignal.aborted || this.dropped() || !alerting(this.host.preferences())) return
    const key = `${hint.chatId}/${hint.id}`
    if (this.recent.has(key)) return
    this.recent.add(key)
    if (this.recent.size > 4096) this.recent.delete(this.recent.values().next().value!)
    if (this.pending.size >= 256) { this.host.report(tr('수신 알림이 많아 일부 표시를 생략했습니다. 대화 목록에서 확인해 주세요.')); return }
    this.pending.set(key, { ...hint, at: Date.now() }); this.kick()
  }
  private active(signal: AbortSignal): boolean {
    return !this.closed && !signal.aborted && !this.ownerSignal.aborted && this.context().ready &&
      !this.dropped() && alerting(this.host.preferences())
  }
  private message(doc: FirestoreDocument, chatId: string, suppressForeground = true): ChatMessage | null {
    const verdict = this.judge(doc, chatId, suppressForeground)
    return typeof verdict === 'string' ? null : verdict
  }
  // The message, or the reason it is not to be shown (rh-3: the reason goes into tap-check.log when a shown one is taken back).
  private judge(doc: FirestoreDocument, chatId: string, suppressForeground: boolean): ChatMessage | string {
    const dialog = this.context().dialogs.get(chatId)
    if (!dialog) return 'no-dialog'
    if (dialog.summary.kind === 'secret') return 'secret'
    if (!dialog.summary.participantUids.includes(this.uid)) return 'not-participant'
    const message = decodeMessage(doc, dialog)
    // F-RT-004: this account's own message the server sent at the time set for it is announced to its sender, even in a muted
    // chat and read or not (tdesktop computeSkipState showForMuted = item->out() && item->isFromScheduled(),
    // window/notifications_manager.cpp:348-350).
    const reminder = Boolean(message && message.senderId === this.uid && this.later.has(shownKey(chatId, message.id)))
    if (dialog.summary.muted && !reminder) return 'muted'
    // A channel post arrives as the server's «channelPost» card in the channel's discussion chat.
    const channelPost = Boolean(message && message.kind === 'channelPost' && message.system && dialog.summary.discussion)
    // MorsePushPreferences: 1:1, group and channel notifications apart, and none while the app is in use when that is off.
    const preferences = this.host.preferences()
    if (channelPost ? !preferences.notifyChannel : dialog.summary.kind === 'group' ? !preferences.notifyGroup : !preferences.notifyPersonal) return 'kind-off'
    if (!preferences.inAppNotifications && this.host.appActive()) return 'in-app-off'
    if (!message || (message.senderId === this.uid && !reminder) || message.encrypted || (message.system && !channelPost && !message.memberService) || !message.readEligible || message.kind === 'unsupported') return 'not-notifiable'
    // #420: a call this account answered or declined, or one that failed, is no news (the server counts it read).
    if (message.kind === 'call' && !callIsNews(message.call)) return 'call-not-missed'
    // P2 gaps-82 N1 (data_histories.cpp:276; iOS AppState.swift:7939-7945): a channel post read in the channel is read here too.
    if (!reminder && (readCovers(dialog.summary.readPositions[this.uid], readCursor(message.position)) || postCovered(message, dialog.summary.postReadMark))) return 'read-position'
    if (suppressForeground && (this.host.foreground(chatId) || (channelPost && this.host.channelOnView?.(chatId) === true))) return 'foreground'
    return message
  }
  private kick(): void {
    for (const [key, item] of this.pending) if (Date.now() - item.at > 60000) this.pending.delete(key)
    if (this.task || this.wake || !this.pending.size || !this.active(this.generation.signal)) return
    // Unknown chats wait for the account's next consistent dialog snapshot.
    if (![...this.pending.values()].some(item => Boolean(this.context().dialogs.get(item.chatId) && historyReadable(this.context().dialogs.get(item.chatId)!)))) return
    // A short collection window coalesces bursts into the same bounded drain.
    this.wake = setTimeout(() => {
      this.wake = undefined
      const signal = AbortSignal.any([this.generation.signal, this.ownerSignal])
      const task = this.drain(signal).catch(() => {
        if (this.active(signal)) this.host.report(tr('알림을 확인하지 못했습니다. 대화 목록에서 확인해 주세요.'))
      }); this.task = task
      void task.finally(() => { if (this.task === task) this.task = null; this.kick() })
    }, 400)
  }
  private async drain(signal: AbortSignal): Promise<void> {
    while (this.active(signal)) {
      for (const [key, item] of this.pending) if (Date.now() - item.at > 60000) this.pending.delete(key)
      const batch = [...this.pending].filter(([, item]) => Boolean(this.context().dialogs.get(item.chatId) && historyReadable(this.context().dialogs.get(item.chatId)!))).slice(0, 4)
      if (!batch.length) return
      for (const [key] of batch) this.pending.delete(key)
      const results = await Promise.allSettled(batch.map(([, item]) => this.confirm(item, signal)))
      if (this.active(signal) && results.some(result => result.status === 'rejected')) this.host.report(tr('일부 알림의 저장 메시지를 확인하지 못했습니다. 대화 목록에서 확인해 주세요.'))
    }
  }
  // #816: a channel's own «조용히 받기» and «알림 끄기» (users/{uid}/subscriptions/{channelId}.notificationMode), which the server keeps for
  // the phones. Read once for the post about to be announced, as tdesktop asks for a thread's settings it does not hold
  // (computeSkipState → notifySettings->request, window/notifications_manager.cpp:365-371): the channel list, which has them too, is
  // listened to only while channels are on screen. Not read in time, the post is announced as before.
  private async channelNotice(message: ChatMessage, reader: FirestoreReader, signal: AbortSignal): Promise<ChannelNotice> {
    const channelId = message.kind === 'channelPost' && message.system ? message.channelPost?.channelId : undefined
    if (!channelId || channelId.includes('/')) return 'on'
    try { return channelNotice(await reader.getDocument(`${documents}/users/${this.uid}/subscriptions/${channelId}`, AbortSignal.any([signal, AbortSignal.timeout(5000)]))) }
    catch { return 'on' }
  }
  // #962: that a message was sent at a time set before is its sender's own to know: the server's answer to what waited (users/{uid}/deferredOutcomes/
  // {kind}_{messageId}, which that account alone may read, written with the message) says so, not the message, which everyone in the room reads.
  // Asked only of one that would be shown if it is. «messageExists» is one that had been sent before its time came.
  private async sentLater(doc: FirestoreDocument, hint: Pending, reader: FirestoreReader, signal: AbortSignal): Promise<boolean> {
    const key = shownKey(hint.chatId, hint.id)
    let sent = false
    this.later.add(key)
    try {
      if (!this.message(doc, hint.chatId)) return false
      const answers = await Promise.all((['scheduled', 'online'] as const).map(kind => reader.getDocument(`${documents}/users/${this.uid}/deferredOutcomes/${kind}_${hint.id}`, signal)))
      return sent = answers.some(answer => answer !== null && stringField(answer.fields, 'state', 16) === 'sent' && stringField(answer.fields, 'reason', 64) === 'accepted')
    } finally { if (!sent) this.later.delete(key) }
  }
  private async confirm(hint: Pending, signal: AbortSignal): Promise<void> {
    const reader = this.context().reader
    const candidateDialog = this.context().dialogs.get(hint.chatId)
    if (!reader || !this.active(signal) || !candidateDialog || !historyReadable(candidateDialog)) return
    const name = `${documents}/chats/${hint.chatId}/messages/${hint.id}`
    const rows = await unlessBeforeMyLine(candidateDialog, reader.query(`${documents}/chats/${hint.chatId}`, { from: [{ collectionId: 'messages' }],
      where: { fieldFilter: { field: { fieldPath: '__name__' }, op: 'EQUAL', value: { referenceValue: name } } }, limit: { value: 1 } }, signal), [])
    // #906: this account's own sent at its time may be kept for it alone (held-messages.ts), and is announced as any other.
    const doc = rows.length ? rows[0]! : candidateDialog.held?.get(hint.id)
    if (!this.active(signal) || Date.now() - hint.at > 60000 || rows.length > 1 || !doc || doc.name !== name) return
    if (stringField(doc.fields, 'senderId', 160) === this.uid && !await this.sentLater(doc, hint, reader, signal)) return
    const sent = this.message(doc, hint.chatId)
    if (!sent || !sent.version) return
    const channel = await this.channelNotice(sent, reader, signal)
    if (channel === 'off' || !this.active(signal)) return
    // A quiet channel's post alerts as one sent silently does.
    const message: ChatMessage = channel === 'silent' ? { ...sent, silent: true } : sent
    if (!await this.claim({ kind: 'notification-claim', chatId: hint.chatId, messageId: hint.id }) || !this.active(signal)) return
    // Re-evaluate reads, expiry, privacy and owner state after the storage await.
    if (!this.message(doc, hint.chatId)) return
    if (message.forward) { this.group(hint, doc, message, signal); return }
    this.showGroup(hint.chatId)
    await this.present(hint, doc, message, signal)
  }
  // backlog #209: a forwarded message joins its chat's group when it is the same sender's within 2 s of the newest; another
  // starts a new one, the old shown first.
  private group(hint: Pending, doc: FirestoreDocument, message: ChatMessage, signal: AbortSignal): void {
    const time = message.position.seconds * 1000 + Math.floor(message.position.nanoseconds / 1e6), open = this.groups.get(hint.chatId)
    let group: ForwardGroup
    if (open && open.senderId === message.senderId && Math.abs(time - open.time) < forwardGroupGap) {
      group = open; clearTimeout(group.timer); group.count++
      if (time >= group.time) Object.assign(group, { time, hint, doc, message, signal })
    } else {
      this.showGroup(hint.chatId)
      group = { senderId: message.senderId, time, count: 1, hint, doc, message, signal }
      this.groups.set(hint.chatId, group)
    }
    group.timer = setTimeout(() => { if (this.groups.get(hint.chatId) === group) this.showGroup(hint.chatId) }, forwardGroupWait)
  }
  private showGroup(chatId: string): void {
    const group = this.groups.get(chatId)
    if (!group) return
    this.groups.delete(chatId); clearTimeout(group.timer)
    void this.present(group.hint, group.doc, group.message, group.signal, group.count).catch(() => {
      if (this.active(group.signal)) this.host.report(tr('알림을 확인하지 못했습니다. 대화 목록에서 확인해 주세요.'))
    })
  }
  private async present(hint: Pending, doc: FirestoreDocument, message: ChatMessage, signal: AbortSignal, forwarded = 1): Promise<void> {
    // Looked at again: a forwarded group waited up to a second.
    const reader = this.context().reader
    if (!reader || !this.active(signal) || !this.message(doc, hint.chatId)) return
    const name = `${documents}/chats/${hint.chatId}/messages/${hint.id}`
    const key = shownKey(hint.chatId, hint.id)
    if (this.displayed.has(key)) return
    // B378 ②: the flash goes by its own switch, before the toast and whether or not one shows.
    const alerts = notificationAlerts(this.host.preferences())
    // Review 06:0x D1: a silent message alerts with neither sound (below) nor flash — tdesktop keeps it out of _whenAlerts
    // (notifications_manager.cpp:458-461), which alone flashes (:750-763) and plays (:764-781); its toast still shows.
    if (alerts.flash && message.silent !== true) this.host.alert?.()
    if (!alerts.show) return
    const view = notifyView(this.host.preferences(), this.host.hidden?.() === true)
    // P2 gaps #6: the chat's picture where the name shows (tdesktop leaves it out with hideNameAndPhoto, mac_un.mm:406) —
    // with the name alone too (gaps-3 #4: hideNameAndPhoto is past ShowName only).
    let picture: { bytes: Buffer; mime: string } | null = null
    if (view !== 'nothing' && this.host.picture) {
      picture = await this.host.picture(hint.chatId).catch(() => null)
      // Looked at again after the picture's read, as after the claim above.
      if (!this.active(signal) || this.displayed.has(key) || !this.message(doc, hint.chatId) || this.host.hidden?.()) return
    }
    if (this.displayed.size >= 12) this.remove(this.displayed.keys().next().value!, 'overflow')
    const title = this.context().dialogs.get(hint.chatId)!.summary.title
    const text = noticeText(message, doc, title, view, forwarded)
    // A notice naming its chat is withdrawn when the app locks, as one with its words is (resume below).
    const entry: Displayed = { chatId: hint.chatId, doc, position: message.position, shown: `${text.title}\n${text.body}`, title, detailed: view, forwarded, close: () => {}, stop: () => {} }
    this.displayed.set(key, entry)
    // Backlog #56: a reply and «읽음» are checked as the click is — the same notification, this account still open, its
    // message still one to notify of.
    const current = (): boolean => this.displayed.get(key) === entry && this.active(signal) && Boolean(this.message(entry.doc, hint.chatId, false))
    // The reply and «읽음» go with the words, as tdesktop's hideMarkAsRead / hideReplyButton follow hideMessageText
    // (notifications_manager.cpp:1099-1103): the name alone has neither.
    const actions = notificationActions({ detailed: view === 'preview', own: message.senderId === this.uid, writable: this.host.canReply?.(hint.chatId) === true, channelPost: message.kind === 'channelPost' })
    const target = { id: message.id, position: message.position, ...(message.categoryId ? { categoryId: message.categoryId } : {}) }
    // gaps-3 #10: a chat whose own sound is off notifies without it (tdesktop NotifySettings sound none).
    const close = this.host.show({ chatId: hint.chatId, title: text.title, body: text.body, silent: message.silent === true || !this.host.preferences().notificationSound || this.context().dialogs.get(hint.chatId)?.summary.soundOff === true, ...(picture ? { picture } : {}) },
    // Opened from it, replied to or read from it: the chat's notifications go together, as tdesktop's
    // notificationActivated clears the history's (window/notifications_manager.cpp:1350-1358) and a reply reads it to its end.
    () => {
      if (!current()) return
      this.removeChat(hint.chatId, 'clicked')
      const postChannel = message.kind === 'channelPost' && message.system ? message.channelPost?.channelId : undefined
      if (postChannel && this.host.openChannel) this.host.openChannel(postChannel)
      else this.host.open(hint.chatId, message.senderId === this.uid ? message.id : undefined)
    }, () => { if (this.displayed.get(key) === entry) this.remove(key, 'system-closed') }, {
      ...(actions.reply && this.host.reply ? { reply: (words: string) => {
        if (!words.trim()) return
        if (!current()) { this.replyFailed(hint.chatId, title); return }
        const readTo = this.newestShown(hint.chatId, message.position); this.removeChat(hint.chatId, 'replied')
        void this.host.reply!(hint.chatId, target, words, readTo).catch(() => this.replyFailed(hint.chatId, title))
      } } : {}),
      ...(actions.read && this.host.read ? { read: () => { if (!current()) return; const readTo = this.newestShown(hint.chatId, message.position); this.removeChat(hint.chatId, 'read'); this.host.read!(hint.chatId, readTo) } } : {})
    })
    if (!close || this.displayed.get(key) !== entry) { close?.(); this.remove(key, 'not-shown'); return }
    entry.close = close
    // Only displayed notifications own document subscriptions; history loading
    // never creates candidates. Deletion, and an edit that changes what it says, withdraw an outdated preview.
    const next = (doc: FirestoreDocument | undefined): ChatMessage | string => {
      if (!doc) return 'gone'
      const verdict = this.judge(doc, hint.chatId, true)
      if (typeof verdict === 'string') return verdict
      // What the message says now against what it said when shown, both with the names known now: under the lock the contacts' own names are not,
      // and that is no edit.
      const says = (message: ChatMessage, of: FirestoreDocument): string => { const text = noticeText(message, of, entry.title, entry.detailed, entry.forwarded); return `${text.title}\n${text.body}` }
      const before = decodeMessage(entry.doc, this.context().dialogs.get(hint.chatId)!)
      return says(verdict, doc) !== (before ? says(before, entry.doc) : entry.shown) ? 'edited' : verdict
    }
    entry.stop = watchMessages(reader, this.context().dialogs.get(hint.chatId)!, [name], signal, {
      snapshot: rows => {
        if (this.displayed.get(key) !== entry) return
        try {
          const verdict = next(rows.get(name))
          if (typeof verdict === 'string') this.remove(key, `watch:${verdict}`)
          else entry.doc = rows.get(name)!
        } catch { this.remove(key, 'watch:error') }
      }, state: state => {
        // backlog #310 (review 22:3x; notifications_manager.cpp:588-633): listening again keeps the banner — the watch resumes
        // from its token, and a message gone or edited meanwhile takes it with the snapshot that tells so; a watch failed for
        // good (error) can tell nothing more and takes it.
        if (state === 'error' && this.displayed.get(key) === entry) this.remove(key, 'watch:error')
      }
    }, 1)
    if (this.displayed.get(key) !== entry) { entry.stop(); return }
    // P2 gaps-36 ① (review 21:3x; tdesktop notifications_manager.cpp:588-633 clearFromHistory · clearFromItem, no timer): a banner
    // stays until its message is read, deleted or edited (the watch above, removeChat) — and, auto-deleted, until it expires.
    const expires = expiry(doc)
    if (expires !== null) entry.timer = setTimeout(() => { if (this.displayed.get(key) === entry) this.remove(key, 'expired') }, Math.min(2_147_483_647, Math.max(1, expires - serverNow())))
  }
  // One notification — its message edited or gone (tdesktop clearFromItem), its time up, or closed by the system.
  private remove(key: string, reason: string): void {
    const item = this.displayed.get(key)
    if (!item) return
    this.displayed.delete(key); clearTimeout(item.timer); item.stop(); item.close()
    this.host.withdrawn?.(reason)
  }
  // 1-21 review ⑥: «읽음» or a reply takes all of a chat's notifications away, so the chat is read to the newest of them —
  // tdesktop reads the history to its end (notificationReplied → sendMessage → readInbox, apiwrap.cpp:3950); none of the
  // messages whose notifications went is left unread.
  private newestShown(chatId: string, from: MessagePosition): MessagePosition {
    let newest = from
    for (const item of this.displayed.values()) if (item.chatId === chatId && !readCovers(readCursor(newest), readCursor(item.position))) newest = item.position
    return newest
  }
  // All of a chat's (tdesktop clearFromHistory); `upTo` keeps those after a read position.
  // Review 11-30 18:0x ④ (Android C2 shape): tdesktop's notificationReplied always hands the words to sendMessage, so they
  // stand in the chat, sent or failed (window/notifications_manager.cpp:1417-1458). A reply this account could not queue
  // — its line not ready, the chat no longer writable, the app locked, the notification out of date — is not dropped
  // without a word: a notification says so and opens the chat. Its words are not repeated in it.
  private replyFailed(chatId: string, title: string): void {
    if (this.host.dropped?.() ?? this.host.locked()) return
    this.host.show({ chatId, title: this.host.hidden?.() ? 'Morse' : title, body: tr('답장을 보내지 못했어요. 대화에서 다시 보내 주세요.'), silent: true }, () => this.host.open(chatId), () => {})
  }
  private removeChat(chatId: string, reason: string, upTo?: MessagePosition): void {
    for (const [key, item] of [...this.displayed]) {
      if (item.chatId === chatId && (!upTo || readCovers(readCursor(upTo), readCursor(item.position)))) this.remove(key, reason)
    }
  }
  resume(cause: ResumeCause = 'other'): void {
    // #744: a computer going to sleep takes none back; they are looked at when it wakes.
    const asleep = !this.closed && !this.ownerSignal.aborted && this.dropped()
    for (const [key, entry] of [...this.displayed]) {
      try {
        // A shown notification goes with the notifications themselves, even while the flash keeps messages looked at.
        if ((!asleep && !this.active(this.generation.signal)) || !notificationAlerts(this.host.preferences()).show) { this.remove(key, `resume:${cause}:inactive`); continue }
        // The app locked after it was shown: its words go with it.
        if (entry.detailed !== 'nothing' && this.host.hidden?.()) { this.remove(key, `resume:${cause}:hidden`); continue }
        if (asleep) continue
        const verdict = this.judge(entry.doc, entry.chatId, true)
        if (typeof verdict === 'string') this.remove(key, `resume:${cause}:${verdict}`)
      } catch { this.remove(key, `resume:${cause}:error`) }
    }
    this.reactions?.resume(cause)
    this.kick()
  }
  observed(chatId: string, position: MessagePosition): void {
    this.removeChat(chatId, 'read-here', position)
    this.reactions?.observed(chatId, position)
  }
  pause(): void {
    this.generation.abort(); this.generation = new AbortController(); clearTimeout(this.wake); this.wake = undefined
    for (const group of this.groups.values()) clearTimeout(group.timer)
    this.groups.clear()
    this.pending.clear(); for (const key of [...this.displayed.keys()]) this.remove(key, 'paused')
    this.reactions?.pause()
  }
  // P2 gaps-36 #1 (notifications_manager.cpp:1333-1340 system()->clearAll()): every banner shown is taken away; listening goes on.
  clearShown(): void { for (const key of [...this.displayed.keys()]) this.remove(key, 'cleared') }
  async close(): Promise<void> { this.closed = true; this.pause(); this.reactions?.close(); await this.task; this.recent.clear() }
}
