import { maxStoryAudioInputBytes, type StoryAudioHeaderInfo } from '../../shared/story-composer-audio'
import { tr } from '../../shared/i18n'
// Microsoft RIFF/WAVEFORMATEX: bounded PCM container inspection, no playback.
const invalid = (): never => { throw new Error(tr('이 소리 파일은 쓸 수 없어요. 15 MB보다 작은 WAV 파일을 골라 주세요.')) }
export function storyAudioHeaders(bytes: Buffer): StoryAudioHeaderInfo {
  if (bytes.length < 44 || bytes.length >= maxStoryAudioInputBytes || bytes.toString('latin1',0,4) !== 'RIFF' || bytes.readUInt32LE(4)+8 !== bytes.length || bytes.toString('latin1',8,12) !== 'WAVE') return invalid()
  let offset = 12, count = 0, format: { channels:1|2;sampleRate:number;bitsPerSample:8|16;block:number } | null = null, dataBytes: number | null = null
  while (offset < bytes.length) {
    if (++count > 4096 || bytes.length-offset < 8) return invalid()
    const kind = bytes.toString('latin1',offset,offset+4), size = bytes.readUInt32LE(offset+4), start = offset+8, end = start+size, next = end+(size%2)
    if (end > bytes.length || next > bytes.length) return invalid()
    if (kind === 'fmt ') {
      if (format || (size !== 16 && size !== 18) || bytes.readUInt16LE(start) !== 1 || (size === 18 && bytes.readUInt16LE(start+16) !== 0)) return invalid()
      const channels = bytes.readUInt16LE(start+2), sampleRate = bytes.readUInt32LE(start+4), byteRate = bytes.readUInt32LE(start+8), block = bytes.readUInt16LE(start+12), bitsPerSample = bytes.readUInt16LE(start+14)
      if ((channels !== 1 && channels !== 2) || (bitsPerSample !== 8 && bitsPerSample !== 16) || sampleRate < 8000 || sampleRate > 96000 || block !== channels*bitsPerSample/8 || byteRate !== sampleRate*block) return invalid()
      format = { channels,sampleRate,bitsPerSample,block }
    } else if (kind === 'data') {
      if (dataBytes !== null || size === 0) return invalid()
      dataBytes = size
    }
    offset = next
  }
  if (!format || dataBytes === null || dataBytes%format.block !== 0) return invalid()
  const frames = dataBytes/format.block, declaredDuration = frames/format.sampleRate
  if (!Number.isFinite(declaredDuration) || declaredDuration < .5 || declaredDuration > 600) throw new Error(tr('0.5초부터 10분까지의 소리만 넣을 수 있어요.'))
  return { format:'pcm-wav',mime:'audio/wav',channels:format.channels,sampleRate:format.sampleRate,bitsPerSample:format.bitsPerSample,frames,declaredDuration,dataBytes }
}
