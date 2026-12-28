import type { Preferences } from '../../shared/model'
import { notificationActions, type NotificationActions, type NotificationContent } from '../messaging/notifications'
import { tr } from '../../shared/i18n'
import { notifyView } from '../../shared/notify-view'
import { alerting, notificationAlerts } from '../../shared/notification-alerts'
import { cutWhole } from '../../shared/cut-whole'

// A room's new message reaches the other side as a push on iOS (MorsePushNotificationService). This window follows
// every room of the account itself (ChannelInquiryService listenToSubscriberInquiries / listenToAllOwnerInquiries),
// so it shows the banner a chat's message shows, from what the room document already says: its newest message, who
// sent it and whether this side has read it.
//
// Only what arrives while the window is running is announced. What was already waiting when the account opened is
// the unread badge's business, exactly as Data::Session does not re-announce history on connect.
// silent: the room's newest message was sent silently (the server's `lastMessageIsSilent`; a room without it rings).
export interface InquiryNotice { inquiryId: string; channelId: string; title: string; preview: string; at: number; unread: number; fromMe: boolean; silent?: boolean }
export interface InquiryNotificationHost {
  preferences(): Preferences
  locked(): boolean
  // F-RT-004, as a chat's (notifications.ts NotificationHost): dropped only while the app closes or the computer sleeps,
  // shown without its words under the app's own lock. Without them `locked` drops, as before.
  dropped?(): boolean
  hidden?(): boolean
  appActive(): boolean
  // The room whose messages are being read right now shows no banner, as an open chat shows none.
  foreground(inquiryId: string): boolean
  // Decide-73 Q7: a room, or an owner's channel folder, muted in the window's list announces nothing (as a muted chat).
  muted?(inquiryId: string, channelId: string): boolean
  show(content: NotificationContent, click: () => void, dismiss: () => void, actions?: NotificationActions): (() => void) | null
  // B378 ②: as a chat's message flashes the taskbar button or bounces the Dock icon (notifications.ts).
  alert?(): void
  open(channelId: string, inquiryId: string): void
  // Backlog #56 (review 11-27 13:1x ②): a reply written in the room's notification, and «읽음» — the room read to its end.
  reply?(inquiryId: string, text: string): Promise<unknown>
  read?(inquiryId: string): Promise<unknown>
}
const clean = (value: string, max: number): string => cutWhole(value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' '), max)
const maxShown = 8

export class InquiryNotifications {
  private readonly seen = new Map<string, number>()
  private readonly shown = new Map<string, { at: number; detailed: boolean; close(): void }>()
  private since = 0
  private known = false
  private closed = false
  constructor(private readonly host: InquiryNotificationHost, private readonly now: () => number = Date.now) {}
  private dropped(): boolean { return this.host.dropped ? this.host.dropped() : this.host.locked() }

