// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 42f8a36d4),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.

// backlog #65, Desktop's part: which account a notification came to, when more than one is signed in here —
// tdesktop's Manager::addTargetAccountName (window/notifications_manager.cpp:1246-1265) adds « ➜ account»
// (accountNameSeparator, :1274-1276) to every native notification's title (:1580) once another account has a session.
// tdesktop names the account by its username first; a Morse ID is most often the 8 letters given at sign-up, so the
// account's own name goes first and the ID only when it has none (iOS MorseNotificationRecipientAccount since 6f9e0d20).
import { cutWhole } from './cut-whole'

const separator = ' ➜ '
const oneLine = (value: string): string => value.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').replace(/\s+/g, ' ').trim()

export function noticeAccountName(account: { userId: string; displayName: string }): string {
  const id = oneLine(account.userId).replace(/^@+/, ''), name = oneLine(account.displayName)
  const bare = name.replace(/^@+/, '')
  return cutWhole(bare && bare.toLowerCase() !== id.toLowerCase() ? name : id, 50)
}
export function withTargetAccount(title: string, account: { userId: string; displayName: string } | null, others: boolean): string {
  if (!others || !account) return title
  const name = noticeAccountName(account)
  return name ? `${title}${separator}${name}` : title
}
