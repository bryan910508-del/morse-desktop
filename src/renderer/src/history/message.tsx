// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { memo, useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react'
import { Camera, Check, CircleAlert, Clock3, Download, File as FileIcon, Image as ImageIcon, LockKeyhole, Megaphone, MessageSquareText, MessageSquareWarning, Mic, NotebookPen, Pause, Pin, Play, X } from 'lucide-react'
import type { ChatMessage, ReplyPreview } from '../../../shared/model'
import { StickerVideo } from './sticker-video'
import { learnStickerId } from './sticker-favourite'
import { deliveryFailed, type LocalOutgoing } from '../../../shared/delivery'
import { translationText } from '../../../shared/translation'
import type { MessageStorySource } from '../../../shared/message-story-source'
import { positionMilliseconds } from '../../../shared/model'
import { decodeMemoNote } from '../../../shared/memo-note'
import { messageKindLabel, unsupportedMessageNotice } from '../../../shared/message-kinds'
import { bytes, duration as formatDuration, errorText, messageTime } from '../app/format'
import { RoundCheck, Spinner } from '../ui/controls'
import { pointFor } from '../ui/popup-menu'
import { ForwardedHeader } from './forwarded-header'
import { localMediaMessage, sendingProgress } from './local-media'
import { QueuedVoicePlay } from './voice-record'
import { UserAvatar } from '../ui/user-avatar'
import { useTranslation } from '../app/translations'
import { useDesktop, useDesktopEvent } from '../app/store'
import { controller } from '../app/ui'
import { endPlayback, isCurrentPlayback, startPlayback } from './playback-bar'
import { waveSeekFraction } from './voice-seek'
import { onMessageText } from './text-point'
import { showReactionPeople } from './reaction-people'
import { showStickerPackSheet } from './sticker-pack-sheet'
import { emojiOnlyFontSize, emojiOnlyText, LinkCard, linkCardFor, LinkedText } from './linked-text'
import { PollCard } from './attachment-cards'
import { locale, tr } from '../../../shared/i18n'
import { coverEdge } from '../../../shared/photo-sizes'
import { nextPhotoLoad, photoLoadAsks, photoLoadStart, photoLoadView, type PhotoLoadEvent } from './photo-load'
import { systemNoticeShortcut } from '../../../shared/system-notices'
import { showSessionsBox } from '../settings/security-boxes'
import { showTwoStepBox } from '../settings/two-step-box'
import { albumPlaceholder } from '../../../shared/media-metadata'
import { albumMosaic, singleMediaWidth } from './album-mosaic'
import { fileKey, setFileState } from './file-states'
import type { FileState } from '../../../shared/media'
import { serverTimeNow } from '../app/server-time'

export interface MessageLayout { date: boolean; unread: boolean; top: boolean; bottom: boolean; name: boolean; photo: boolean; gutter: boolean; roomOnly: boolean }

function rowClass(own: boolean, layout: Pick<MessageLayout, 'top' | 'bottom'>, extra = ''): string {
  return `history-message ${own ? 'own' : 'peer'}${layout.top ? ' attached-top' : ''}${layout.bottom ? ' attached-bottom' : ''}${extra}`
}

// A message still on its way quotes the same original the same way (B46); it has nowhere to jump yet, so onOpen is left out.
function ReplyQuote({ preview, onOpen }: { preview: ReplyPreview; onOpen?(): void }) {
  // B354: an original deleted for everyone or for me is «삭제된 메시지», with no name or excerpt and nowhere to go —
  // tdesktop history_view_reply.cpp:715-725 (lng_deleted_message).
  if (preview.state !== 'ready') return <button type="button" className="bubble-quote" aria-disabled tabIndex={-1} onClick={event => event.stopPropagation()}><strong>{tr('답장')}</strong><span className="ellipsis">{preview.state === 'loading' ? tr('원본을 불러오는 중…') : preview.state === 'error' ? tr('원본을 확인하지 못했습니다.') : tr('삭제된 메시지')}</span></button>
  // B409: the same element whether it can open the original yet or not (a message on its way has nowhere to jump), so the
  // server's copy keeps the quote the row already drew.
  return <button type="button" className="bubble-quote" onClick={event => { event.stopPropagation(); onOpen?.() }} title={onOpen ? tr('원본 메시지로 이동') : undefined}
    aria-disabled={onOpen ? undefined : true} tabIndex={onOpen ? undefined : -1}>
    {/* The quote is the original's own one-line preview and nothing else, as Telegram's is
        (HistoryView::Reply draws item->toPreview). ReplyContext.originalPreview already begins it with
        the kind's name, so naming the kind again here read «사진 · 사진 · 사진 설명». */}
    <strong className="ellipsis">{preview.senderName}</strong><span className="ellipsis">{preview.text}</span>
  </button>
}

function StorySource({ source }: { source: MessageStorySource }) {
  if (source.status !== 'ready') return <div className="bubble-quote story"><strong><Camera size={13} />{' '}{tr('스토리')}</strong><span>{tr('스토리 정보를 확인하지 못했습니다')}</span></div>
  return <div className="bubble-quote story" title={source.expiresAt ? tr('만료 {0}', [new Date(source.expiresAt).toLocaleString(locale())]) : undefined}>
    <strong className="ellipsis"><Camera size={13} /> {source.ownerType === 'channel' ? tr('채널 스토리') : tr('스토리')} · {source.ownerName}</strong>
    <span className="ellipsis">{source.expiresAt !== null && source.expiresAt < serverTimeNow() ? tr('만료된 스토리에 대한 답장') : tr('스토리에 대한 답장')}</span>
  </div>
}

