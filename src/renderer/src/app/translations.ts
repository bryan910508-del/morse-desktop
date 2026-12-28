import { createElement, useRef, useSyncExternalStore } from 'react'
import { Languages } from 'lucide-react'
import type { ChatMessage } from '../../../shared/model'
import { menuTranslatable, serverTranslationBatch, translationAvailable, translationMessage, translationText, type TranslationResult, type TranslationRoute } from '../../../shared/translation'
import type { MenuEntry } from '../ui/popup-menu'
import { controller } from './ui'
import { desktop } from './store'
import { tr } from '../../../shared/i18n'
import { onRoomTargetChange, roomTarget } from './translate-target'
import { showTranslateTargetBox } from '../history/translate-target-box'

// Per-message translations shown in history: iOS keeps the translated text on the message and
// shows it instead of the original — manual ones always, automatic ones while "전체번역" is on.
export type TranslationState =
  | { status: 'loading'; manual: boolean; source: string }
  | { status: 'shown'; manual: boolean; source: string; text: string }

const states = new Map<string, TranslationState>()
const dismissed = new Set<string>()
// What is being asked, by its text; `edited`: the message said something else before its answer came, so it is asked again after it (#718).
const queued = new Map<string, string>(), edited = new Set<string>()
function asking(key: string, source: string): boolean {
  const asked = queued.get(key)
  if (asked !== undefined && asked !== source) edited.add(key)
  return asked !== undefined
}
function asked(keys: string[]): void {
  let again = false
  for (const key of keys) { queued.delete(key); again = edited.delete(key) || again }
  if (again) { retryTurn++; emit() }
}
// What automatic translation leaves alone: a text judged once (this window's language, not one to translate) while it stays
// that text, and one that failed for a while — it is asked again after each of these waits, then left until it changes (#718).
export const autoRetryWaits: readonly number[] = [30_000, 120_000, 600_000]
const skipped = new Map<string, { source: string; until: number; failures: number }>()
const leftAlone = (key: string, source: string): boolean => { const skip = skipped.get(key); return skip?.source === source && Date.now() < skip.until }
function skip(key: string, source: string, failed: boolean): void {
  const before = skipped.get(key), failures = failed ? (before?.source === source ? before.failures : 0) + 1 : 0
  const wait = failed ? autoRetryWaits[failures - 1] ?? Infinity : Infinity
  skipped.set(key, { source, until: Date.now() + wait, failures })
  if (wait !== Infinity) setTimeout(() => { retryTurn++; emit() }, wait + 50)
}
// Goes up when a failed one may be asked again: the history asks anew for what is on screen.
let retryTurn = 0
export function useAutoTranslateTurn(): number { return useSyncExternalStore(subscribe, () => retryTurn, () => retryTurn) }
// Another number whenever the messages on screen are others or say something else: 7시 for 8시 has the same length (#718).
export function useTextsTurn(messages: ChatMessage[]): number {
  const last = useRef<{ texts: string[]; turn: number }>({ texts: [], turn: 0 }), texts = messages.flatMap(message => [message.id, translationText(message)])
  if (texts.length !== last.current.texts.length || texts.some((text, at) => text !== last.current.texts[at])) last.current = { texts, turn: last.current.turn + 1 }
  return last.current.turn
}
const listeners = new Set<() => void>()
const queue: (() => Promise<void>)[] = []
let running = 0, notInstalledShown = false
// B343: rooms whose automatic translation the server's rate limit stopped (RATE_LIMITED) until «전체번역» is turned again.
const limitedRooms = new Set<string>()
// AutoTranslateConcurrencyBox: automatic requests run a couple at a time.
const autoLimit = 2

// #119: the room's language is part of the key — a room turned to another language finds none of its old answers.
const keyOf = (accountUid: string, chatId: string, messageId: string): string => `${accountUid}\n${chatId}\n${messageId}\n${roomTarget(accountUid, chatId)}`
function emit(): void { for (const listener of listeners) listener() }
function subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } }

export function useTranslation(accountUid: string, chatId: string, messageId: string): TranslationState | null {
  const get = (): TranslationState | null => states.get(keyOf(accountUid, chatId, messageId)) ?? null
  // The same reading for markup drawn outside a window (a unit test's renderToStaticMarkup).
  return useSyncExternalStore(subscribe, get, get)
}
export function translationShown(accountUid: string, chatId: string, messageId: string, source: string, auto: boolean): boolean {
  const state = states.get(keyOf(accountUid, chatId, messageId))
  return state?.status === 'shown' && state.source === source && (state.manual || auto)
}

