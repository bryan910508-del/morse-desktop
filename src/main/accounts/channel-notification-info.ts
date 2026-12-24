import { channelNotificationModes, type ChannelNotificationInfo } from '../../shared/channel-notification-info'
import { object } from '../../shared/validation'
import { stringField, type FirestoreDocument } from '../network/firestore-values'

export function channelNotificationInfo(subscription: FirestoreDocument | undefined): ChannelNotificationInfo {
  if (!subscription) return { mode: null, origin: 'unavailable' }
  const raw = subscription.fields.notificationMode
  if (raw === undefined) return { mode: 'on', origin: 'default' }
  try {
    const value = object(raw).stringValue
    if (typeof value === 'string' && Object.hasOwn(channelNotificationModes, value)) return { mode: value as keyof typeof channelNotificationModes, origin: 'stored' }
  } catch { /* Unsupported values are never silently converted to enabled notifications. */ }
  return { mode: null, origin: 'unknown' }
}

// #816: what a channel's own setting does to the notice of its new post, as the server decides for the phones (functions/index.js
// onChannelPostCreated: off or muted — none; silent — no sound; nothing stored, or anything else — as usual).
export type ChannelNotice = 'on' | 'silent' | 'off'
export function channelNotice(subscription: FirestoreDocument | null): ChannelNotice {
  const mode = subscription ? stringField(subscription.fields, 'notificationMode', 32) : ''
  return mode === 'off' || mode === 'muted' ? 'off' : mode === 'silent' ? 'silent' : 'on'
}