function VoicePlayer({ accountUid, chatId, message, own }: { accountUid: string; chatId: string; message: ChatMessage; own: boolean }) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle')
  const [progress, setProgress] = useState(0)
  // ⑨: the point a press on the waveform is at, while it is held (tdesktop setSeekingCurrent).
  const [seeking, setSeeking] = useState<number | null>(null)
  const audio = useRef<HTMLAudioElement | null>(null), request = useRef<string | null>(null)
  const samples = message.mediaMetadata?.voiceWaveform ?? [], seconds = message.mediaMetadata?.voiceDuration
  const bars = Array.from({ length: 36 }, (_, index) => {
    if (!samples.length) return .25
    const start = Math.floor(index * samples.length / 36), end = Math.max(start + 1, Math.floor((index + 1) * samples.length / 36))
    return Math.max(...samples.slice(start, end), 0)
  })
  useEffect(() => () => {
    audio.current?.pause(); endPlayback(audio.current)
    const id = request.current; if (id) void window.morse.closeMedia(accountUid, id).catch(() => {})
  }, [accountUid])
  async function toggle(): Promise<void> {
    const current = audio.current
    if (state === 'playing' && current) { current.pause(); return }
    if (state === 'paused' && current) { startPlayback({ chatId, messageId: message.id, kind: 'voice', element: current }); void current.play().catch(() => setState('error')); return }
    const id = crypto.randomUUID(); request.current = id; setState('loading')
    try {
      const ready = await window.morse.openMedia(accountUid, chatId, { requestId: id, messageId: message.id, version: message.version, index: 0 })
      if (request.current !== id || !ready.url) return
      const element = new Audio(ready.url)
      element.ontimeupdate = () => setProgress(element.duration ? element.currentTime / element.duration : 0)
      element.onplay = () => setState('playing')
      element.onpause = () => setState('paused')
      element.onended = () => { setState('paused'); setProgress(0) }
      element.onerror = () => setState('error')
      audio.current = element
      startPlayback({ chatId, messageId: message.id, kind: 'voice', element })
      await element.play()
    } catch { if (request.current === id) setState('error') }
  }
  const transcript = useTranscript(accountUid, chatId, message)
  // ⑨ (tdesktop history_view_document.cpp:1391-1407): the waveform seeks only the voice message in the player, played
  // or paused there, not one ended or closed.
  const seekable = Boolean(audio.current && isCurrentPlayback(audio.current) && !audio.current.ended)
  const shown = seeking ?? progress
  // B51: voice to text is a Mac helper; where there is none the button is left out.
  const canTranscribe = useDesktop(snapshot => snapshot?.onDevice.voiceToText ?? false)
  return <div className="voice-message-wrap" onClick={event => event.stopPropagation()}>
  <div className={`voice-message${own ? ' own' : ''}`}>
    <button type="button" className="voice-message-play" aria-label={state === 'playing' ? tr('일시 정지') : tr('재생')} disabled={!message.attachments?.[0]?.available} onClick={() => { void toggle() }}>
      {state === 'loading' ? <Spinner size={18} /> : state === 'playing' ? <Pause size={20} /> : <Play size={20} />}
    </button>
    <span className="voice-message-body">
      <span className={`voice-message-wave${seekable ? ' seekable' : ''}`} aria-hidden="true"
        onPointerDown={event => { if (!seekable) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setSeeking(waveSeekFraction(event.clientX, event.currentTarget.getBoundingClientRect())) }}
        onPointerMove={event => { if (seeking !== null) setSeeking(waveSeekFraction(event.clientX, event.currentTarget.getBoundingClientRect())) }}
        onPointerUp={event => { if (seeking === null) return; const at = waveSeekFraction(event.clientX, event.currentTarget.getBoundingClientRect()); setSeeking(null)
          const element = audio.current
          if (element && isCurrentPlayback(element) && Number.isFinite(element.duration) && element.duration > 0) { element.currentTime = at * element.duration; setProgress(at) } }}
        onPointerCancel={() => setSeeking(null)}>{bars.map((value, index) => <i key={index} className={index / bars.length < shown ? 'played' : undefined} style={{ height: `${Math.round(3 + value * 17)}px` }} />)}</span>
      <small>{state === 'error' ? tr('재생할 수 없습니다') : seconds !== undefined ? formatDuration(seconds) : tr('음성 메시지')}</small>
    </span>
    {/* MorseChatUIKitNativeMediaBubbleRow sttButton: the voice message's words under it. */}
    {canTranscribe && <button type="button" className={`voice-transcribe${transcript.expanded ? ' active' : ''}`} aria-label={tr('텍스트로 보기')} disabled={!message.attachments?.[0]?.available || transcript.state === 'loading'}
      onClick={() => transcript.toggle()}>{transcript.state === 'loading' ? <Spinner size={14} /> : transcript.state === 'error' ? <MessageSquareWarning size={16} /> : <MessageSquareText size={16} />}</button>}
  </div>
  {transcript.expanded && transcript.state !== 'loading' && <p className="voice-transcript selectable">{transcript.text}</p>}
  </div>
}

// MorseVoiceTranscriptService: recognized once per message on this device and kept while the app runs.
const transcripts = new Map<string, { status: 'ok' | 'denied' | 'failed' | 'unavailable'; text: string }>()
function useTranscript(accountUid: string, chatId: string, message: ChatMessage) {
  const key = `${accountUid}/${chatId}/${message.id}`
  const [expanded, setExpanded] = useState(false), [loading, setLoading] = useState(false), [, redraw] = useState(0)
  const known = transcripts.get(key)
  async function run(): Promise<void> {
    setLoading(true)
    const id = crypto.randomUUID()
    try {
      const ready = await window.morse.openMedia(accountUid, chatId, { requestId: id, messageId: message.id, version: message.version, index: 0 })
      if (!ready.url) throw new Error('unavailable')
      const bytes = new Uint8Array(await (await fetch(ready.url)).arrayBuffer())
      const result = await window.morse.transcribeVoice(accountUid, bytes)
      bytes.fill(0)
      transcripts.set(key, result.status === 'ok' ? { status: 'ok', text: result.text } : { status: result.status, text: '' })
    } catch { transcripts.set(key, { status: 'failed', text: '' }) }
    finally { void window.morse.closeMedia(accountUid, id).catch(() => {}); setLoading(false); redraw(value => value + 1) }
  }
  const text = !known ? '' : known.status === 'ok' ? known.text : known.status === 'denied' ? tr('음성 인식 권한이 필요해요. 시스템 설정 → 개인정보 보호 및 보안 → 음성 인식에서 Morse를 허용해 주세요.')
    : known.status === 'unavailable' ? tr('이 Mac에서는 음성 인식을 사용할 수 없어요.') : tr('오류가 발생했어요')
  return { expanded, text, state: loading ? 'loading' as const : !known ? 'idle' as const : known.status === 'ok' ? 'ready' as const : 'error' as const,
    toggle: () => { if (!known && !loading) { setExpanded(true); void run() } else setExpanded(value => !value) } }
}

