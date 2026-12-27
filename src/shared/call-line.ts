import { tr } from './i18n'

// #420 (contracts/420-app-tables.md §1): the line a voice call leaves in its 1:1 chat. The server writes it when the call ends, in the caller's name:
// type 'call', callOutcome, callSeconds, callKind; the room's row carries the same in lastSystemEvent.call. This is the one place that words it — the
// bubble, the list, a quote, the pinned bar and a notice all say the same — as tdesktop's MediaCall words a call from its reason and whose it is
// (data_media_types.cpp MediaCall::Text, HistoryItem::out). Nothing is thrown over a value this version does not know: the line is then «통화».
export type CallOutcome = 'answered' | 'missed' | 'cancelled' | 'busy' | 'declined' | 'failed'
const outcomes: readonly unknown[] = ['answered', 'missed', 'cancelled', 'busy', 'declined', 'failed']
// The server's isMissedCall (talky-shared morse-read-marker.js): news to the one called.
const missed: readonly unknown[] = ['missed', 'cancelled', 'busy']
export interface CallLine {
  outcome: CallOutcome | null
  // A voice call; false for a kind of a later version.
  voice: boolean
  seconds: number
  // This account called.
  out: boolean
}
export function callLine(outcome: unknown, seconds: unknown, out: boolean, kind: unknown = 'voice'): CallLine {
  return { outcome: outcomes.includes(outcome) ? outcome as CallOutcome : null, voice: kind === 'voice',
    seconds: Number.isSafeInteger(seconds) && (seconds as number) > 0 ? seconds as number : 0, out }
}
// Whether the line is unread for the one called and makes a notice: by its outcome alone, as the server counts it.
export function callIsNews(call: CallLine | undefined): boolean { return Boolean(call && !call.out && missed.includes(call.outcome)) }
// Drawn in red, and named «부재중 전화».
export function callMissed(call: CallLine | undefined): boolean { return callIsNews(call) && call!.voice }

function clock(seconds: number): string {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60, rest = String(seconds % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}
export function spokenTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60, rest = seconds % 60
  return [hours ? tr('{0}시간', [hours]) : '', minutes ? tr('{0}분', [minutes]) : '', rest ? tr('{0}초', [rest]) : ''].filter(Boolean).join(' ')
}
// `spoken`: for a screen reader, which reads «3:12» as a time of day.
export function callLineText(call: CallLine | undefined, spoken = false): string {
  if (!call?.voice || !call.outcome) return tr('통화')
  if (callMissed(call)) return tr('부재중 전화')
  switch (call.outcome) {
    case 'answered': return !call.seconds ? tr('음성 통화') : spoken ? tr('음성 통화, {0}', [spokenTime(call.seconds)]) : tr('음성 통화 · {0}', [clock(call.seconds)])
    case 'cancelled': return tr('취소한 통화')
    case 'busy': return tr('상대가 통화 중')
    case 'declined': return call.out ? tr('받지 않음', [], 'call') : tr('거절한 통화')
    case 'failed': return tr('연결하지 못함')
    default: return tr('받지 않음', [], 'call')
  }
}
