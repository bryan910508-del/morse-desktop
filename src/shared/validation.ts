import { isChatThemeId } from './chat-themes'
import { motionStrengths } from './chat-motion'
import { autoDownloadFromPhotos, autoDownloadSettings } from './auto-download'
import { cacheLimits } from './cache-limits'
import { autoDeleteSecondsValue } from './chat-auto-delete'
import type { MessagePosition, Preferences } from './model'
import { chatBackground } from './chat-background'
import { tr } from './i18n'

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(tr('잘못된 요청입니다.'))
  return value as Record<string, unknown>
}
export function identifier(value: unknown): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(value)) throw new Error(tr('지금은 할 수 없어요. 다시 시도해 주세요.'))
  return value
}
// What one message carries and the field holds (P2 gaps-6 #5: a paste past it goes as a file).
export const draftTextLimit = 30000
export function draftText(value: unknown): string {
  if (typeof value !== 'string' || value.length > draftTextLimit) throw new Error(tr('메시지는 30,000자까지 입력할 수 있습니다.'))
  return value
}
// B177: what goes out loses the blank at both ends — Telegram's trimChatInputText takes " ", "\t", "\n" and U+200C
// (ZERO WIDTH NON-JOINER); String.prototype.trim takes every white space and line end but not U+200C, which is not a
// space. A U+200C inside the text stays: it shapes the letters around it.
const edgeBlank = /^[\s\u200C]+|[\s\u200C]+$/g
export function trimChatInput(value: string): string { return value.replace(edgeBlank, '') }
export function outgoingText(value: unknown): string {
  const text = trimChatInput(draftText(value))
  if (!text || text.startsWith('__TALKY_AUTODEL__:') || text.startsWith('__deleted__:')) {
    throw new Error(tr('보낼 수 없는 메시지입니다.'))
  }
  return text
}
// The worker's check of a text intent: sendable, and with no white space at either end. An intent an earlier build
// queued may still carry a U+200C at an end (that build trimmed only white space); it goes as it was written rather
// than being refused after the update.
export function sendableText(value: unknown): boolean {
  try { outgoingText(value) } catch { return false }
  return (value as string).trim() === value
}
export function historyPosition(value: unknown): MessagePosition | undefined {
  if (value === undefined) return undefined
  const record = object(value)
  const { seconds, nanoseconds } = record
  if (typeof seconds !== 'number' || !Number.isSafeInteger(seconds) || seconds <= 0 ||
      typeof nanoseconds !== 'number' || !Number.isInteger(nanoseconds) || nanoseconds < 0 || nanoseconds >= 1_000_000_000) {
    throw new Error(tr('잘못된 메시지 위치입니다.'))
  }
  return { seconds, nanoseconds, id: identifier(record.id) }
}
type BooleanPreference = { [K in keyof Preferences]: Preferences[K] extends boolean ? K : never }[keyof Preferences]
const booleanPreferences = new Set<BooleanPreference>(['storyStealth', 'enterToSend', 'notifications', 'showNotificationPreview', 'showNotificationName', 'showUnreadBadge', 'titleUnreadCount', 'ipRevealWarning', 'translateButton', 'macWarnBeforeQuit', 'badgeIncludeMuted',
  'autoTranslateChats', 'recordVideoMessages', 'sendTypingIndicator', 'disableTypingIndicators',
  'notifyPersonal', 'notifyGroup', 'notifyChannel', 'notificationSound', 'inAppNotifications', 'notifyAllAccounts', 'flashOnNotification', 'autoStart', 'startMinimized', 'spellCheck', 'powerSavingAuto', 'powerSavingAlwaysOn', 'compressMediaUploads', 'reduceMessageAnimations', 'mainMenuAccountsShown'])