// Telegram's round video message (history_view_gif.cpp, isVideoMessage): the square video cut to a
// circle no wider than maxVideoMessageSize (240px), its length at the bottom. A press does not open the
// viewer - ResolveDocument hands a video message to Media::Player::playPause - so it plays right in the
// bubble with sound, a ring round the edge showing how far it has gone. Its thumbnail follows the same
// blur rule as any video's (sharp from 240px).
function RoundVideo({ accountUid, chatId, message }: { accountUid: string; chatId: string; message: ChatMessage }) {
  const part = message.attachments?.[0]
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle')
  const [url, setUrl] = useState<string | null>(null)
  const [position, setPosition] = useState({ at: 0, length: 0 })
  const [sharp, setSharp] = useState(false)
  const video = useRef<HTMLVideoElement | null>(null), request = useRef<string | null>(null)
  const thumb = message.mediaMetadata?.thumbData ?? '', seconds = message.mediaMetadata?.videoDuration ?? 0
  useEffect(() => () => {
    video.current?.pause(); endPlayback(video.current)
    const id = request.current; if (id) void window.morse.closeMedia(accountUid, id).catch(() => {})
  }, [accountUid])
  useEffect(() => {
    const element = video.current
    if (!url || !element) return
    startPlayback({ chatId, messageId: message.id, kind: 'round', element })
    void element.play().catch(() => setState('error'))
  }, [url])
  async function toggle(): Promise<void> {
    const current = video.current
    if (state === 'playing' && current) { current.pause(); return }
    if (state === 'paused' && current) { startPlayback({ chatId, messageId: message.id, kind: 'round', element: current }); void current.play().catch(() => setState('error')); return }
    if (state === 'loading' || !part?.available) return
    const id = crypto.randomUUID(); request.current = id; setState('loading')
    try {
      const ready = await window.morse.openMedia(accountUid, chatId, { requestId: id, messageId: message.id, version: message.version, index: 0 })
      if (request.current !== id) return
      if (!ready.url) { setState('error'); return }
      setUrl(ready.url)
    } catch { if (request.current === id) setState('error') }
  }
  const length = Number.isFinite(position.length) && position.length > 0 ? position.length : seconds
  const progress = length ? Math.min(1, position.at / length) : 0
  const shown = state === 'playing' || state === 'paused' ? Math.max(0, Math.ceil(length - position.at)) : seconds
  const ring = 2 * Math.PI * 48
  return <button type="button" className={`round-video ${state}`} disabled={!part?.available} aria-label={state === 'playing' ? tr('일시 정지') : tr('원형 영상 재생')}
    onClick={event => { event.stopPropagation(); void toggle() }}>
    {thumb && <img className={`round-video-thumb${sharp ? ' sharp' : ''}`} src={`data:image/jpeg;base64,${thumb}`} alt="" aria-hidden="true"
      onLoad={event => { const image = event.currentTarget; setSharp(image.naturalWidth >= 240 || image.naturalHeight >= 240) }} />}
    {url && <video ref={element => { video.current = element }} src={url} playsInline preload="auto"
      onPlay={() => setState('playing')} onPause={() => setState(current => current === 'playing' ? 'paused' : current)}
      onTimeUpdate={event => { const element = event.currentTarget; setPosition({ at: element.currentTime, length: element.duration }) }}
      onEnded={event => { const element = event.currentTarget; element.currentTime = 0; setPosition({ at: 0, length: element.duration }); setState('paused') }}
      onError={() => setState('error')} />}
    <svg className="round-video-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="48" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - progress) }} />
    </svg>
    {state !== 'playing' && <span className="round-video-icon">{state === 'loading' ? <Spinner size={24} /> : <Play size={30} />}</span>}
    <span className="round-video-time">{state === 'error' ? tr('재생할 수 없습니다') : formatDuration(shown)}</span>
  </button>
}

// Telegram's automatic media download: a photo fills its tile as soon as it arrives, and a press
// still opens the full-size view. Anything else, and a photo with the preference off, keeps the tile.
export function MediaTile({ accountUid, chatId, message, part, label, single, ratio, shape = 'fixed', place, grid = false, onOpen }: {
  accountUid: string; chatId: string; message: ChatMessage; part: NonNullable<ChatMessage['attachments']>[number]
  label: string; single: boolean; ratio: number | null
  // B364 §4-5 5: a cell of the shared-media grid, which may take a server copy a little under its size.
  grid?: boolean
  // Its place in an album's mosaic, in hundredths of the group (albumMosaic).
  place?: { left: number; top: number; width: number; height: number }
  // 'natural': the shape given only holds the place; once the picture is there it keeps its own, as Telegram's does.
  shape?: 'fixed' | 'natural'
  onOpen(message: ChatMessage, index: number): void
}) {
  const [preview, setPreview] = useState<string | null>(null)
  const [fetched, setFetched] = useState('')
  const tile = useRef<HTMLButtonElement>(null)
  const ownRatio = photoRatio(message.mediaMetadata, part.index, (message.attachments?.length ?? 1) > 1)
  // Telegram Desktop blurs a photo until its full size is there (Photo::prepareImageCacheWithLarge),
  // but a video only while its thumbnail is under 240px both ways (Gif, kUseNonBlurredThreshold): the
  // 320px thumbnail a Telegram client sends shows sharp, in its low resolution.
  const [sharpThumb, setSharpThumb] = useState(false)
  // Telegram draws a circled download arrow on a photo it has not fetched and a cancel with a radial
  // ring while it fetches (history_view_photo.cpp: historyFileThumbDownload / historyFileThumbCancel),
  // so a picture held back by the automatic download setting can be asked for where it is. Pressing it
  // fetches it into the bubble; once it is there, pressing opens it. B573: asked · held · stopped move together
  // (photo-load.ts) — a load that answers with nothing, pressed for or not, leaves the arrow, never a ring.
  const [load, setLoad] = useState(photoLoadStart)
  const step = (event: PhotoLoadEvent): void => setLoad(state => nextPhotoLoad(state, event))
  const { asked, held, stopped, refused } = load
  // B573 덧: the screen's protection lifting asks a refused picture again (photo-load.ts).
  useDesktopEvent(event => { if (event.type === 'background-photo-availability' && event.available) step('available') })
  const showable = part.kind === 'image' && part.available && !part.blind
  // Telegram draws the tiny placeholder that came with the message, blurred, until the picture
  // itself is there. A message carrying none is the case Telegram answers by asking the server for
  // the small size whatever the preference says, so a photo is never a blank tile; Morse keeps no
  // small size, so the main process fetches the picture once and keeps only a 32px placeholder.
  // B310ⓑ: each photo of an album its own (thumbDatas[i]); the first falls back to thumbData; any other without one is
  // filled and fetched as before — not drawn with the first photo's colours.
  const carried = albumPlaceholder(message.mediaMetadata, part.index)
  const wantedThumb = held && !asked && !carried && showable
  // Every photo is asked for once; main answers with nothing when this room's limit holds it back, and
  // the person's own press asks again without one.
  useEffect(() => {
    // B573: the automatic load is asked once; after it answered nothing only a press asks again.
    if (!showable || preview || !photoLoadAsks({ asked, held, stopped, refused })) return
    let alive = true
    // B364: the device pixels the picture must have to fill this tile (aspect-fill long side × devicePixelRatio, TA
    // getClosestPhotoSizeWithSize · TI representationForDisplayAtSize); main picks the smallest server copy that
    // covers it, else the original. A tile not laid out yet asks for the original.
    const box = tile.current?.getBoundingClientRect()
    const fit = box ? coverEdge(box.width, box.height, ownRatio, window.devicePixelRatio || 1) : 0
    void window.morse.photoPreview(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index,
      ...(fit > 0 ? { fit } : {}), ...(grid ? { grid } : {}) }, asked)
      .then(next => { if (!alive) return; if (next) setPreview(next); else step('answered-none') }).catch(() => { if (alive) step('refused') })
    return () => { alive = false }
  }, [showable, asked, held, stopped, refused, preview, accountUid, chatId, message.id, message.version, part.index, ownRatio, grid])
  useEffect(() => {
    if (!wantedThumb || fetched) return
    let alive = true
    void window.morse.photoThumb(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index })
      .then(next => { if (alive && next) setFetched(next) }).catch(() => {})
    return () => { alive = false }
  }, [wantedThumb, fetched, accountUid, chatId, message.id, message.version, part.index])
  const placeholder = preview || part.blind ? '' : carried || fetched
  // The picture is not here and was not asked for: the press fetches it, as Telegram's download button
  // does, instead of opening a viewer that would have to fetch it anyway.
  const view = photoLoadView(load, showable, Boolean(preview), grid)
  const fetches = view.fetches
  // B558 (contracts/B558-photo-loading-placeholder.md §3): while the picture loads, a bubble draws tdesktop's circle —
  // a cancel inside a turning ring (history_view_photo.cpp:445-456) — over its blurred placeholder, and a press
  // cancels (:766-777, _cancell while loading). The shared-media grid draws nothing over it and opens on a press, as
  // tdesktop's grid (overview_layout.cpp:481-485). Morse has no byte count for a preview, so the ring turns.
  const { loading, cancels } = view
  const cancel = (): void => {
    void window.morse.cancelPhotoPreview(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index }).catch(() => {})
    step('pressed-cancel')
  }
  // One photo keeps the shape it was taken in, the way Telegram shows it; an album stays a mosaic.
  return <button ref={tile} type="button" data-part-index={part.index} className={`media-tile${preview ? ' previewed' : ''}${placeholder ? ' placeholder' : ''}${single ? ' single' : ''}`}
    // Telegram gives a photo its place from the size that came with the message, before any of it is
    // here (Photo::countOptimalSize reads the photo's own width and height), so the bubble does not
    // change shape when the picture arrives — and a picture waiting to be asked for keeps that shape
    // instead of collapsing to a band.
    disabled={!part.available} style={place ? { left: `${place.left}%`, top: `${place.top}%`, width: `${place.width}%`, height: `${place.height}%` }
      : single && ratio && (shape === 'fixed' || !preview) ? { aspectRatio: String(ratio) } : undefined}
    aria-label={fetches ? tr('사진 내려받기') : cancels ? tr('사진 받기 취소') : label}
    onClick={event => { event.stopPropagation(); if (fetches) step('pressed-download'); else if (cancels) cancel(); else onOpen(message, part.index) }}>
    {placeholder && <img className={`media-thumb${sharpThumb ? ' sharp' : ''}`} src={`data:image/jpeg;base64,${placeholder}`} alt="" aria-hidden="true"
      onLoad={event => { const image = event.currentTarget; setSharpThumb(part.kind === 'video' && (image.naturalWidth >= 240 || image.naturalHeight >= 240)) }} />}
    {preview ? <img src={preview} alt={label} onError={() => setPreview(null)} />
      : part.blind ? <LockKeyhole size={26} /> : part.kind === 'video' ? <Play size={30} /> : part.kind === 'voice' ? <Mic size={26} />
        : cancels ? <span className="media-download media-loading" aria-hidden="true"><Spinner size={40} /><X size={20} /></span>
          : loading ? null
            : fetches ? <span className="media-download" aria-hidden="true"><Download size={22} /></span> : <ImageIcon size={26} />}
    {/* tdesktop draws no word on a photo; a video keeps its length, a hidden one says what it is. */}
    {(part.kind !== 'image' || part.blind) && <span>{label}</span>}
  </button>
}