function report(result: TranslationResult, manual: boolean, target?: string): void {
  if (result.status === 'translated') return
  if (result.status === 'not-installed') {
    if (!manual && notInstalledShown) return
    notInstalledShown = true
    controller.toast(translationMessage(result), 'error', { label: tr('설정 열기'), run: () => { void window.morse.openTranslationSettings().catch(() => {}) } })
    return
  }
  if (manual) controller.toast(translationMessage(result, target), result.status === 'same-language' ? 'default' : 'error')
}
// One message's answer: shown, or let go (an automatic one is not asked again until the text changes, a failed one after a while).
function settle(key: string, source: string, result: TranslationResult): { manual: boolean } | null {
  const current = states.get(key)
  if (!current || current.source !== source || current.status !== 'loading') return null
  if (result.status === 'translated') states.set(key, { status: 'shown', manual: current.manual, source, text: result.text })
  else { states.delete(key); if (!current.manual) skip(key, source, result.status === 'failed') }
  return { manual: current.manual }
}

async function run(accountUid: string, chatId: string, message: ChatMessage, manual: boolean): Promise<void> {
  const key = keyOf(accountUid, chatId, message.id), source = translationText(message)
  const previous = states.get(key)
  if (previous && previous.source === source) {
    if (manual && !previous.manual) { states.set(key, { ...previous, manual: true }); emit() }
    return
  }
  states.set(key, { status: 'loading', manual, source }); emit()
  let result: TranslationResult
  if (manual) {
    const id = `${accountUid}\n${chatId}\n${message.id}`
    manualMessages.delete(id); manualMessages.set(id, { accountUid, chatId, message })
    if (manualMessages.size > 500) manualMessages.delete(manualMessages.keys().next().value!)
  }
  try { result = await window.morse.translateMessage(accountUid, chatId, message.id, roomTarget(accountUid, chatId)) } catch { result = { status: 'failed' } }
  const settled = settle(key, source, result)
  if (!settled) return
  emit()
  report(result, settled.manual, roomTarget(accountUid, chatId))
}

// Message menu «번역»: translate, or show the original again when the translation is on screen.
export function toggleTranslation(accountUid: string, chatId: string, message: ChatMessage, auto: boolean): Promise<void> {
  const key = keyOf(accountUid, chatId, message.id)
  if (translationShown(accountUid, chatId, message.id, translationText(message), auto)) {
    states.delete(key); dismissed.add(key); manualMessages.delete(`${accountUid}\n${chatId}\n${message.id}`); emit()
    return Promise.resolve()
  }
  dismissed.delete(key); skipped.delete(key)
  return run(accountUid, chatId, message, true)
}

// B343b: the message menu's «번역» / «원문 보기», one for a chat and a 1:1 inquiry room alike (the chat's path, B343·B356) —
// tdesktop offers it in any room, for any sender (history_view_context_menu.cpp:1901-1909). `room` is the translation
// key: a chat's id, or an inquiry room's inquiryQueueChatId (shared/translation.ts translationRoom). On this device's
// route the language gate decides first; the server's route offers it and answers «same language» itself.
// B-menu-now: the menu is made at once, from what is already known, as tdesktop decides «Translate» while it builds the
// menu (history_view_context_menu.cpp:1901-1910, Ui::SkipTranslate translate_box.cpp:491-520). On the server's route it
// is offered; on this device's route the language answer is asked while the message is on screen (learnTranslationGates)
// and kept per message — not yet known, «번역» is left out, as tdesktop leaves it out when it cannot tell.
export function translationMenuEntry(accountUid: string, room: string, message: ChatMessage, roomKind: string | undefined,
  route: TranslationRoute | undefined, auto: boolean): MenuEntry {
  if (!menuTranslatable(message, roomKind) || !translationAvailable(route)) return null
  const shown = translationShown(accountUid, room, message.id, translationText(message), auto)
  // #174 D15: with «번역 단추 보이기» off the menu offers no «번역» (tdesktop Ui::SkipTranslate, translate_box.cpp:496-498);
  // a translation already shown keeps «원문 보기».
  if (!shown && (!translateButtonShown() || !translationOffered(accountUid, room, message, route))) return null
  return { label: shown ? tr('원문 보기') : tr('번역'), icon: createElement(Languages, { size: 18 }), onSelect: () => { void toggleTranslation(accountUid, room, message, auto) } }
}
export function translateButtonShown(): boolean { return desktop.value?.preferences?.translateButton !== false }
// #119: on a translated message, «다른 언어로 번역…» chooses the room's language (tdesktop's translate bar «Translate to …»,
// history_view_translate_bar.cpp:441-456); every message translated by hand there goes into it again.
export function translateOtherEntry(accountUid: string, room: string, message: ChatMessage, auto: boolean): MenuEntry {
  if (!translationShown(accountUid, room, message.id, translationText(message), auto)) return null
  return { label: tr('다른 언어로 번역…'), icon: createElement(Languages, { size: 18 }), onSelect: () => showTranslateTargetBox(accountUid, room) }
}
const manualMessages = new Map<string, { accountUid: string; chatId: string; message: ChatMessage }>()
onRoomTargetChange(() => {
  for (const { accountUid, chatId, message } of [...manualMessages.values()]) void run(accountUid, chatId, message, true)
  emit()
})
// What this device's language helper said for a message's text, kept while that text stays (main keeps it by text too).
const gateAnswers = new Map<string, { source: string; differs: boolean }>(), gateAsking = new Set<string>()
const maxGateAnswers = 2000
function translationOffered(accountUid: string, room: string, message: ChatMessage, route: TranslationRoute | undefined): boolean {
  if (route === 'server') return true
  const answer = gateAnswers.get(keyOf(accountUid, room, message.id))
  if (answer?.source === translationText(message)) return answer.differs
  learnTranslationGates(accountUid, room, [message], undefined, route)
  return false
}
// The messages on screen ask once each, a couple at a time, so the menu finds its answer when it is opened.
export function learnTranslationGates(accountUid: string, room: string, messages: ChatMessage[], roomKind: string | undefined, route: TranslationRoute | undefined): void {
  if (route !== 'device') return
  for (const message of messages) {
    if (!menuTranslatable(message, roomKind)) continue
    const key = keyOf(accountUid, room, message.id), source = translationText(message)
    if (gateAnswers.get(key)?.source === source || gateAsking.has(key)) continue
    gateAsking.add(key)
    queue.push(async () => {
      try {
        const differs = await window.morse.translationGate(accountUid, room, message.id, roomTarget(accountUid, room)).catch(() => null)
        if (differs === null) return
        if (gateAnswers.size >= maxGateAnswers) gateAnswers.delete(gateAnswers.keys().next().value!)
        gateAnswers.set(key, { source, differs })
      } finally { gateAsking.delete(key) }
    })
  }
  pump()
}

