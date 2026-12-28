import { useEffect, useState } from 'react'
import type { ChatMessage } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { transcriptLanguageNames } from '../../../shared/voice-transcript-locale'
import type { MenuEntry } from '../ui/popup-menu'
import { Box } from '../ui/layers'
import { controller } from '../app/ui'

// MorseVoiceTranscriptService: recognized once per message on this device and kept while the app runs (nothing is kept on
// disk, so a transcript made under an older rule is gone with the app that made it). One store for the row and the message
// menu: backlog #228 v3 (review 12-07 09:5x) writes it out again from the message's own menu, as iOS and Android do.
type Known = { status: 'ok' | 'denied' | 'failed' | 'unavailable'; text: string }
const transcripts = new Map<string, Known>()
const loading = new Set<string>(), expanded = new Set<string>(), listeners = new Set<() => void>()
const transcriptKey = (accountUid: string, chatId: string, messageId: string): string => `${accountUid}/${chatId}/${messageId}`
const changed = (): void => { for (const listener of listeners) listener() }

async function transcribe(accountUid: string, chatId: string, message: ChatMessage, language?: string): Promise<void> {
  const key = transcriptKey(accountUid, chatId, message.id)
  if (loading.has(key)) return
  loading.add(key); expanded.add(key); changed()
  // P2 gaps-79 V2 (iOS MorseVoiceTranscriptService.swift:334-336): writing out again that fails keeps the transcript there is.
  const kept = transcripts.get(key)?.status === 'ok' ? transcripts.get(key)! : null
  const failed = (status: Known['status']): void => { transcripts.set(key, kept ?? { status, text: '' }) }
  const id = crypto.randomUUID()
  try {
    const ready = await window.morse.openMedia(accountUid, chatId, { requestId: id, messageId: message.id, version: message.version, index: 0 })
    if (!ready.url) throw new Error('unavailable')
    const bytes = new Uint8Array(await (await fetch(ready.url)).arrayBuffer())
    const result = await window.morse.transcribeVoice(accountUid, bytes, chatId, message.id, language)
    bytes.fill(0)
    if (result.status === 'ok') transcripts.set(key, { status: 'ok', text: result.text }); else failed(result.status)
  } catch { failed('failed') }
  finally { void window.morse.closeMedia(accountUid, id).catch(() => {}); loading.delete(key); changed() }
}

export function useVoiceTranscript(accountUid: string, chatId: string, message: ChatMessage) {
  const key = transcriptKey(accountUid, chatId, message.id)
  const [, redraw] = useState(0)
  useEffect(() => { const listener = (): void => redraw(value => value + 1); listeners.add(listener); return () => { listeners.delete(listener) } }, [])
  const known = transcripts.get(key), busy = loading.has(key)
  const text = !known ? '' : known.status === 'ok' ? known.text : known.status === 'denied' ? tr('음성 인식 권한이 필요해요. 시스템 설정 → 개인정보 보호 및 보안 → 음성 인식에서 Morse를 허용해 주세요.')
    : known.status === 'unavailable' ? tr('이 Mac에서는 음성 인식을 사용할 수 없어요.') : tr('오류가 발생했어요')
  return { expanded: expanded.has(key), text, state: busy ? 'loading' as const : !known ? 'idle' as const : known.status === 'ok' ? 'ready' as const : 'error' as const,
    toggle: () => {
      if (!known && !busy) { void transcribe(accountUid, chatId, message); return }
      if (expanded.has(key)) expanded.delete(key); else expanded.add(key)
      changed()
    } }
}

// P2 gaps-88 C3: the transcript shown under a voice message, for the copy of chosen messages.
export function shownTranscript(accountUid: string, chatId: string, messageId: string): string {
  const key = transcriptKey(accountUid, chatId, messageId), known = transcripts.get(key)
  return known?.status === 'ok' && expanded.has(key) ? known.text : ''
}

// The menu's sign for writing a voice message out: sound bars (a waveform, not a speaker), drawn here.
export function SoundBars({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
    <path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10.5v3" />
  </svg>
}

// backlog #228 v3 (review 12-07 09:5x, iOS 7160c1e4 · Android 963a8fe3): the message menu's «다른 언어로 텍스트 변환», right
// after «번역», for a voice message already written out, outside secret chats → «변환할 언어» → written out again in that
// language, that message alone (contracts/voice-transcript-language-draft.md «덧»).
export function voiceTranscriptMenuEntry(accountUid: string, chatId: string, message: ChatMessage, roomKind: string | undefined): MenuEntry {
  const key = transcriptKey(accountUid, chatId, message.id)
  if (message.kind !== 'voice' || roomKind === 'secret' || message.encrypted || transcripts.get(key)?.status !== 'ok') return null
  if (loading.has(key)) return null
  return { label: tr('다른 언어로 텍스트 변환'), icon: <SoundBars size={18} />,
    onSelect: () => controller.showLayer(close => <Box title={tr('변환할 언어')} width={320} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
      <div className="peer-list">{(Object.keys(transcriptLanguageNames) as (keyof typeof transcriptLanguageNames)[]).map(id => <button key={id} type="button" className="settings-language" lang={id}
        onClick={() => { close(); void transcribe(accountUid, chatId, message, id) }}>{transcriptLanguageNames[id]}</button>)}</div>
    </Box>) }
}
