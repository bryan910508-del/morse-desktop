import type { TranscriptResult } from './transcript'

// backlog #228 (the three apps' rule, review 12-06 14:2x; iOS MorseVoiceTranscriptLocale): a voice message is written out in
// the language its sender writes in this chat, when this Mac's speech recognition takes it — else in the app's, as before.
// Telegram transcribes on its server with no language asked (TelegramCore Transcription.swift:18-26); Morse's is the device's.
export const speakerTextLimit = 20
const speakerLettersMin = 12

// The sender's latest texts in the chat, newest first: up to 20, and only once they hold enough letters to tell.
export function speakerSample(texts: string[]): string {
  const sample = texts.slice(0, speakerTextLimit).map(text => text.trim()).filter(Boolean)
  const letters = sample.join('').match(/\p{L}/gu)?.length ?? 0
  return letters >= speakerLettersMin ? sample.join('\n') : ''
}

// The recognizer's locale for a language root ('ru', 'en' …): this Mac's own region first, then the usual one, then the
// first it has; one it does not recognize, or none known, is the app's (`fallback`).
const usual: Record<string, string> = { en: 'en-US', es: 'es-ES', pt: 'pt-BR', zh: 'zh-CN', fr: 'fr-FR', de: 'de-DE', ar: 'ar-SA', nl: 'nl-NL', it: 'it-IT' }
export function transcriptLocale(language: string | null, supported: string[], region: string | null, fallback: string): string {
  if (!language) return fallback
  const matching = supported.map(code => code.replace('_', '-')).filter(code => code.split('-')[0]!.toLowerCase() === language).sort()
  if (!matching.length) return fallback
  const own = region ? matching.find(code => code.endsWith(`-${region}`)) : undefined
  return own ?? (usual[language] && matching.includes(usual[language]!) ? usual[language]! : matching[0]!)
}

// backlog #228 v3 (review 12-07 09:48 ② · 09:5x, the three apps' rule — iOS 7160c1e4 MorseVoiceTranscriptLocale.candidates): the
// recognizer's own doubt chooses. The rule's language first; under a confidence of 0.5 the others this Mac takes, in turn — the
// sender's texts', the other side's, the app's, then ko · ru · en · ja — stopping at the first that clears it, else the most confident (Apple's recognizer is told one language;
// it does not find it). The person may also choose one (the transcript's «다른 언어로 텍스트 변환»).
export const transcriptConfidenceFloor = 0.5
// The languages the person may choose, by their own names (not translated).
export const transcriptLanguageNames = { ko: '한국어', en: 'English', ru: 'Русский', ja: '日本語' } as const
export function transcriptCandidates(rule: string | null, sender: string | null, others: string | null, app: string, supported: string[], region: string | null): string[] {
  const roots = [...new Set([rule, sender, others, app, 'ko', 'ru', 'en', 'ja'].filter((root): root is string => Boolean(root)))]
  return [...new Set(roots.map(root => transcriptLocale(root, supported, region, '')).filter(Boolean))]
}
export async function transcribeWithCandidates(candidates: string[], run: (locale: string) => Promise<TranscriptResult>): Promise<TranscriptResult> {
  let best: Extract<TranscriptResult, { status: 'ok' }> | null = null
  for (const candidate of candidates) {
    const result = await run(candidate)
    // No permission, or no recognizer at all: said at once — another language would not change it.
    if (result.status === 'denied' || result.status === 'unavailable') return best ?? result
    if (result.status !== 'ok') continue
    if ((result.confidence ?? 0) >= transcriptConfidenceFloor) return result
    if (!best || (result.confidence ?? 0) > (best.confidence ?? 0)) best = result
  }
  return best ?? { status: 'failed' }
}