function pump(): void {
  while (running < autoLimit && queue.length) {
    const job = queue.shift()!
    running++
    void job().catch(() => {}).finally(() => { running--; pump() })
  }
}
// "전체번역": received text on screen in another language is translated as it appears. B343: on the server's route the
// messages on screen go together, up to 20 in a request (tdesktop TranslateTracker::requestSome bunches what is visible,
// history_view_translate_tracker.cpp:273-306), and the server judges the language.
export function autoTranslate(accountUid: string, chatId: string, messages: ChatMessage[], server = false): void {
  if (server) { autoTranslateOnServer(accountUid, chatId, messages); return }
  for (const message of messages) {
    const key = keyOf(accountUid, chatId, message.id), source = translationText(message)
    if (dismissed.has(key) || leftAlone(key, source) || asking(key, source) || states.get(key)?.source === source) continue
    queued.set(key, source)
    queue.push(async () => {
      try {
        const differs = await window.morse.translationGate(accountUid, chatId, message.id, roomTarget(accountUid, chatId)).catch(() => null)
        if (!differs) { skip(key, source, differs === null); return }
        await run(accountUid, chatId, message, false)
      } finally { asked([key]) }
    })
  }
  pump()
}
function autoTranslateOnServer(accountUid: string, chatId: string, messages: ChatMessage[]): void {
  const room = `${accountUid}\n${chatId}`
  if (limitedRooms.has(room)) return
  const fresh = messages.filter(message => {
    const key = keyOf(accountUid, chatId, message.id), source = translationText(message)
    return !dismissed.has(key) && !leftAlone(key, source) && !asking(key, source) && states.get(key)?.source !== source
  })
  for (let start = 0; start < fresh.length; start += serverTranslationBatch) {
    const batch = fresh.slice(start, start + serverTranslationBatch).map(message => ({ id: message.id, key: keyOf(accountUid, chatId, message.id), source: translationText(message) }))
    for (const item of batch) { queued.set(item.key, item.source); states.set(item.key, { status: 'loading', manual: false, source: item.source }) }
    emit()
    queue.push(async () => {
      try {
        let results: Record<string, TranslationResult> = {}
        if (!limitedRooms.has(room)) {
          try { results = await window.morse.translateMessages(accountUid, chatId, batch.map(item => item.id), roomTarget(accountUid, chatId)) } catch { results = {} }
        }
        let limited: 'rate-limited' | 'day-limit' | null = null
        for (const item of batch) {
          const result = results[item.id] ?? { status: 'failed' as const }
          if (result.status === 'rate-limited' || result.status === 'day-limit') limited = result.status
          settle(item.key, item.source, result)
        }
        emit()
        // The server's rate: automatic translation stops in this room, said once (a press of «번역» still asks).
        if (limited && !limitedRooms.has(room)) { limitedRooms.add(room); report({ status: limited }, true) }
      } finally { asked(batch.map(item => item.key)) }
    })
  }
  pump()
}
export function resetAutoTranslation(): void { skipped.clear(); limitedRooms.clear(); notInstalledShown = false }
