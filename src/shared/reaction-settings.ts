// B545 (contracts/B545-reaction-push.md §5): users/{uid}/settings/notify.reactions — whose reactions to this account's
// messages and stories notify it, whether the banner names them, and its sound. Nothing written reads as my contacts for
// both, the sender shown and the chat's own sound (Telegram-iOS PeerReactionNotificationSettings.default,
// SyncCore_TelegramPeerNotificationSettings.swift:468-499). The stories value is only stored here (B545b sends those).
export type ReactionSource = 'nobody' | 'contacts' | 'everyone'
export interface ReactionSettings { messages: ReactionSource; stories: ReactionSource; showSender: boolean; sound: 'default' | 'none' | null }
export const defaultReactionSettings: ReactionSettings = { messages: 'contacts', stories: 'contacts', showSender: true, sound: null }
// What the window may change: one or more of the four, each a value the phones write too (sound only as default or none).
export type ReactionSettingsPatch = Partial<Pick<ReactionSettings, 'messages' | 'stories' | 'showSender'>> & { sound?: 'default' | 'none' }
const sources: readonly ReactionSource[] = ['nobody', 'contacts', 'everyone']
export function reactionSettingsPatch(value: unknown): ReactionSettingsPatch {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid reaction settings')
  const input = value as Record<string, unknown>, patch: ReactionSettingsPatch = {}
  for (const key of Object.keys(input)) {
    const item = input[key]
    if ((key === 'messages' || key === 'stories') && sources.includes(item as ReactionSource)) patch[key] = item as ReactionSource
    else if (key === 'showSender' && typeof item === 'boolean') patch.showSender = item
    else if (key === 'sound' && (item === 'default' || item === 'none')) patch.sound = item
    else throw new Error('Invalid reaction settings')
  }
  if (!Object.keys(patch).length) throw new Error('Invalid reaction settings')
  return patch
}
// The «반응» row's line: the kinds that notify (Telegram-iOS NotificationsAndSoundsController.swift:579-600).
export function reactionKinds(settings: ReactionSettings): ('messages' | 'stories')[] {
  return (['messages', 'stories'] as const).filter(kind => settings[kind] !== 'nobody')
}

// D12 (contracts/quick-reaction.md): the account's quick reaction — users/{uid}/private/chatSettings.quickReaction, shared
// by its devices as Telegram's default reaction (messages.setDefaultReaction); any 1–32 characters (the server's reaction
// limit), else 👍 (Morse's first reaction). Review 12-03 15:3x (#10): spaces at either end are refused and read as 👍, as
// Android (QuickReactionTest :23 · :28) — no blank beside the reaction in the strip.
export const defaultQuickReaction = '👍'
const padded = (raw: string): boolean => raw !== raw.trim()
export function quickReactionValue(raw: unknown): string { return typeof raw === 'string' && raw.length > 0 && raw.length <= 32 && !padded(raw) ? raw : defaultQuickReaction }
export function quickReactionInput(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.length || raw.length > 32 || padded(raw) || /[\x00-\x1f]/.test(raw)) throw new Error('Invalid quick reaction')
  return raw
}
// D12: what a double click on a message does on this device — tdesktop DoubleClickQuickAction { Reply (default), React,
// None } (history/view/history_view_quick_action.h). React where no reaction can go does nothing.
export type DoubleClickAction = 'reply' | 'react' | 'none'
export const doubleClickActions: readonly DoubleClickAction[] = ['reply', 'react', 'none']
export function doubleClickIntent(action: DoubleClickAction, canReact: boolean): DoubleClickAction { return action === 'react' && !canReact ? 'none' : action }
