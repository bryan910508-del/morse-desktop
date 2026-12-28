import type { Preferences } from './model'

// B327 (contracts/B327-notify-settings-sync.md): the personal · group · channel switches are the account's — users/{uid}
// pushPersonalEnabled · pushGroupEnabled · pushChannelEnabled, the fields the phones write (B123 §2-3-A ①) and the push function
// reads — as tdesktop keeps its three kinds on the account (settings_notifications.cpp:1166-1181). A missing or unreadable field
// is on. «데스크톱 알림» and the sound stay this device's (core_settings.h:205).
export type NotifyKind = 'personal' | 'group' | 'channel'
export interface NotifyKinds { personal: boolean; group: boolean; channel: boolean }
export const notifyKindFields: Record<NotifyKind, string> = { personal: 'pushPersonalEnabled', group: 'pushGroupEnabled', channel: 'pushChannelEnabled' }
export function notifyKindsFromFields(fields: Record<string, unknown>): NotifyKinds {
  const on = (name: string): boolean => (fields[name] as { booleanValue?: unknown } | undefined)?.booleanValue !== false
  return { personal: on(notifyKindFields.personal), group: on(notifyKindFields.group), channel: on(notifyKindFields.channel) }
}
// The account's value wins over this device's, unasked (review 04:15); before the account is read, this device's stands.
export function withNotifyKinds<T extends Partial<Pick<Preferences, 'notifyPersonal' | 'notifyGroup' | 'notifyChannel'>>>(preferences: T, kinds: NotifyKinds | null | undefined): T {
  return kinds ? { ...preferences, notifyPersonal: kinds.personal, notifyGroup: kinds.group, notifyChannel: kinds.channel } : preferences
}
export function notifyKind(raw: unknown): NotifyKind {
  if (raw !== 'personal' && raw !== 'group' && raw !== 'channel') throw new Error('Invalid notification kind')
  return raw
}
