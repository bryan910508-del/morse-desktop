// #532 (tdesktop ListenWrap: canTrim, TrimLeft / TrimRight): the stopped recording's range, between two handles on its
// waveform. Offered from two seconds; the handles never come closer than a second, the shortest message the cut makes.
export const minTrimSeconds = 1
export interface TrimRange { from: number; to: number }
export const canTrimVoice = (duration: number): boolean => duration >= 2
export function moveTrimHandle(range: TrimRange, side: 'from' | 'to', at: number, duration: number): TrimRange {
  return side === 'from'
    ? { from: Math.max(0, Math.min(at, range.to - minTrimSeconds)), to: range.to }
    : { from: range.from, to: Math.min(duration, Math.max(at, range.from + minTrimSeconds)) }
}
// Nothing cut: sent as recorded.
export const trimmedWhole = (range: TrimRange, duration: number): boolean => range.from <= .001 && range.to >= duration - .001
// The waveform: the loudest sample of each slice, the loudest bar 1.
export function voicePeaks(samples: Float32Array, bars: number): number[] {
  const peaks = Array.from({ length: bars }, (_, index) => {
    let peak = 0
    for (let at = Math.floor(index * samples.length / bars), end = Math.floor((index + 1) * samples.length / bars); at < end; at++) peak = Math.max(peak, Math.abs(samples[at]!))
    return peak
  })
  const loudest = Math.max(...peaks)
  return peaks.map(peak => loudest > 0 ? Math.round(peak / loudest * 1000) / 1000 : 0)
}
// The decoded recording's waveform, read from its preview address.
export async function decodedPeaks(url: string, bars: number, signal: AbortSignal): Promise<number[]> {
  const bytes = await (await fetch(url, { signal })).arrayBuffer()
  const context = new OfflineAudioContext(1, 1, 48000)
  const audio = await context.decodeAudioData(bytes)
  return voicePeaks(audio.getChannelData(0), bars)
}
