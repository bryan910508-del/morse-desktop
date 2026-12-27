import { object,identifier } from './validation'
import { backgroundPhotoId } from './chat-background'
import { tr } from './i18n'
export const voiceCaptureMime='audio/mp4;codecs=mp4a.40.2'
export const maxVoiceCaptureBytes=4*1024*1024
export interface VoiceCaptureTarget {id:string;chatId:string}
export interface VoiceCaptureGrant extends VoiceCaptureTarget {expiresAt:number}
export interface VoiceCapturePreview extends VoiceCaptureGrant {url:string;bytes:number;sha256:string}
export function voiceCaptureTarget(raw:unknown):VoiceCaptureTarget{const v=object(raw);if(Object.keys(v).some(k=>!['id','chatId'].includes(k)))throw new Error(tr('현재 음성 녹음 대화를 확인해 주세요.'));return{id:backgroundPhotoId(v.id),chatId:identifier(v.chatId)}}
// #854: a recording a lock came upon, on its way to its chat's kept voice: its length, and the part between its handles.
export interface VoiceKeepRequest {duration:number;from?:number;to?:number}
export function voiceKeepRequest(raw:unknown):VoiceKeepRequest{
  const v=object(raw),number=(value:unknown):value is number=>typeof value==='number' && Number.isFinite(value)
  if(Object.keys(v).some(k=>!['duration','from','to'].includes(k)) || !number(v.duration) || v.duration<.5 || v.duration>60 || (v.from===undefined)!==(v.to===undefined) || (v.from!==undefined && (!number(v.from) || !number(v.to))))throw new Error(tr('녹음 상태를 다시 확인해 주세요.'))
  return{duration:v.duration,...(v.from===undefined?{}:{from:v.from as number,to:v.to as number})}
}