// B569 (contracts/B569-discussion-mirror-thumb.md §2-2): a discussion card's place is its picture's own size when the copy
// carries it, else the shape the post chose (aspectRatio), else 4:5 — as before.
export function channelPostCardRatio(message: ChatMessage): number {
  const width = message.mediaMetadata?.mediaWidthPx, height = message.mediaMetadata?.mediaHeightPx
  return width && height ? width / height : message.channelPost?.ratio ?? 4 / 5
}

// B364: a photo's own width ÷ height as the message carries it — an album's photo its own (imageWidthsPx[i]), one
// photo mediaWidthPx; null when the message says nothing.
function photoRatio(metadata: ChatMessage['mediaMetadata'], index: number, album: boolean): number | null {
  const width = album ? metadata?.imageWidthsPx?.[index] : metadata?.mediaWidthPx
  const height = album ? metadata?.imageHeightsPx?.[index] : metadata?.mediaHeightPx
  return width && height && width > 0 && height > 0 ? width / height : null
}

// iOS sticker message (MessageBubbleLayoutCalculator .sticker: 184pt square, no bubble): a PNG or GIF drawn as it
// is, an MP4 looping silently.
function StickerView({ accountUid, chatId, message, local }: { accountUid: string; chatId: string; message: ChatMessage; local?: boolean }) {
  const [ready, setReady] = useState<{ url: string; video: boolean } | null>(null), [failed, setFailed] = useState(false)
  // B252: from the room's previews, one per message, so every sticker of the room is drawn — not through the attachment
  // viewer's single slot, which let only the first bubble load (tdesktop: a media view per Sticker,
  // history_view_sticker.cpp:566-575).
  useEffect(() => {
    let alive = true
    setReady(null); setFailed(false)
    void window.morse.stickerPreview(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: 0 })
      .then(value => { if (!alive) return; if (value) setReady(value); else setFailed(true) })
      .catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [accountUid, chatId, message.id, message.version])
  // Telegram OpenChatMessage → StickerPackScreen: a tap opens the sticker's set, never a photo viewer. One on its way
  // (B269) has no copy on the server yet to name its set.
  if (local) return <div className="sticker-view" data-sticker-url={ready?.url}>
    {ready ? ready.video ? <StickerVideo src={ready.url} /> : <img src={ready.url} alt={tr('스티커')} draggable={false} />
      : failed ? <span className="sticker-missing">{tr('스티커')}</span> : null}
  </div>
  // B-menu-now: the pointer coming over it learns whether it is a favourite, for its menu (sticker-favourite.ts).
  return <div className="sticker-view" data-sticker-url={ready?.url} role="button" tabIndex={0} title={tr('스티커팩 보기')}
    onPointerEnter={() => learnStickerId(accountUid, chatId, message.id, message.version)}
    onClick={event => { event.stopPropagation(); showStickerPackSheet(accountUid, chatId, message.id, message.version) }}
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showStickerPackSheet(accountUid, chatId, message.id, message.version) } }}>
    {ready ? ready.video ? <StickerVideo src={ready.url} /> : <img src={ready.url} alt={tr('스티커')} draggable={false} />
      : failed ? <span className="sticker-missing">{tr('스티커')}</span> : <Spinner size={20} />}
  </div>
}

