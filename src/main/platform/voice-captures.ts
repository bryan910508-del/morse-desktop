import { createHash,randomUUID } from 'node:crypto'
import { maxVoiceCaptureBytes,type VoiceCaptureTarget,type VoiceCaptureGrant,type VoiceCapturePreview,type VoiceKeepRequest } from '../../shared/voice-capture'
import { forwardMediaFormat } from '../media/forward-media-format'
import { leaveOutVideoMetadata } from '../media/capture-metadata'
import { trimAacVoice } from '../../shared/aac-trim'
import { channelMediaResponse } from '../media/channel-media-response'
import { tr } from '../../shared/i18n'
// #854: `same` asks only whether this is still the account it was made in, `drafts` whether a lock moves it to its chat's kept voice.
// #320: `stays` — it has no kept voice to go to, so once finished it waits as long as its room is open.
interface Owner {validate():void;same?():void;drafts?:boolean;stays?:boolean}
export type CaptureMedia='audio'|'video'
interface Capture {owner:Owner;target:VoiceCaptureTarget;phase:'reserved'|'recording'|'preview';permissionReady:boolean;expiresAt:number;timer:NodeJS.Timeout;bytes:Buffer|null;token:string|null;media:CaptureMedia;held?:'locked'|'back'}
export class VoiceCaptures {
  private current:Capture|null=null
  private generation=0
  generationToken():number{this.prune();if(this.current)throw new Error(tr('현재 음성 녹음을 먼저 닫아 주세요.'));return this.generation}
  constructor(private readonly revoked:(id:string)=>void,private readonly ended:(error:unknown)=>void=()=>{},private readonly drawing:(on:boolean)=>void=()=>{},private readonly rested:(id:string)=>void=()=>{}){}
  reserve(owner:Owner,target:VoiceCaptureTarget,expectedGeneration:number,media:CaptureMedia='audio'):VoiceCaptureGrant{
    this.prune();owner.validate();if(this.current || expectedGeneration!==this.generation)throw new Error(tr('현재 음성 녹음을 먼저 닫아 주세요.'));this.generation++
    const timer=setTimeout(()=>this.clear(target.id),120000);timer.unref();const expiresAt=Date.now()+120000
    this.current={owner,target,phase:'reserved',permissionReady:false,expiresAt,timer,bytes:null,token:null,media};return{...target,expiresAt}
  }
  restore(owner:Owner,target:VoiceCaptureTarget,raw:Uint8Array,expectedGeneration:number):VoiceCapturePreview{
    this.prune();owner.validate();if(this.current || expectedGeneration!==this.generation)throw new Error(tr('현재 음성 녹음을 먼저 닫아 주세요.'));this.generation++
    if(!(raw instanceof Uint8Array) || !raw.byteLength || raw.byteLength>=maxVoiceCaptureBytes)throw new Error(tr('녹음을 보내지 못했어요. 다시 녹음해 주세요.'))
    const bytes=Buffer.from(raw);let adopted=false
    try{
      forwardMediaFormat('voice',bytes);owner.validate();const token=randomUUID(),expiresAt=Date.now()+600000,timer=setTimeout(()=>this.clear(target.id),600000);timer.unref()
      this.current={owner,target,phase:'preview',permissionReady:false,expiresAt,timer,bytes,token,media:'audio'};adopted=true
      return{...target,expiresAt,url:`morse://app/__voice-capture/${token}`,bytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')}
    }finally{if(!adopted)bytes.fill(0)}
  }
  private require(target:VoiceCaptureTarget,held=false):Capture{this.prune();const current=this.current;if(!current || current.target.id!==target.id || current.target.chatId!==target.chatId)throw new Error(tr('음성 녹음이 종료되었거나 대화가 변경되었습니다.'));if(held)this.alive(current);else current.owner.validate();return current}
  permissionReady(target:VoiceCaptureTarget):void{const current=this.require(target);if(current.phase!=='reserved')throw new Error(tr('녹음 준비 상태가 다릅니다.'));current.permissionReady=true}
  // The camera only for a video message's grant; the microphone for either.
  permissionAllowed(media:CaptureMedia='audio'):boolean{this.prune();const current=this.current;return !!current && current.phase==='reserved' && current.permissionReady && (media==='audio' || current.media==='video')}
  mediaOf(target:VoiceCaptureTarget):CaptureMedia{return this.require(target,true).media}
  activate(target:VoiceCaptureTarget):VoiceCaptureGrant{const current=this.require(target);if(current.phase!=='reserved' || !current.permissionReady)throw new Error(tr('마이크 권한을 먼저 확인해 주세요.'));current.phase='recording';if(current.media==='video')this.drawing(true);this.expire(current,65000);return{...target,expiresAt:current.expiresAt}}
  finish(target:VoiceCaptureTarget,raw:unknown):VoiceCapturePreview{
    const current=this.require(target,true);if(current.phase!=='recording' || !(raw instanceof Uint8Array) || !raw.byteLength || raw.byteLength>=maxVoiceCaptureBytes)throw new Error(tr('녹음을 보내지 못했어요. 다시 녹음해 주세요.'))
    const bytes=Buffer.from(raw);let adopted=false
    // #959: the recorder writes when it was made; what is heard here is what goes.
    leaveOutVideoMetadata(bytes)
    try{forwardMediaFormat('voice',bytes);this.alive(current);if(this.current!==current)throw new Error(tr('음성 녹음이 변경되었습니다.'));current.phase='preview';current.bytes=bytes;current.token=randomUUID();this.expire(current,600000);adopted=true;return{...target,expiresAt:current.expiresAt,url:`morse://app/__voice-capture/${current.token}`,bytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')}}finally{if(!adopted)bytes.fill(0)}
  }
  // A channel inquiry sends its recording at once, without a preview: the recording ends here, and so does the microphone grant.
  complete(target:VoiceCaptureTarget):void{const current=this.require(target,true);if(current.phase!=='recording')throw new Error(tr('녹음 상태를 다시 확인해 주세요.'));this.clear(target.id);if(current.media==='video'){this.endedVideos.set(target.id,target.chatId);if(this.endedVideos.size>50)this.endedVideos.delete(this.endedVideos.keys().next().value!)}}
  // #587: the video messages that have ended, which their recorder may send again after a refusal.
  // #869: more than one: a room's may still wait there while another room's is recorded.
  private readonly endedVideos=new Map<string,string>()
  completed(target:VoiceCaptureTarget):boolean{return this.endedVideos.get(target.id)===target.chatId}
  private expire(current:Capture,ms:number):void{clearTimeout(current.timer);current.expiresAt=Date.now()+ms;if(current.held==='locked' && current.phase==='preview')return;current.timer=setTimeout(()=>{if(!this.longer(current))this.clear(current.target.id)},ms);current.timer.unref()}
  private longer(current:Capture):boolean{
    if(current.phase!=='preview' || !current.owner.stays)return false
    try{current.owner.validate()}catch{return false}
    this.expire(current,600000);return true
  }
  // #532 (tdesktop applyTrimBeforeSend): the previewed recording cut to [from, to] on AAC frame boundaries, without
  // encoding again (aac-trim.ts). It takes the recording's place, under a new preview address; the old bytes are wiped.
  trim(target:VoiceCaptureTarget,sha256:string,from:number,to:number):{capture:VoiceCapturePreview;duration:number}{
    const current=this.require(target);if(current.phase!=='preview' || current.media!=='audio' || !current.bytes || createHash('sha256').update(current.bytes).digest('hex')!==sha256)throw new Error(tr('지금은 할 수 없어요. 다시 시도해 주세요.'))
    if(typeof from!=='number' || typeof to!=='number')throw new Error(tr('자를 구간을 다시 골라 주세요.'))
    let cut:ReturnType<typeof trimAacVoice>;try{cut=trimAacVoice(current.bytes,from,to)}catch{throw new Error(tr('자를 구간을 다시 골라 주세요.'))}
    const bytes=Buffer.from(cut.bytes);forwardMediaFormat('voice',bytes);current.owner.validate();if(this.current!==current){bytes.fill(0);throw new Error(tr('음성 녹음이 변경되었습니다.'))}
    current.bytes.fill(0);current.bytes=bytes;current.token=randomUUID();this.expire(current,600000)
    return{capture:{...target,expiresAt:current.expiresAt,url:`morse://app/__voice-capture/${current.token}`,bytes:bytes.byteLength,sha256:createHash('sha256').update(bytes).digest('hex')},duration:cut.duration}
  }
  forSend(target:VoiceCaptureTarget,sha256:string):Uint8Array{const current=this.require(target);if(current.phase!=='preview' || !current.bytes || createHash('sha256').update(current.bytes).digest('hex')!==sha256)throw new Error(tr('지금은 할 수 없어요. 다시 시도해 주세요.'));return new Uint8Array(current.bytes)}
  response(token:string,request:Request):Response{this.prune();const current=this.current;if(!current || current.phase!=='preview' || current.token!==token || !current.bytes)return new Response(null,{status:404});const validate=():void=>{current.owner.validate();if(this.current!==current || current.expiresAt<=Date.now())throw new Error(tr('음성 미리 듣기가 종료되었습니다.'))};try{return channelMediaResponse(current.bytes,'audio/mp4',request,validate)}catch{return new Response(null,{status:403})}}
  clear(id?:string):void{this.generation++;const current=this.current;if(!current || (id && current.target.id!==id))return;this.current=null;clearTimeout(current.timer);current.bytes?.fill(0);if(current.media==='video' && current.phase==='recording')this.drawing(false);this.revoked(current.target.id)}
  // #854: the app's or the computer's lock ends what is being recorded, and throws nothing away. The window stops the devices at once and hands over what
  // it has: a chat's voice goes to the chat's kept voice (keep), an inquiry's and a video message wait in their bars. Nothing is heard or sent meanwhile
  // (owner.validate). The app's own lock takes the bars away: the window keeps what was in them till their rooms are drawn again (#869, resting-recording.ts).
  lock():void{
    const current=this.current
    if(!current || current.phase==='reserved' || !current.owner.same){this.clear();return}
    if(current.held==='locked')return
    current.held='locked';clearTimeout(current.timer)
    // Not handed over in this time: the window is gone or stuck.
    if(current.phase==='recording')this.expire(current,10000)
    this.rested(current.target.id)
  }
  // The time a preview may wait starts over: under the lock it could not be listened to.
  unlock():void{const current=this.current;if(current?.held!=='locked')return;current.held='back';if(current.phase==='preview')this.expire(current,600000)}
  isHeld(target:VoiceCaptureTarget):boolean{const current=this.current;return !!current?.held && current.target.id===target.id && current.target.chatId===target.chatId}
  // Under a lock, and until its room has opened again after it, only the account is asked for.
  private alive(current:Capture):void{
    if(!current.held){current.owner.validate();return}
    if(current.held==='back')try{current.owner.validate();delete current.held;return}catch{/* Its room is still coming back. */}
    current.owner.same!()
  }
  // The recording a lock came upon, for its chat's kept voice: what the window has just stopped (raw) or what was being listened to, cut as its handles stood.
  keep(target:VoiceCaptureTarget,raw:Uint8Array|null,request:VoiceKeepRequest):{bytes:Uint8Array;sha256:string;duration:number}{
    const current=this.require(target,true);if(!current.owner.drafts)throw new Error(tr('녹음 상태를 다시 확인해 주세요.'))
    if(current.phase==='recording')this.finish(target,raw)
    if(!current.bytes)throw new Error(tr('녹음 상태를 다시 확인해 주세요.'))
    const cut=request.from===undefined?null:trimAacVoice(current.bytes,request.from,request.to!),bytes=new Uint8Array(cut?cut.bytes:current.bytes)
    return{bytes,sha256:createHash('sha256').update(bytes).digest('hex'),duration:Math.min(60,cut?cut.duration:request.duration)}
  }
  // The app is quitting: what still records ends now, not when the accounts have closed. One already heard or on its way is left.
  endRecording():void{if(this.current && this.current.phase!=='preview')this.clear(this.current.target.id)}
  prune():void{const current=this.current;if(current){try{this.alive(current);if(current.expiresAt<=Date.now() && current.held!=='locked' && !this.longer(current)){this.ended(new Error('expired'));this.clear(current.target.id)}}catch(error){this.ended(error);this.clear(current.target.id)}}}
}
