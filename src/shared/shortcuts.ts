import { tr } from './i18n'
export type ShortcutPlatform = 'macOS' | 'Windows' | 'unsupported'
interface Binding { key: string; code?: string; primary?: boolean; shift?: boolean; alt?: boolean }
// `also`: a second key for the same command (tdesktop binds several, core/shortcuts.cpp:503-517).
interface Definition { label: string; group: '탐색' | '대화' | '화면'; binding: Binding; also?: Binding }
export const shortcuts = {
  'find-dialog': { label: tr('대화 찾기'), group: '탐색', binding: { key: 'K', code: 'KeyK', primary: true } },
  'find-message': { label: tr('검색'), group: '대화', binding: { key: 'F', code: 'KeyF', primary: true } },
  // Review 12-05 14:03: tdesktop's alt+up / alt+down beside ctrl+pgup / ctrl+pgdown (ChatPrevious / ChatNext, core/shortcuts.cpp:512-515)
  // and ctrl+alt+home / ctrl+alt+end (ChatFirst / ChatLast, :516-517; Qt's «ctrl» is ⌘ on macOS).
  'previous-dialog': { label: tr('이전 대화'), group: '대화', binding: { key: 'PageUp', primary: true }, also: { key: 'ArrowUp', alt: true } },
  'next-dialog': { label: tr('다음 대화'), group: '대화', binding: { key: 'PageDown', primary: true }, also: { key: 'ArrowDown', alt: true } },
  'first-dialog': { label: tr('첫 대화'), group: '대화', binding: { key: 'Home', primary: true, alt: true } },
  'last-dialog': { label: tr('마지막 대화'), group: '대화', binding: { key: 'End', primary: true, alt: true } },
  // Review 12-05 14:34 ⓑ: tdesktop's ctrl+r — RecordVoice in a chat whose record button shows (history_widget.cpp:2758-2770, at
  // priority 1), else ReadChat on the list's row under the pointer (core/shortcuts.cpp:538 · :542).
  'record-voice': { label: tr('음성 녹음 / 읽음으로 표시'), group: '대화', binding: { key: 'R', code: 'KeyR', primary: true } },
  // P2 gaps-14 #13: tdesktop's ShowChatMenu ctrl+\\ (core/shortcuts.cpp:541) — the chosen row's menu in the chat list.
  'chat-menu': { label: tr('대화 메뉴'), group: '대화', binding: { key: '\\', code: 'Backslash', primary: true } },
  'focus-composer': { label: tr('메시지 작성창으로'), group: '대화', binding: { key: 'M', code: 'KeyM', primary: true, shift: true } },
  // P2 gaps-4 #7: tdesktop's ShowArchive (Ctrl+9) and FolderNext / FolderPrevious (Ctrl+Shift+↓/↑), core/shortcuts.cpp:531-536.
  'show-archive': { label: tr('보관함'), group: '탐색', binding: { key: '9', code: 'Digit9', primary: true } },
  'next-folder': { label: tr('다음 폴더'), group: '탐색', binding: { key: 'ArrowDown', primary: true, shift: true } },
  'previous-folder': { label: tr('이전 폴더'), group: '탐색', binding: { key: 'ArrowUp', primary: true, shift: true } },
  'show-chats': { label: tr('대화 화면'), group: '화면', binding: { key: '1', code: 'Digit1', primary: true } },
  // Review 12-05 14:34 ⓐ: tdesktop's ShowContacts key ctrl+j (core/shortcuts.cpp:537) beside Morse's ⌘2.
  'show-contacts': { label: tr('연락처 화면'), group: '화면', binding: { key: '2', code: 'Digit2', primary: true }, also: { key: 'J', code: 'KeyJ', primary: true } },
  'show-channels': { label: tr('채널 화면'), group: '화면', binding: { key: '3', code: 'Digit3', primary: true } },
  'show-settings': { label: tr('설정'), group: '화면', binding: { key: ',', code: 'Comma', primary: true } },
  // P2 gaps 3 #2: tdesktop Command::Lock (core/shortcuts.cpp:483) — only with a local passcode (main-window.tsx).
  'lock-app': { label: tr('앱 잠그기'), group: '화면', binding: { key: 'L', code: 'KeyL', primary: true } },
  'next-region': { label: tr('다음 화면 영역으로'), group: '탐색', binding: { key: 'F6' } },
  'previous-region': { label: tr('이전 화면 영역으로'), group: '탐색', binding: { key: 'F6', shift: true } },
  'show-shortcuts': { label: tr('키보드 단축키 보기'), group: '탐색', binding: { key: 'F1' } },
  'back': { label: tr('열린 패널 닫기 / 대화 목록으로'), group: '탐색', binding: { key: 'Escape' } }
} as const satisfies Record<string, Definition>
export type ShortcutCommand = keyof typeof shortcuts
export const shortcutCommands = Object.keys(shortcuts) as ShortcutCommand[]
export interface ShortcutInput {
  key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean
  isComposing?: boolean; keyCode?: number; repeat?: boolean
}
export function composingKey(input: Pick<ShortcutInput, 'key' | 'isComposing' | 'keyCode'>): boolean {
  return Boolean(input.isComposing || input.keyCode === 229 || ['Process', 'Dead', 'Unidentified'].includes(input.key))
}
// Preserve Latin keyboard layouts, while allowing the same letter position
// when an input source produces Hangul or another non-Latin character.
const otherLetter = (key: string): boolean => /^[^\x00-\x7f]$/u.test(key)
// #466: that rule for one letter — what a viewer, an editor or the chat reads with ⌘/Ctrl held.
export function letterKey(input: Pick<ShortcutInput, 'key' | 'code'>, letter: string): boolean {
  return input.key.toLowerCase() === letter || (input.code === `Key${letter.toUpperCase()}` && otherLetter(input.key))
}
// Review 12-05 14:1x ①: Alt+↑/↓ (the previous/next chat's second key) in a field that holds words stays the field's — on
// macOS it moves the caret by paragraph there; in an empty field, or off the fields, the chat changes as tdesktop's does.
interface KeyTarget { tagName?: string; isContentEditable?: boolean; value?: unknown; textContent?: string | null }
export function fieldKeepsKey(input: ShortcutInput, target: unknown): boolean {
  if (!input.altKey || (input.key !== 'ArrowUp' && input.key !== 'ArrowDown')) return false
  const field = target as KeyTarget | null
  const tag = field?.tagName?.toUpperCase() ?? ''
  if (tag === 'INPUT' || tag === 'TEXTAREA') return typeof field?.value === 'string' && field.value.length > 0
  return Boolean(field?.isContentEditable && field.textContent)
}
// Raw matching also lets main suppress only this application's menu accelerators.
// Composition/repeat checks belong to the dispatcher, before any command executes.
export function shortcutFor(input: ShortcutInput, platform: ShortcutPlatform): ShortcutCommand | null {
  if (platform === 'unsupported') return null
  for (const command of shortcutCommands) {
    const definition: Definition = shortcuts[command]
    for (const binding of definition.also ? [definition.binding, definition.also] : [definition.binding]) {
      const primary = Boolean(binding.primary)
      if (input.ctrlKey !== (primary && platform === 'Windows') || input.metaKey !== (primary && platform === 'macOS') || input.shiftKey !== Boolean(binding.shift) || input.altKey !== Boolean(binding.alt)) continue
      if (input.key.toLowerCase() === binding.key.toLowerCase()) return command
      if (binding.code && input.code === binding.code && otherLetter(input.key)) return command
    }
  }
  return null
}
// B283: Windows and Linux have no menu bar in the window, as tdesktop builds a menu only on macOS (core/sandbox.cpp:119-121
// → platform/mac/global_menu_mac.mm). What the menu's roles gave there — closing, minimizing and quitting, zoom and full
// screen — is kept as shortcuts of the window itself, as tdesktop's Close (Ctrl+W, Ctrl+F4), Minimize (Ctrl+M) and
// Quit (Ctrl+Q) are (core/shortcuts.cpp:481-485). macOS keeps its menu, and these keys with it.
export function applicationMenuShown(platform: ShortcutPlatform): boolean { return platform === 'macOS' }
export type WindowCommand = 'close-window' | 'minimize-window' | 'quit' | 'zoom-in' | 'zoom-out' | 'zoom-reset' | 'toggle-full-screen'
// B301: while a media viewer is open its zoom keys are the viewer's (viewerZoomKey), not the window's.
export function windowShortcutFor(input: ShortcutInput, platform: ShortcutPlatform, viewerOpen = false): WindowCommand | null {
  if (platform !== 'Windows' || input.altKey || input.metaKey || composingKey(input)) return null
  if (viewerOpen && viewerZoomKey(input)) return null
  if (!input.ctrlKey) return input.key === 'F11' && !input.shiftKey ? 'toggle-full-screen' : null
  // A letter by its place on the keyboard as well, so a Hangul input source keeps it (shortcutFor does the same).
  const letter = (code: string, key: string): boolean => input.code === code || input.key.toLowerCase() === key
  if (!input.shiftKey) {
    if (letter('KeyW', 'w') || input.key === 'F4') return 'close-window'
    if (letter('KeyM', 'm')) return 'minimize-window'
    if (letter('KeyQ', 'q')) return 'quit'
    if (input.key === '0' || input.code === 'Digit0' || input.code === 'Numpad0') return 'zoom-reset'
  }
  if (input.key === '=' || input.key === '+' || input.code === 'Equal' || input.code === 'NumpadAdd') return 'zoom-in'
  if (input.key === '-' || input.code === 'Minus' || input.code === 'NumpadSubtract') return 'zoom-out'
  return null
}
// B301: the keys tdesktop's media viewer zooms a picture with — Ctrl (⌘ on macOS) with + = * ] in, − _ out, and 0 between
// its own size and the fit (media_view_overlay_widget.cpp:7459-7467, 8742-8744). The viewer takes them while it is open.
export type ViewerZoomKey = 'in' | 'out' | 'reset'
export function viewerZoomKey(input: ShortcutInput): ViewerZoomKey | null {
  if ((!input.ctrlKey && !input.metaKey) || input.altKey || composingKey(input)) return null
  if (['+', '=', '*', ']'].includes(input.key) || ['Equal', 'NumpadAdd', 'NumpadMultiply', 'BracketRight'].includes(input.code ?? '')) return 'in'
  if (['-', '_'].includes(input.key) || ['Minus', 'NumpadSubtract'].includes(input.code ?? '')) return 'out'
  if (!input.shiftKey && (input.key === '0' || input.code === 'Digit0' || input.code === 'Numpad0')) return 'reset'
  return null
}
export function shortcutAccelerator(command: ShortcutCommand, platform: ShortcutPlatform): string {
  const binding: Binding = shortcuts[command].binding
  return [binding.primary ? platform === 'macOS' ? 'Command' : 'Control' : '', binding.alt ? 'Alt' : '', binding.shift ? 'Shift' : '', binding.key].filter(Boolean).join('+')
}
export function shortcutLabel(command: ShortcutCommand, platform: ShortcutPlatform): string {
  const definition: Definition = shortcuts[command]
  const keyName = (key: string): string => ({ Escape: 'Esc', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' } as Record<string, string>)[key] ?? key
  const one = (binding: Binding): string => [binding.primary ? platform === 'macOS' ? '⌘' : 'Ctrl' : '', binding.alt ? platform === 'macOS' ? '⌥' : 'Alt' : '', binding.shift ? 'Shift' : '', keyName(binding.key)].filter(Boolean).join(' + ')
  return definition.also ? `${one(definition.binding)} · ${one(definition.also)}` : one(definition.binding)
}
export function sendsOnEnter(input: ShortcutInput, platform: ShortcutPlatform, enterToSend: boolean): boolean {
  if (composingKey(input) || input.key !== 'Enter' || input.altKey || input.shiftKey) return false
  const primary = platform === 'macOS' ? input.metaKey && !input.ctrlKey : platform === 'Windows' && input.ctrlKey && !input.metaKey
  return Boolean(primary || (enterToSend && !input.ctrlKey && !input.metaKey))
}
// D19 (#174; tdesktop platform/mac/specific_mac.mm:459-469 PreventsQuit, lib_base base/platform/mac/base_confirm_quit.mm
// @de35c7ab): ⌘Q on the keyboard asks before Morse quits on macOS. Held past kShowDuration − kTimeDeltaFuzzFactor it quits
// when the key comes up (:271-310), let go sooner the panel goes; pressed again within kTimeDeltaFuzzFactor of the last try
// it quits — once the key is up, so the held key's repeats do not reach the next app (:241-259). Where Morse is not told of
// the release (the menu's key with no Morse window in front) a second press quits at once and the panel goes after
// kShowDuration. Turned off (preferences.macWarnBeforeQuit), the key quits at once.
export const quitHoldMs = 500
export const quitAgainMs = 1000
export const quitPanelMs = 1500
export type QuitStep = 'quit' | 'show' | 'hide' | null
export function quitKey(input: ShortcutInput): boolean {
  return input.metaKey && !input.ctrlKey && !input.altKey && !input.shiftKey && !composingKey(input) && (input.code === 'KeyQ' || input.key.toLowerCase() === 'q')
}
export class ConfirmQuit {
  private lastAttempt = 0
  private heldSince = 0
  private armed = false
  // sees: whether the key's release will be told (a Morse window in front has the keys).
  press(now: number, repeat: boolean, enabled: boolean, sees: boolean): QuitStep {
    if (!enabled) return 'quit'
    if (repeat) return null
    if (this.lastAttempt && now - this.lastAttempt < quitAgainMs) {
      this.heldSince = 0
      if (!sees) return 'quit'
      this.armed = true
      return 'hide'
    }
    this.lastAttempt = now; this.heldSince = sees ? now : 0; this.armed = false
    return 'show'
  }
  release(now: number): QuitStep {
    if (this.armed) { this.armed = false; return 'quit' }
    if (!this.heldSince) return null
    const held = now - this.heldSince
    this.heldSince = 0
    return held >= quitHoldMs ? 'quit' : 'hide'
  }
  // The window lost the keys, or the panel's time ran out with no release to wait for.
  cancel(): QuitStep { this.armed = false; this.heldSince = 0; return 'hide' }
}