  observe(rooms: InquiryNotice[]): void {
    if (this.closed) return
    const alive = new Set(rooms.map(room => room.inquiryId))
    for (const [id, entry] of this.shown) if (!alive.has(id)) { entry.close(); this.shown.delete(id) }
    for (const id of [...this.seen.keys()]) if (!alive.has(id)) this.seen.delete(id)
    // The first list of a run only records where each room stands.
    if (!this.known) {
      this.known = true; this.since = this.now()
      for (const room of rooms) this.seen.set(room.inquiryId, room.at)
      return
    }
    for (const room of rooms) {
      const before = this.seen.get(room.inquiryId)
      this.seen.set(room.inquiryId, room.at)
      // B556: a banner already shown goes when its room is read (here or on another device) or the room's newest message
      // went back — the message it told of was deleted, by either side or the auto-delete sweep, and the server set the
      // room's line to the one before (morse-message-projections refreshAfterDelete). tdesktop clears a notification
      // when its item is destroyed and when its history is read (history.cpp:741-743 clearFromItem · :2300
      // clearIncomingFromHistory); a chat's banner goes when its message document does (notifications.ts watch:gone).
      const shown = this.shown.get(room.inquiryId)
      if (shown && (room.unread <= 0 || room.at < shown.at)) this.withdraw(room.inquiryId)
      // Only a message that arrived while this window was watching: a room entering the list carries its history.
      if (!room.at || room.at <= this.since || (before !== undefined && room.at <= before)) continue
      // A room this side has read, or whose newest message is this side's own, announces nothing.
      if (room.fromMe || room.unread <= 0) { this.withdraw(room.inquiryId); continue }
      this.announce(room)
    }
  }
  // Review 11-30 18:0x ④: a reply that was not taken says so, as a chat's does (messaging/notifications.ts replyFailed).
  private replyFailed(room: { inquiryId: string; channelId: string; title?: string }): void {
    if (this.closed || this.dropped()) return
    this.host.show({ chatId: room.inquiryId, title: this.host.hidden?.() ? 'Morse' : clean(room.title || tr('1:1 문의'), 80), body: tr('답장을 보내지 못했어요. 대화에서 다시 보내 주세요.'), silent: true },
      () => { if (!this.closed && !this.dropped()) this.host.open(room.channelId, room.inquiryId) }, () => {})
  }
  private withdraw(inquiryId: string): void {
    const entry = this.shown.get(inquiryId)
    if (!entry) return
    this.shown.delete(inquiryId); entry.close()
  }
  private announce(room: InquiryNotice): void {
    const preferences = this.host.preferences()
    // A 1:1 inquiry is a personal conversation: MorsePushPreferences keeps those under «개인».
    if (this.dropped() || !alerting(preferences) || !preferences.notifyPersonal) return
    if (!preferences.inAppNotifications && this.host.appActive()) return
    if (this.host.foreground(room.inquiryId)) return
    if (this.host.muted?.(room.inquiryId, room.channelId)) return
    const alerts = notificationAlerts(preferences)
    // Review 11:1x D2: a silent message alerts with neither flash nor sound, its banner still shows — as a chat's (D1,
    // notifications.ts; tdesktop notifications_manager.cpp:458-461).
    if (alerts.flash && room.silent !== true) this.host.alert?.()
    if (!alerts.show) return
    this.withdraw(room.inquiryId)
    if (this.shown.size >= maxShown) this.withdraw(this.shown.keys().next().value!)
    // gaps-3 #4: the room's name alone, or its words too (shared/notify-view.ts).
    const view = notifyView(preferences, this.host.hidden?.() === true)
    const entry = { at: room.at, detailed: view !== 'nothing', close: () => {} }
    this.shown.set(room.inquiryId, entry)
    // Backlog #56: as a chat's (notifications.ts notificationActions) — a room is 1:1 and takes the person's text; its newest
    // message being this side's own announces nothing at all (observe).
    const current = (): boolean => this.shown.get(room.inquiryId) === entry && !this.closed && !this.dropped()
    // The reply and «읽음» go with the words (gaps-3 #4; tdesktop hideMarkAsRead follows hideMessageText).
    const actions = notificationActions({ detailed: view === 'preview', own: false, writable: true, channelPost: false })
    const close = this.host.show({
      chatId: room.inquiryId,
      title: view !== 'nothing' ? clean(room.title || tr('1:1 문의'), 80) : 'Morse',
      body: view === 'preview' ? clean(room.preview || tr('새 메시지가 도착했습니다.'), 240) : tr('새 메시지가 도착했습니다.'),
      silent: room.silent === true || !preferences.notificationSound
    }, () => {
      if (this.shown.get(room.inquiryId) !== entry || this.closed || this.dropped()) return
      this.withdraw(room.inquiryId)
      this.host.open(room.channelId, room.inquiryId)
    }, () => { if (this.shown.get(room.inquiryId) === entry) this.shown.delete(room.inquiryId) }, {
      ...(actions.reply && this.host.reply ? { reply: (words: string) => {
        if (!words.trim()) return
        if (!current()) { this.replyFailed(room); return }
        this.withdraw(room.inquiryId)
        const sent = this.host.reply!(room.inquiryId, words)
        void sent.catch(() => this.replyFailed(room))
        void sent.then(() => this.host.read?.(room.inquiryId), () => {}).catch(() => {})
      } } : {}),
      ...(actions.read && this.host.read ? { read: () => { if (!current()) return; this.withdraw(room.inquiryId); void this.host.read!(room.inquiryId).catch(() => {}) } } : {})
    })
    if (!close || this.shown.get(room.inquiryId) !== entry) { close?.(); this.shown.delete(room.inquiryId); return }
    entry.close = close
  }
  // F-RT-004: the app locked after a banner showed its words — they go with it, as a chat's do (notifications.ts resume).
  lockChanged(): void {
    if (!this.host.hidden?.()) return
    for (const [id, entry] of [...this.shown]) if (entry.detailed) this.withdraw(id)
  }
  // A sign-out or a paused list withdraws every banner and forgets where the rooms stood.
  pause(): void {
    for (const id of [...this.shown.keys()]) this.withdraw(id)
    this.seen.clear(); this.known = false; this.since = 0
  }
  // P2 gaps-36 #1: every banner shown is taken away, where the rooms stood kept.
  clearShown(): void { for (const id of [...this.shown.keys()]) this.withdraw(id) }
  close(): void { this.closed = true; this.pause() }
}
