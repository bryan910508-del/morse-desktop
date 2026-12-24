// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import type { Preferences } from './model'

// gaps-3 #4: what a notification shows — tdesktop's Core::Settings::NotifyView: the message's preview, the sender's name
// only, or nothing. Two boxes make it (settings_notifications.cpp:1085-1127): «name» and «preview», the preview checked
// checking the name and the name unchecked unchecking the preview. getNotificationOptions hides the name and photo past
// ShowName and the text past ShowPreview, and everything while the app is locked (notifications_manager.cpp:1090-1098).
export type NotifyView = 'preview' | 'name' | 'nothing'
export function notifyView(preferences: Pick<Preferences, 'showNotificationPreview'> & Partial<Pick<Preferences, 'showNotificationName'>>, hidden = false): NotifyView {
  if (hidden) return 'nothing'
  // A choice kept before the name box existed: the preview on shows the name too.
  if (preferences.showNotificationPreview) return 'preview'
  return preferences.showNotificationName ? 'name' : 'nothing'
}
export function notifyViewPatch(key: 'name' | 'preview', on: boolean): Partial<Preferences> {
  // 2-04 release review ⑥: the preview off goes to the name (ShowPreview → ShowName), also for a preview kept from before the
  // name box, whose name is not stored.
  if (key === 'preview') return on ? { showNotificationPreview: true, showNotificationName: true } : { showNotificationPreview: false, showNotificationName: true }
  return on ? { showNotificationName: true } : { showNotificationName: false, showNotificationPreview: false }
}