// tdesktop's radial over a medium being sent (history_view_photo.cpp:366-373, :413-456; history_view_document.cpp:923-926):
// how far it has gone up, or turning while it waits.
// P2 gaps 11-27 #7: while it goes up the ring is the medium's cancel (tdesktop _cancell while uploading,
// history_view_photo.cpp:772-773 · :975-976, history_view_gif.cpp:856) — a button with ✕.
function SendingRing({ value, className, label = tr('업로드 중'), onCancel }: { value: number | null; className?: string; label?: string; onCancel?(): void }) {
  const ring = 2 * Math.PI * 20
  const classes = `sending-ring${value === null ? ' waiting' : ''}${className ? ` ${className}` : ''}`
  const circle = <svg viewBox="0 0 48 48" aria-hidden="true"><circle className="track" cx="24" cy="24" r="20" />
    <circle cx="24" cy="24" r="20" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - (value ?? .25)) }} /></svg>
  if (onCancel) return <button type="button" className={`${classes} cancel`} aria-label={tr('업로드 취소')} onClick={event => { event.stopPropagation(); onCancel() }}>{circle}<X size={18} aria-hidden="true" /></button>
  return <span className={classes} role="progressbar" aria-label={label}
    aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(value * 100)}>{circle}</span>
}

// F1·F3 — tdesktop Media::customInfoLayout: a photo, a video and a sticker shown alone carry the time on themselves
// (Photo, Gif, Sticker: true; history_view_photo.h:88, history_view_gif.h:117), so it stays on the picture when reactions
// go under it (history_view_message.cpp:1926-1933); a file or a voice message (Document: false, history_view_document.h:67)
// keeps the bubble's own time, under its lines as a text's.
const infoOverMedia = (kind: ChatMessage['kind']): boolean => kind === 'image' || kind === 'video' || kind === 'sticker'