// #174 D24 (tdesktop OpenFileConfirmationsBox, settings_privacy_security.cpp:1140-1160): the kinds of file opened without
// asking — the box's words split on spaces (the first 10240 letters, 1024 kinds at most), each a lower-case extension
// without its dot, once.
export const noWarningExtensionsMax = 1024
const extensionPattern = /^[a-z0-9][a-z0-9_+-]{0,31}$/
export function extensionList(text: string): string[] {
  const found: string[] = []
  for (const word of text.slice(0, 10240).split(/\s+/)) {
    const kind = word.replace(/^\.+/, '').toLowerCase()
    if (extensionPattern.test(kind) && !found.includes(kind)) found.push(kind)
    if (found.length === noWarningExtensionsMax) break
  }
  return found
}
export function preferencePatch(value: unknown): Partial<Preferences> {
  const record = object(value)
  const result: Partial<Preferences> = {}
  for (const key of Object.keys(record)) {
    if (key === 'language') {
      if (record.language !== null && record.language !== 'ko' && record.language !== 'en' && record.language !== 'ru' && record.language !== 'ja') throw new Error(tr('언어를 다시 선택해 주세요.'))
      result.language = record.language
    } else if (key === 'theme') {
      if (typeof record.theme !== 'string' || !['system', 'dark', 'black', 'light'].includes(record.theme)) throw new Error(tr('지원하지 않는 테마입니다.'))
      result.theme = record.theme as Preferences['theme']
    } else if (key === 'chatMotion') {
      if (!motionStrengths.includes(record.chatMotion as never)) throw new Error(tr('지원하지 않는 테마입니다.'))
      result.chatMotion = record.chatMotion as Preferences['chatMotion']
    } else if (key === 'chatTheme') {
      if (!isChatThemeId(record.chatTheme)) throw new Error(tr('지원하지 않는 테마입니다.'))
      result.chatTheme = record.chatTheme
    } else if (key === 'nightTheme') {
      if (record.nightTheme !== 'dark' && record.nightTheme !== 'black') throw new Error(tr('지원하지 않는 테마입니다.'))
      result.nightTheme = record.nightTheme
    } else if (key === 'chatBackground') {
      result.chatBackground = chatBackground(record.chatBackground)
    } else if (key === 'messageFontSize') {
      if (typeof record.messageFontSize !== 'number' || !Number.isInteger(record.messageFontSize) || record.messageFontSize < 13 || record.messageFontSize > 20) throw new Error(tr('메시지 글자 크기는 13부터 20까지 선택해 주세요.'))
      result.messageFontSize = record.messageFontSize
    } else if (key === 'autoDeleteDefaultSeconds') {
      if (typeof record.autoDeleteDefaultSeconds !== 'number' || autoDeleteSecondsValue(record.autoDeleteDefaultSeconds) !== record.autoDeleteDefaultSeconds) throw new Error(tr('자동 삭제 시간을 다시 선택해 주세요.'))
      result.autoDeleteDefaultSeconds = record.autoDeleteDefaultSeconds
    } else if (key === 'cacheLimits') {
      try { result.cacheLimits = cacheLimits(record.cacheLimits) } catch { throw new Error(tr('캐시 설정을 다시 선택해 주세요.')) }
    } else if (key === 'autoDownload') {
      result.autoDownload = autoDownloadSettings(record.autoDownload)
    } else if (key === 'autoDownloadPhotos') {
      // #163 ⓒ: the photo setting kept before (a size per source) becomes the switches it meant; once the new one is
      // written it wins, and the old key is not kept. The video sizes 2-18 kept beside it go the same way.
      if (record.autoDownload === undefined) result.autoDownload = autoDownloadFromPhotos(record.autoDownloadPhotos, record.autoDownloadVideos)
    } else if (key === 'autoDownloadVideos') {
      if (record.autoDownload === undefined && record.autoDownloadPhotos === undefined) result.autoDownload = autoDownloadFromPhotos(undefined, record.autoDownloadVideos)
    } else if (key === 'closeToTrayChoice') {
      if (record.closeToTrayChoice !== null && typeof record.closeToTrayChoice !== 'boolean') throw new Error(tr('잘못된 설정입니다.'))
      result.closeToTrayChoice = record.closeToTrayChoice
    } else if (key === 'photoSendHd') {
      if (record.photoSendHd !== null && typeof record.photoSendHd !== 'boolean') throw new Error(tr('사진 화질을 다시 선택해 주세요.'))
      result.photoSendHd = record.photoSendHd
    } else if (key === 'photoSendQuality') {
      if (record.photoSendQuality !== 'auto' && record.photoSendQuality !== 'original' && record.photoSendQuality !== 'compressed') throw new Error(tr('사진 화질을 다시 선택해 주세요.'))
      result.photoSendQuality = record.photoSendQuality
    } else if (key === 'videoSendQuality') {
      if (record.videoSendQuality !== 'auto' && record.videoSendQuality !== 'original' && record.videoSendQuality !== 'compressed') throw new Error(tr('영상 화질을 다시 선택해 주세요.'))
      result.videoSendQuality = record.videoSendQuality
    } else if (key === 'doubleClickAction') {
      if (record.doubleClickAction !== 'reply' && record.doubleClickAction !== 'react' && record.doubleClickAction !== 'none') throw new Error(tr('설정을 다시 선택해 주세요.'))
      result.doubleClickAction = record.doubleClickAction
    } else if (key === 'askDownloadPath') {
      if (record.askDownloadPath !== null && typeof record.askDownloadPath !== 'boolean') throw new Error(tr('잘못된 설정입니다.'))
      result.askDownloadPath = record.askDownloadPath
    } else if (key === 'noWarningExtensions') {
      const list: unknown = record.noWarningExtensions
      if (!Array.isArray(list) || list.length > noWarningExtensionsMax || new Set(list).size !== list.length ||
        list.some(kind => typeof kind !== 'string' || !extensionPattern.test(kind))) throw new Error(tr('파일 종류를 다시 적어 주세요.'))
      result.noWarningExtensions = [...list] as string[]
    } else if (key === 'badgeMode') {
      if (record.badgeMode !== 'messages' && record.badgeMode !== 'chats') throw new Error(tr('배지 기준을 다시 선택해 주세요.'))
      result.badgeMode = record.badgeMode
    } else if (booleanPreferences.has(key as BooleanPreference)) {
      if (typeof record[key] !== 'boolean') throw new Error(tr('잘못된 설정입니다.'))
      result[key as BooleanPreference] = record[key]
    } else throw new Error(tr('지원하지 않는 설정입니다.'))
  }
  return result
}
// Review 11-28 15:2x ③ (tdesktop suggestStickersByEmoji): added here rather than in the list above, whose lines other branches change.
booleanPreferences.add('suggestStickersByEmoji')
booleanPreferences.add('suggestEmoji')
booleanPreferences.add('loopAnimatedStickers')
booleanPreferences.add('largeEmoji')
booleanPreferences.add('hardwareAcceleration')
booleanPreferences.add('pauseChatStickers')
