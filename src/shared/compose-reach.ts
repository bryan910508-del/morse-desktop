// P2 gaps-6 (reports/desktop/2026-12-05-p2-gaps-6.md, review 12-05 09:46 ②): how the chat's field is reached from the rest
// of the chat, as tdesktop's HistoryWidget does it.

import type { ShortcutPlatform } from './shortcuts'

export interface TypedKey { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; isComposing?: boolean }
export interface KeyTarget { closest(selector: string): unknown }
// ★1 HistoryInner::keyPressEvent hands a key it does not use, with no modifier but Shift, to
// HistoryWidget::tryProcessKeyInput, which focuses the field and sends it the key when it carries text
// (history_inner_widget.cpp:4402-4404, history_widget.cpp:2688-2698 @42f8a36d4). Here: one character (a letter, a jamo, an
// emoji), not Space — which pages the list here, as the browser does — and not from a place that takes text itself.
// Nor a letter an input method makes (Hangul, kana, bopomofo, Han): a page gets the first one bare, after the input method had its turn, so «한글» would
// come out «ㅎㅏㄴ글» (tdesktop hands its field the input method's own events, dialogs_widget.cpp inputMethodEvent; a page has none to hand on).
const inputMethodLetter = /^[\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Bopomofo}\p{Script=Han}]/u
export function typesIntoComposer(event: TypedKey, target: KeyTarget | null): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return false
  if ([...event.key].length !== 1 || event.key === ' ' || inputMethodLetter.test(event.key)) return false
  return !target?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')
}

export interface BarPress { button: number; ctrlKey: boolean; metaKey: boolean }
// ★3 HistoryWidget::mousePressEvent over the field's bar (history_widget.cpp:9174-9186): the edit bar shows the message being
// edited; the reply bar shows the original with Ctrl (⌘ on macOS) or a button other than the left — a plain press opens
// tdesktop's reply options, which Morse does not have, so it stays where it is.
export function composeBarJumps(bar: 'edit' | 'reply', press: BarPress): boolean {
  if (bar === 'edit') return true
  return press.ctrlKey || press.metaKey || press.button !== 0
}

// P2 gaps-6 #6 (review 12-05 10:05): tdesktop's Ctrl+O in the chat (history_widget.cpp:9318-9320 — Qt's Ctrl is ⌘ on macOS)
// opens the file window. By the key's place, so a Korean layout's «ㅐ» is the same key; no Shift or Alt with it.
export function attachKey(event: { code: string; key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }, platform: ShortcutPlatform): boolean {
  if (event.code !== 'KeyO' || event.altKey || event.shiftKey) return false
  return platform === 'macOS' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
}

// P2 gaps-6 #5 (review 12-05 10:05): tdesktop CheckLargeTextPaste (ui/controls/compose_ai_button_factory.cpp:100-134) — the
// text the paste would leave in the field (its selection replaced) past what goes out as text is sent as a file instead.
// tdesktop's bound is 8 messages (it splits a long text); Morse sends one message of up to `limit` and the field holds no
// more, so past that the paste would be cut: that is the bound here. null: an ordinary paste.
export function largePasteText(current: string, start: number, end: number, pasted: string, limit: number): string | null {
  if (!pasted) return null
  const text = current.slice(0, start) + pasted + current.slice(end)
  return text.length > limit ? text : null
}