// F2 (tdesktop HistoryView::Document, history_view_document.cpp:1455-1463): a file not here is pressed to fetch it — a ring
// in its icon's place shows how far it has come, and a press stops it — and once it is here it is pressed to be opened
// by the system (Data::ResolveDocument). Under its name, its size, or while it comes «what has come / all of it»
// (FormatDownloadText, :347). Until its state is known, and when it cannot be asked, the press opens the viewer.
function FileMessage({ accountUid, chatId, message, part, onOpen }: { accountUid: string; chatId: string; message: ChatMessage
  part: NonNullable<ChatMessage['attachments']>[number]; onOpen(message: ChatMessage, index: number): void }) {
  const [file, setFile] = useState<FileState | null>(null)
  const key = fileKey(chatId, message.id, part.index)
  const request = () => ({ requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index })
  useEffect(() => {
    let alive = true
    void window.morse.fileState(accountUid, chatId, request()).then(next => { if (alive) setFile(next) }).catch(() => {})
    return () => { alive = false }
  }, [accountUid, chatId, message.id, message.version, part.index])
  useDesktopEvent(event => {
    if (event.type !== 'file-state' || event.accountUid !== accountUid || event.chatId !== chatId || event.messageId !== message.id || event.index !== part.index) return
    setFile(event.state)
    if (event.state.state === 'remote' && event.state.error) controller.toast(event.state.error, 'error')
  })
  useEffect(() => { setFileState(key, file?.state ?? null); return () => setFileState(key, null) }, [key, file?.state])
  const press = (): void => {
    if (!file) { onOpen(message, part.index); return }
    if (file.state === 'loading') { void window.morse.cancelFile(accountUid, chatId, request()).catch(() => {}); return }
    if (file.state === 'remote') {
      setFile({ state: 'loading', loaded: 0, total: null })
      void window.morse.fetchFile(accountUid, chatId, request()).catch(reason => { setFile({ state: 'remote' }); controller.toast(errorText(reason, tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.')), 'error') })
      return
    }
    void window.morse.openFile(accountUid, chatId, request()).catch(reason => controller.toast(errorText(reason, tr('파일을 열지 못했습니다.')), 'error'))
  }
  const total = file?.state === 'loading' ? file.total ?? part.size ?? null : null
  const status = file?.state === 'loading' ? (total ? `${bytes(file.loaded)} / ${bytes(total)}` : bytes(file.loaded)) : part.size ? bytes(part.size) : tr('파일')
  return <button type="button" className={`file-message${file?.state === 'remote' ? ' remote' : ''}`}
    aria-label={`${part.name} · ${file?.state === 'loading' ? tr('내려받기 멈추기') : file?.state === 'remote' ? tr('파일 내려받기') : tr('파일 열기')}`}
    onClick={event => { event.stopPropagation(); press() }}>
    <span className="file-message-icon">{file?.state === 'loading' ? <><SendingRing value={total ? Math.min(1, file.loaded / total) : null} label={tr('내려받는 중')} /><X size={16} className="file-message-stop" /></>
      : file?.state === 'remote' ? <Download size={20} /> : <FileIcon size={20} />}</span>
    <span className="file-message-text"><strong className="ellipsis">{part.name}</strong><small>{status}</small></span>
  </button>
}

// local (B269): a message on its way, drawn by the same views as the server's copy — the ring over it while it goes up.
export function Attachments({ accountUid, chatId, message, own, onOpen, local }: { accountUid: string; chatId: string; message: ChatMessage; own: boolean; onOpen(message: ChatMessage, index: number): void
  local?: { progress: number | null; going: boolean; cancel?(): void } }) {
  const parts = message.attachments ?? []
  const ring = local?.going ? <SendingRing value={local.progress} className="over-media" onCancel={local.cancel} /> : null
  if (message.kind === 'voice' && parts[0] && !parts[0].blind) return <VoicePlayer accountUid={accountUid} chatId={chatId} message={message} own={own} />
  if (message.kind === 'video' && message.circular && parts.length === 1 && !parts[0]!.blind) return ring ? <div className="local-media"><RoundVideo accountUid={accountUid} chatId={chatId} message={message} />{ring}</div>
    : <RoundVideo accountUid={accountUid} chatId={chatId} message={message} />
  if (message.kind === 'sticker' && parts[0] && !parts[0].blind) return <StickerView accountUid={accountUid} chatId={chatId} message={message} local={Boolean(local)} />
  if (message.kind === 'file') return <>{parts.map(part => local || part.blind || !part.available
    ? <button key={part.index} type="button" className={`file-message${local ? ' sending' : ''}`} disabled={!part.available} onClick={event => { event.stopPropagation(); onOpen(message, part.index) }}>
      <span className="file-message-icon">{part.blind ? <LockKeyhole size={20} /> : local?.going ? <SendingRing value={local.progress} /> : <FileIcon size={20} />}</span>
      <span className="file-message-text"><strong className="ellipsis">{part.name}</strong><small>{local ? local.going ? tr('업로드 중') : tr('보내는 중') : part.available ? (part.size ? bytes(part.size) : tr('파일')) : tr('아직 열 수 없습니다')}</small></span>
    </button>
    : <FileMessage key={part.index} accountUid={accountUid} chatId={chatId} message={message} part={part} onOpen={onOpen} />)}</>
  const metadata = message.mediaMetadata
  const single = parts.length === 1
  // iOS records a photo's size in mediaWidthPx/mediaHeightPx and a video's in videoWidthPx/videoHeightPx.
  const width = metadata?.mediaWidthPx ?? metadata?.videoWidthPx, height = metadata?.mediaHeightPx ?? metadata?.videoHeightPx
  const ratio = width && height ? width / height : null
  // B310 (tdesktop GroupedMedia + Ui::LayoutMediaGroup): an album is a mosaic of its photos by their own shapes, every one
  // inside the group's width; the sizes the message carries (imageWidthsPx/imageHeightsPx) place them before they load.
  const mosaic = parts.length > 1 ? albumMosaic(parts.length, metadata) : null
  return <div className={`media-grid ${mosaic ? 'mosaic' : `count-${Math.min(parts.length, 4)}`}${local ? ' local-media' : ''}`} style={mosaic ? { aspectRatio: `${mosaic.width} / ${mosaic.height}` } : single && ratio ? { width: singleMediaWidth(ratio) } : undefined}>{parts.map(part => <MediaTile key={part.index} accountUid={accountUid} chatId={chatId} message={message} part={part} single={single} ratio={ratio} place={mosaic?.tiles[part.index]}
    label={part.blind ? tr('가려진 {0}', [messageKindLabel(part.kind)]) : part.kind === 'video' && metadata?.videoDuration !== undefined ? formatDuration(metadata.videoDuration) : message.circular && part.kind === 'video' ? tr('원형 영상') : messageKindLabel(part.kind)}
    onOpen={onOpen} />)}{ring}</div>
}

// The link under the pointer when a message menu opens, for Telegram's «링크 복사» / «이메일 복사».
export interface MessageLink { url: string; email: boolean }
// The album item under the pointer, so «저장» saves that picture.
// MorseOutgoingMessageStatusChrome .sent(read: true): iOS draws a read message as `checkmark.circle.fill` in readCheck,
// and Android as the same filled circle with a white tick; sent stays one tick.
export function ReadMark() {
  return <svg className="read-mark" width="15" height="15" viewBox="0 0 16 16" role="img" aria-label={tr('읽음')}>
    <circle cx="8" cy="8" r="7.5" fill="currentColor" />
    <path d="M4.6 8.3 7 10.6l4.5-5" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

export interface MessageMenuTarget { link?: MessageLink; part?: number }

export interface MessageViewProps {
  accountUid: string; chatId: string; message: ChatMessage; own: boolean; layout: MessageLayout; read: 'sent' | 'read'
  selecting: boolean; selected: boolean; highlighted: boolean
  // B543: pinned in this chat («나에게만» or «모두에게»), shown as a pin before the time (tdesktop BottomInfo Flag::Pinned).
  pinned?: boolean
  onMenu(message: ChatMessage, point: { x: number; y: number }, target?: MessageMenuTarget): void; onReply(message: ChatMessage): void; onJumpReply(message: ChatMessage): void
  onOpenMedia(message: ChatMessage, index: number): void; onToggle(message: ChatMessage): void; onReaction(message: ChatMessage, emoji: string): void
  autoTranslate: boolean
  // B343b: where this bubble's translation is kept, when it is not the chat id (a 1:1 inquiry room's inquiryQueueChatId).
  translationRoom?: string
  // B409: this device's message still on its way, drawn by this same view (`message` is localChatMessage of it); its
  // state — sending, sent, failed, the upload's progress — and its own menu. The server's copy takes the same row.
  outgoing?: OutgoingRow
}
export interface OutgoingRow { item: LocalOutgoing; onMenu(item: LocalOutgoing, point: { x: number; y: number }): void; onCancel?(item: LocalOutgoing): void }

// HistoryView::Message: bubble with Telegram geometry and Morse colors.
export const MessageView = memo(function MessageView(props: MessageViewProps) {
  const { accountUid, chatId, message, own, layout, read, selecting, selected, highlighted, pinned } = props
  const translation = useTranslation(accountUid, props.translationRoom ?? chatId, message.id)
  // A channel post mirrored into the discussion room is a card with the post's picture, its channel and its text,
  // the way iOS draws it (MorseChatUIKitNativeChannelPostRow) and Telegram shows a channel's post in the group.
  if (message.channelPost) {
    const card = message.channelPost, part = message.attachments?.[0]
    // The picture answers for itself — it is fetched where it is, and opens the post once it is here —
    // while the card's words lead to the channel. One button around both made the picture unreachable:
    // every press on it left the room (and a button inside a button is not a control a reader can use).
    return <div className="history-service" data-message-id={message.id}>
      <div className="channel-post-card">
        {/* ChannelPostMediaView.singleImage: the card is always the shape the post chose — 4:5 when it
            chose none — and the picture is fitted inside it, never cropped. Its place is the same before
            the picture is here and after, so the card does not change shape as it loads. */}
        {part && <MediaTile accountUid={accountUid} chatId={chatId} message={message} part={part} label={tr('채널 게시물')} single ratio={channelPostCardRatio(message)} shape="fixed"
          onOpen={() => controller.openChannel(card.channelId, card.postId)} />}
        <button type="button" className="channel-post-card-body" onClick={() => controller.openChannel(card.channelId, card.postId)}>
          <strong className="ellipsis"><Megaphone size={14} />{card.channelName || tr('채널 게시물')}</strong>
          {message.text && <span className="channel-post-card-text">{message.text}</span>}
        </button>
      </div>
    </div>
  }
  if (message.system) return <div className="history-service" data-message-id={message.id}><span className="service-pill selectable">{message.text || messageKindLabel(message.kind) || tr('시스템 메시지')}</span></div>
  const time = positionMilliseconds(message.position)
  const local = props.outgoing?.item, failed = local ? deliveryFailed(local.state) : false
  const openMenu = (event: MouseEvent<HTMLElement>): void => {
    if (local) { event.preventDefault(); props.outgoing!.onMenu(local, pointFor(event, event.currentTarget)); return }
    // While choosing, only a chosen message has a menu: «선택한 메시지 복사» (B53).
    if ((selecting && !selected) || message.encrypted) return
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode)) return
    event.preventDefault()
    const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.bubble-link')
    const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-part-index]')
    props.onMenu(message, pointFor(event, event.currentTarget), {
      link: anchor?.dataset.link ? { url: anchor.dataset.link, email: anchor.dataset.email !== undefined } : undefined,
      part: tile ? Number(tile.dataset.partIndex) : undefined
    })
  }
  // Caption translation: a photo's or a video's caption is shown translated in its own place, as a text is (translationText).
  const translated = !message.encrypted && translation?.status === 'shown' && translation.source === translationText(message) && (translation.manual || props.autoTranslate) ? translation.text : null
  const media = !message.encrypted && message.kind !== 'text' && (message.attachments?.length ?? 0) > 0
  // A poll is a card with no attachment, so it never reached `Attachments`, which draws only what a
  // message carries — a received poll showed as a bubble reading «투표» and nothing else. It is drawn
  // here beside the attachments instead, inside the ordinary bubble, as Telegram draws one.
  const poll = !message.encrypted && message.kind === 'poll' && message.poll ? message.poll : null
  // A caption with nothing to read (spaces, zero-width characters) is no caption: it would only add an empty
  // line and keep the picture in a bubble.
  const caption = message.caption ?? '', blankCaption = !/[^\s\u200B-\u200D\u2060\uFEFF]/.test(caption)
  const text = message.encrypted ? tr('이 기기에서 열 수 없는 비밀 메시지입니다.') : message.kind === 'text' ? translated ?? message.text : media && blankCaption ? '' : translated ?? caption
  // Telegram draws a video message on its own, never inside a bubble.
  const round = media && ((message.kind === 'video' && message.circular) || message.kind === 'sticker')
  // A bubble has room for the whole notice, and Telegram puts it in the message's own text; every other
  // place has one line, and gets the name (message-kinds.ts).
  const plainLabel = local?.voicePreview ? '' : !message.encrypted && message.kind !== 'text' && !media && !poll
    ? (message.kind === 'unsupported' ? unsupportedMessageNotice() : messageKindLabel(message.kind)) : local && message.kind === 'text' && !message.text ? tr('첨부') : ''
  // A text message made only of emoji is drawn large with no bubble; a shared channel keeps the words before its
  // address and shows the channel as a card (iOS MorseChatManualTextBubble).
  const plainText = !message.encrypted && message.kind === 'text' && translated === null
  // A note iOS kept in the memo room's own messages, drawn as the note it is rather than as its wire
  // (MorseChatUIKitNativeBubbleRow: memoContentRow, gated on the room being memo_{uid}). It carries no
  // link card, as iOS leaves its linkURL nil.
  const memo = plainText && chatId.startsWith('memo_') ? decodeMemoNote(message.text) : null
  const emojiBody = plainText && !memo ? emojiOnlyBody(message.text) : null, emojiOnly = emojiBody !== null
  const card = plainText && !memo && !emojiOnly ? linkCardFor(message.text) : null
  const shown = card?.share ? card.share.bodyText : text
  const mediaOnly = media && !text && !plainLabel
  // B310 (tdesktop Photo::needsBubble / GroupedMedia::needsBubble, history_view_photo.cpp:1205-1218,
  // history_view_media_grouped.cpp:904-940): a photo or a video with no caption, reply, forward, story or sender's name
  // is its own bubble — rounded, the time over it — not a picture inside one.
  const bare = mediaOnly && !message.encrypted && (message.kind === 'image' || (message.kind === 'video' && !message.circular)) &&
    !message.reply && !message.forward && !message.storySource && !local?.forwarded && !local?.storyReply && !(layout.name && !own && message.senderName)
  // ChatMessageDateAndStatusNode: under reactions the date joins their LAST row when that row's width and the date's
  // fit the bubble (`currentRowWidth + dateWidth <= constrainedWidth`), whatever the number of rows, and goes below
  // otherwise — the date is the row's last item, pushed to its end. A picture alone and a sticker keep theirs on it.
  const overMedia = mediaOnly && infoOverMedia(message.kind)
  const inlineMeta = message.reactions.length > 0 && !overMedia && !round && !emojiOnly
  const metaSpace = <span className={`bubble-meta-space${message.edited ? ' edited' : ''}${own ? ' own' : ''}${pinned ? ' pinned' : ''}`} />
  // B543: tdesktop draws the pin in the date line (history_view_bottom_info.cpp:328-337, its width :607-608); iOS and
  // Android put it first, before «수정됨» (MessageBubbleLayoutCalculator.swift:626-630, MessengerView.kt:5819-5823).
  const meta = <span className={`bubble-meta${inlineMeta ? ' inline' : ''}`}>
    {pinned && <Pin size={12} className="bubble-pin" aria-label={tr('고정됨')} />}
    {message.edited && !emojiOnly && <span>{tr('수정됨')}</span>}
    <time dateTime={new Date(time).toISOString()}>{messageTime(time)}</time>
    {local ? (failed ? <CircleAlert size={14} aria-label={tr('전송 실패')} /> : local.state === 'sent' ? <Check size={15} aria-label={tr('보냄')} />
      : <Clock3 size={13} aria-label={local.state === 'uploading' ? tr('업로드 중') : tr('보내는 중')} />)
      : own && (read === 'read' ? <ReadMark /> : <Check size={15} aria-label={tr('보냄')} />)}
  </span>
  // A medium on its way carries the ring of its upload (B269); nothing for the server's copy.
  const going = local ? !failed && local.state !== 'sent' && (local.state === 'uploading' || Boolean(local.progress)) : false
  const sending = local ? { progress: sendingProgress(local.progress), going, cancel: going && props.outgoing?.onCancel ? () => props.outgoing!.onCancel!(local) : undefined } : undefined
  return <div className={rowClass(own, layout, `${selected ? ' selected' : ''}${highlighted ? ' highlight' : ''}${selecting ? ' selecting' : ''}${failed ? ' failed' : ''}`)}
    data-message-id={local ? undefined : message.id} data-local-id={local ? message.id : undefined} onContextMenu={openMenu} onClick={selecting && !local ? () => props.onToggle(message) : undefined}
    onDoubleClick={event => { if (!local && !selecting && !message.encrypted && (event.target as HTMLElement).closest('.bubble') && !onMessageText(event.target, event.clientX, event.clientY)) { window.getSelection()?.removeAllRanges(); props.onReply(message) } }}>
    {selecting && <span className="history-check"><RoundCheck checked={selected} /></span>}
    {failed && <button type="button" className="history-failed" aria-label={tr('보내지 못한 메시지 메뉴')} onClick={event => props.outgoing!.onMenu(local!, pointFor(event, event.currentTarget))}><CircleAlert size={22} /></button>}
    {/* B266 — tdesktop Element::fromLink / fromPhotoLink (history_view_element.cpp:2458-2493, .h:725-727): the sender's
        name and picture in a group open them as a person. Not in a channel's discussion room, which shows its owner by
        the room's name and its people by the room's own copies only (iOS MorseGroupChatSenderDisplay). */}
    {layout.gutter && <span className="history-photo">{layout.photo && (selecting || message.system || layout.roomOnly ? <UserAvatar uid={message.senderId} name={message.senderName || '?'} size={33} roomOnly={layout.roomOnly} />
      : <button type="button" className="history-photo-button" aria-label={message.senderName || tr('보낸 사람')} onClick={event => { event.stopPropagation(); controller.openPersonInfo(message.senderId, message.senderName ?? '') }}>
        <UserAvatar uid={message.senderId} name={message.senderName || '?'} size={33} roomOnly={layout.roomOnly} />
      </button>)}</span>}
    <div className={`bubble${message.encrypted ? ' encrypted' : ''}${mediaOnly ? ' media-only' : ''}${overMedia ? ' info-over' : ''}${bare ? ' bare' : ''}${round ? ' round' : ''}${emojiOnly ? ' emoji-only' : ''}${card?.url ? ' has-link-card' : ''}`}>
      {layout.name && !own && message.senderName && (selecting || message.system || layout.roomOnly ? <div className="bubble-name ellipsis">{message.senderName}</div>
        : <button type="button" className="bubble-name ellipsis" onClick={event => { event.stopPropagation(); controller.openPersonInfo(message.senderId, message.senderName ?? '') }}>{message.senderName}</button>)}
      {/* B263: the server names the original's sender by their privacy (forwardInfo); until it has, the header says only
          that it is a forward, in the place and look the confirmed one takes. */}
      {local?.forwarded ? <div className="bubble-forward ellipsis">{tr('전달된 메시지')}</div> : !message.encrypted && message.forward && <ForwardedHeader accountUid={accountUid} forward={message.forward} disabled={selecting} />}
      {local?.storyReply ? <div className="bubble-label">{tr('스토리 답장')}</div> : !message.encrypted && message.storySource && <StorySource source={message.storySource} />}
      {!message.encrypted && message.reply && <ReplyQuote preview={message.reply} onOpen={local ? undefined : () => props.onJumpReply(message)} />}
      {local?.voicePreview ? <div className="voice-message own local"><QueuedVoicePlay accountUid={accountUid} item={local} /><span className="voice-message-body"><small>{tr('음성 메시지 · {0}', [formatDuration(local.voicePreview.duration)])}</small></span></div>
        : media && (overMedia ? <div className="bubble-media"><Attachments accountUid={accountUid} chatId={chatId} message={message} own={own} onOpen={local ? () => {} : props.onOpenMedia} local={sending} />{meta}</div>
        : <Attachments accountUid={accountUid} chatId={chatId} message={message} own={own} onOpen={local ? () => {} : props.onOpenMedia} local={sending} />)}
      {poll && <PollCard accountUid={accountUid} message={message} poll={poll} />}
      {memo ? <div className="bubble-memo selectable">
        {memo.title.trim() && <strong><NotebookPen size={14} aria-hidden />{memo.title.trim()}{!memo.body && metaSpace}</strong>}
        {/* The date sits at the bubble's end, so the room it needs belongs to the note's last line. */}
        {memo.body ? <span>{memo.body}{metaSpace}</span> : !memo.title.trim() && metaSpace}
      </div>
        : emojiBody ? emojiBody : !local?.voicePreview && (text || plainLabel || !media) && <div className="bubble-text selectable">{plainLabel ? <em className={message.kind === 'unsupported' ? 'unsupported' : undefined}>{plainLabel}</em> : message.encrypted ? text : <LinkedText accountUid={accountUid} text={shown} disabled={selecting} />}{!card?.url && !inlineMeta && metaSpace}</div>}
      {card?.url && <LinkCard accountUid={accountUid} text={message.text} disabled={selecting} />}
      {/* B113: a sign-in this person may not have made leads to where its session ends (A13-5 §3-4 «기기 관리»). */}
      {message.notice && systemNoticeShortcut(message.notice) === 'sessions' && <button type="button" className="bubble-notice-action" disabled={selecting}
        onClick={event => { event.stopPropagation(); showSessionsBox(accountUid) }}>{tr('기기 관리')}</button>}
      {message.notice && systemNoticeShortcut(message.notice) === 'two-step' && <button type="button" className="bubble-notice-action" disabled={selecting}
        onClick={event => { event.stopPropagation(); showTwoStepBox(accountUid) }}>{tr('2단계 인증')}</button>}
      {!media && local?.progress && <div className="bubble-progress" role="progressbar" aria-valuenow={Math.round(100 * (sendingProgress(local.progress) ?? 0))} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.round(100 * (sendingProgress(local.progress) ?? 0))}%` }} /></div>}
      {!inlineMeta && !overMedia && meta}
      {message.reactions.length > 0 && <div className="bubble-reactions">{message.reactions.slice(0, 20).map(reaction => {
        // Telegram and iOS MorseReactionButton: one to three people show as small photos instead of a number.
        const faces = reaction.users && reaction.count <= 3 && reaction.users.length === reaction.count ? reaction.users : null
        return <button key={reaction.emoji} type="button" className={reaction.selected ? 'selected' : undefined}
          aria-pressed={reaction.selected} aria-label={`${reaction.emoji} ${reaction.count}${reaction.users?.length ? ` · ${reaction.users.map(user => user.name).join(', ')}` : ''}`} disabled={selecting || !message.version}
          onClick={event => { event.stopPropagation(); props.onReaction(message, reaction.emoji) }}
          onContextMenu={event => { if (!reaction.users?.length) return; event.preventDefault(); event.stopPropagation(); showReactionPeople(reaction.emoji, reaction.count, reaction.users, accountUid, !layout.roomOnly) }}>
          <span>{reaction.emoji}</span>{faces ? <span className="bubble-reaction-faces">{faces.map(user => <UserAvatar key={user.uid} uid={user.uid} name={user.name} size={20} roomOnly={layout.roomOnly} />)}</span> : reaction.count}
        </button>
      })}{inlineMeta && meta}</div>}
    </div>
    {failed && local?.reason && <div className="history-failed-reason">{local.reason}</div>}
  </div>
})

// B384: a text made only of emoji is drawn large with no bubble from the moment it is sent — tdesktop decides an isolated
// emoji from the message's own text (Element::refreshMedia, history_view_element.cpp:1755-1758; isolatedEmoji :1826-1827),
// for a local message on its way as for the server's copy. The one test and the one drawing, for both rows.
function emojiOnlyBody(text: string): ReactElement | null {
  return emojiOnlyText(text) ? <div className="bubble-emoji selectable" style={{ fontSize: emojiOnlyFontSize(text) }}>{text.trim()}</div> : null
}
