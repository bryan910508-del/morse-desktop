import { eventReminderBody, type EventReminderRequest } from '../../shared/chat-event'
import type { NotificationContent } from '../messaging/notifications'
import type { EventReminderCommand, StoredEventReminder } from '../storage/event-reminder-table'
import { tr } from '../../shared/i18n'
import type { NotifyView } from '../../shared/notify-view'

// Timers wait at most this long; a longer reminder is armed again when it comes closer.
const maxTimer = 24 * 60 * 60 * 1000
// A reminder missed while Morse was closed still shows if it is this recent.
const lateGrace = 10 * 60 * 1000

interface ReminderHost {
  locked(): boolean
  // F-RT-004, as a chat's notification (notifications.ts NotificationHost): only the app closing or the computer asleep
  // holds a reminder back; the app's own lock shows it without the event's words. Without them `locked` holds it, as before.
  dropped?(): boolean
  hidden?(): boolean
  // gaps-3 #4: the notification view (shared/notify-view.ts) and the reminder's chat name for «name only».
  view?(): NotifyView
  chatTitle?(chatId: string): string
  // #748: its event message was deleted, cleared or left on any device. Not known (no connection) is not gone.
  gone?(reminder: StoredEventReminder): Promise<boolean>
  show(content: NotificationContent, click: () => void, dismiss: () => void): (() => void) | null
  open(chatId: string): void
}

// NotificationService.scheduleChatEventReminder on Desktop: while Morse runs, the reminder of an event
// the user created appears as a system notification ("일정 알림") and opens its chat when clicked.
export class EventReminders {
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  // The reminders waiting on a timer, to set again on waking (resume).
  private readonly waiting = new Map<string, StoredEventReminder>()
  // #568: the reminders on screen that say the event's words, taken back when the app locks (lockChanged).
  private readonly detailed = new Set<() => void>()
  private closed = false
  constructor(private readonly store: <T>(command: EventReminderCommand) => Promise<T>, private readonly host: ReminderHost) {
    void this.store<StoredEventReminder[]>({ kind: 'event-reminders' }).then(rows => { for (const row of rows) this.arm(row) }, () => {})
  }
  async add(request: EventReminderRequest): Promise<'done'> {
    if (this.closed) throw new Error(tr('일정 알림을 저장하지 못했습니다.'))
    // #1073: the box offers only times still ahead; one that came due while its message was sent rings at once (arm).
    if (request.fireAt < Date.now() - lateGrace) return 'done'
    await this.store({ kind: 'event-reminder-add', reminder: request })
    this.arm(request)
    return 'done'
  }
  private arm(reminder: StoredEventReminder): void {
    if (this.closed) return
    const existing = this.timers.get(reminder.id)
    if (existing) clearTimeout(existing)
    const wait = reminder.fireAt - Date.now()
    if (wait < -lateGrace) { this.waiting.delete(reminder.id); this.forget(reminder.id); return }
    this.waiting.set(reminder.id, reminder)
    this.timers.set(reminder.id, setTimeout(() => {
      this.timers.delete(reminder.id)
      if (this.closed) return
      if (reminder.fireAt - Date.now() > 1000) { this.arm(reminder); return }
      if (!this.host.gone) { this.ring(reminder); return }
      void this.host.gone(reminder).catch(() => false).then(gone => {
        if (this.closed || !this.waiting.has(reminder.id)) return // Cancelled meanwhile, or rung by a waking that set it again.
        if (gone) this.cancel([reminder.id]); else this.ring(reminder)
      })
    }, Math.max(0, Math.min(maxTimer, wait))))
  }
  private ring(reminder: StoredEventReminder): void {
    // Asleep or closing: look again shortly while the reminder is still recent.
    if (this.host.dropped ? this.host.dropped() : this.host.locked()) {
      if (Date.now() - reminder.fireAt < lateGrace) this.timers.set(reminder.id, setTimeout(() => { this.timers.delete(reminder.id); this.arm(reminder) }, 60000))
      else { this.waiting.delete(reminder.id); this.forget(reminder.id) }
      return
    }
    this.waiting.delete(reminder.id)
    this.forget(reminder.id)
    const hidden = Boolean(this.host.hidden?.())
    const view = this.host.view ? this.host.view() : hidden ? 'nothing' : 'preview'
    const close = this.host.show({ chatId: reminder.chatId,
      title: view === 'preview' ? tr('일정 알림') : view === 'name' ? this.host.chatTitle?.(reminder.chatId) || tr('일정 알림') : 'Morse',
      body: view === 'preview' ? eventReminderBody(reminder.title, reminder.eventStart) : tr('일정 알림'), silent: false },
      () => { if (close) { this.detailed.delete(close); close() } this.host.open(reminder.chatId) }, () => { if (close) this.detailed.delete(close) })
    if (close && view !== 'nothing') this.detailed.add(close)
  }
  // P2 gaps-77 E4 (iOS cancelChatEventReminder): an event message deleted or its send cancelled takes its reminder with it — the
  // reminder's id is its message's (event-box.tsx). One that is not here is nothing to do.
  cancel(ids: readonly string[]): void {
    for (const id of ids) {
      const timer = this.timers.get(id)
      if (timer) { clearTimeout(timer); this.timers.delete(id) }
      this.waiting.delete(id)
      this.forget(id)
    }
  }
  // As InquiryNotifications.lockChanged.
  lockChanged(): void {
    if (!this.host.hidden?.()) return
    for (const close of [...this.detailed]) { this.detailed.delete(close); close() }
  }
  // P2 gaps-77 E5 (tdesktop core/application.cpp:1063-1067 base::Timer::Adjust on waking): a timer stands still while the
  // computer sleeps, so on waking every reminder is set again from the clock — one now due rings, one long past is forgotten.
  resume(): void { if (!this.closed) for (const reminder of [...this.waiting.values()]) this.arm(reminder) }
  private forget(id: string): void { void this.store({ kind: 'event-reminder-remove', id }).catch(() => {}) }
  close(): void {
    this.closed = true
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear(); this.waiting.clear()
  }
}
