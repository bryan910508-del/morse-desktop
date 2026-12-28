import { locale } from './i18n'
import type { ChatMessage } from './model'

// #963 (contracts/963-event-date.md, the three apps): an event in a chat is an ordinary text, «📅 title⏎date», whose date was
// written in its sender's time zone and language. Two fields beside it say the same as a title and a time, so whoever reads
// it sees the date in their own, as Telegram draws its date entity (messageEntityFormattedDate); an app from before reads the
// words as they were written.
export interface EventFields { title: string; at: number }
const mark = '📅 '
// The end of the year 9999: past it a date is no event's.
const lastEventAt = 253_402_300_799_999
export function eventFields(title: unknown, at: unknown): EventFields | null {
  return typeof title === 'string' && title.trim() && typeof at === 'number' && Number.isFinite(at) && at >= 0 && at <= lastEventAt ? { title, at: Math.trunc(at) } : null
}
// The words are the event's by the fields beside them: its title, then one line, which is the date.
export function eventFits(text: string, event: EventFields): boolean {
  const head = `${mark}${event.title}\n`
  return text.startsWith(head) && text.length > head.length && !text.includes('\n', head.length)
}
type Words = Pick<ChatMessage, 'kind' | 'text' | 'event'> & Partial<Pick<ChatMessage, 'edited' | 'encrypted' | 'system'>>
// Only as it was sent: a text corrected since says what its writer typed, and the time beside it is the old one.
export function eventOf(message: Words): EventFields | null {
  return message.kind === 'text' && message.event && !message.edited && !message.encrypted && !message.system && eventFits(message.text, message.event) ? message.event : null
}
// The day with its year, and the time — the same form in the three apps. Made each time: a format keeps the time zone it was made in.
export function eventDateSaid(at: number): string { return new Intl.DateTimeFormat(locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(at) }
export function eventShown(event: EventFields): string { return `${mark}${event.title}\n${eventDateSaid(event.at)}` }
// A text message's words as they are shown, copied and quoted here. What is edited, translated, compared and sent on is `text`.
export function shownWords(message: Words): string {
  const event = eventOf(message)
  return event ? eventShown(event) : message.text
}
// A translation that kept the two lines ends in the date too; any other is the translator's, as it came.
export function shownTranslation(translated: string, message: Words): string {
  const event = eventOf(message), lines = translated.split('\n')
  return event && lines.length === 2 ? `${lines[0]}\n${eventDateSaid(event.at)}` : translated
}
// A list's or a notification's line: the title without the date.
export function eventLine(message: Words): string | null {
  const event = eventOf(message)
  return event && `${mark}${event.title}`
}
// A room's line, which the server writes as the whole text and without the fields: two lines of which the second holds a time of
// day. Anything else is someone's own words.
export function eventRowLine(text: string): string {
  const [first, second, ...rest] = text.startsWith(mark) ? text.split('\n') : []
  return first !== undefined && second !== undefined && !rest.length && /\d{1,2}:\d{2}/.test(second) ? first : text
}

// What an event's text carries to the server beside its words. A text that is not its event's own words carries nothing.
export interface EventWire { eventTitle?: string; eventDate?: number }
export function eventWire(text: string, event: EventFields | null | undefined): EventWire {
  const own = event && eventFields(event.title, event.at)
  return own && eventFits(text, own) ? { eventTitle: own.title, eventDate: own.at } : {}
}
export function eventOfWire(wire: EventWire): { event?: EventFields } {
  const event = eventFields(wire.eventTitle, wire.eventDate)
  return event ? { event } : {}
}
export function sentEvent(raw: unknown): EventFields | undefined {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return eventFields(value.title, value.at) ?? undefined
}
// The message as it goes on to another chat: its words, and its date while they are still the event's.
export function forwardedText(message: Words): { text: string; event?: EventFields } {
  const event = eventOf(message)
  return { text: message.text, ...(event ? { event: { title: event.title, at: event.at } } : {}) }
}
