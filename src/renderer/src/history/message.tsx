// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { memo, useContext, useEffect, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { Camera, Check, CircleAlert, Download, File as FileIcon, Image as ImageIcon, LockKeyhole, Megaphone, MessageSquareText, MessageSquareWarning, Mic, NotebookPen, Pause, Phone, PhoneIncoming, PhoneOutgoing, Pin, Play, X } from 'lucide-react'
import type { ChatMessage, ReplyPreview } from '../../../shared/model'
import { StickerVideo } from './sticker-video'
import { RoundVideo } from './round-video'
import { useVideoShown } from './video-shown'
import { learnStickerId } from './sticker-favourite'
import { deliveryFailed, type LocalOutgoing } from '../../../shared/delivery'
import { translationText } from '../../../shared/translation'
import { shownTranslation, shownWords } from '../../../shared/event-date'
import type { MessageStorySource } from '../../../shared/message-story-source'
import { positionMilliseconds } from '../../../shared/model'
import { decodeMemoNote } from '../../../shared/memo-note'
import { callLineText, callMissed } from '../../../shared/call-line'
import { mediaTileLabel, messageKindLabel, unsupportedMessageNotice } from '../../../shared/message-kinds'
import { bytes, duration as formatDuration, errorText, messageTime, savedFromTime } from '../app/format'
import { RoundCheck, Spinner } from '../ui/controls'
import { SendingClock } from '../ui/sending-clock'
import { pointFor } from '../ui/popup-menu'
import { useVoiceTranscript } from './voice-transcripts'
import { ForwardedHeader, ForwardedOnItsWay } from './forwarded-header'
import { PostCardBody } from './post-card'
import { albumPartProgress, localMediaMessage, sendingProgress } from './local-media'
import { QueuedVoicePlay } from './voice-record'
import { UserAvatar } from '../ui/user-avatar'
import { FileName } from '../ui/file-name'
import { useTranslation } from '../app/translations'
import { useSlow } from '../app/slow'
import { useDesktop, useDesktopEvent } from '../app/store'
import { usePowerSaving } from '../app/power-saving'
import { controller } from '../app/ui'
import { endVoiceOf, isCurrentPlayback, playVoice, useVoicePlayback } from './playback-bar'
import { voiceBodyPlays, voiceBubbleTime, waveSeekFraction } from './voice-seek'
import { MediaUnreadDot, useMediaUnread } from './media-unread'
import { onMessageText } from './text-point'
import { UnreadPill, unreadMost, unreadPillTakes, unreadPillWidth } from './unread-count'
import { ReactorAvatar, showReactionPeople } from './reaction-people'
import { showStickerPackSheet } from './sticker-pack-sheet'
import { StickerSheetPlace } from './sticker-sheet-target'
import { noteOf } from '../../../shared/note-message'
import { NoteBubble } from './note-bubble'
import { emojiOnlyFontSize, emojiOnlyText, LinkCard, linkCardFor, LinkedText } from './linked-text'
import { useFoundQuery } from './found-words'
import { PollCard } from './attachment-cards'
import { locale, tr } from '../../../shared/i18n'
import { bubbleSlack, coverEdge } from '../../../shared/photo-sizes'
import { onScaleChange } from '../app/screen-scale'
import { drawnPicture, pictureDrawn, pictureGone, pictureKey } from '../media/drawn-pictures'
import { LineRounds, limitsAllowMore, nextPhotoLoad, type PhotoLoad, photoLoadAsks, photoLoadStart, photoLoadView, type PhotoLoadEvent, photoRetryDelay } from './photo-load'
import { thumbFallsShort, useVideoFrame } from './video-frame'
import { previewInterrupted } from '../../../shared/media'
import { systemNoticeShortcut } from '../../../shared/system-notices'
import { changeBackupCode, showSessionsBox } from '../settings/security-boxes'
import { showTwoStepBox } from '../settings/two-step-box'
import { albumPlaceholder, fileThumbOk, inlineJpegSrc } from '../../../shared/media-metadata'
import { albumMosaic, singleMediaWidth } from './album-mosaic'
import { fileKey, setFileState } from './file-states'
import type { FileState } from '../../../shared/media'
import { serverTimeNow } from '../app/server-time'
import { groupNameColorIndex } from '../../../shared/group-name-colors'
import { reactionFaceSlots, reactionFacesShown } from '../../../shared/reaction-faces'

// owner: the group's owner wrote it — its name carries «방장» (P2 gaps-13 ★9).
// direct: a 1:1 room, where the reaction chips always show their people's photos (shared/reaction-faces.ts).
export interface MessageLayout { date: boolean; unread: boolean; top: boolean; bottom: boolean; name: boolean; photo: boolean; gutter: boolean; roomOnly: boolean; owner?: boolean; direct?: boolean }

function rowClass(own: boolean, layout: Pick<MessageLayout, 'top' | 'bottom'>, extra = ''): string {
  return `history-message ${own ? 'own' : 'peer'}${layout.top ? ' attached-top' : ''}${layout.bottom ? ' attached-bottom' : ''}${extra}`
}

// A message still on its way quotes the same original the same way (B46); it has nowhere to jump yet, so onOpen is left out.
function ReplyQuote({ preview, onOpen, onUnasked }: { preview: ReplyPreview; onOpen?(): void; onUnasked?(): void }) {
  // #915: a row is drawn only near what is on screen, so its original is asked for as it comes there.
  const unasked = preview.state === 'loading' && preview.unasked === true
  useEffect(() => { if (unasked) onUnasked?.() }, [unasked])
  const slow = useSlow(preview.state === 'loading')
  // B354: an original deleted for everyone or for me is «삭제된 메시지», with no name or excerpt and nowhere to go —
  // tdesktop history_view_reply.cpp:715-725 (lng_deleted_message).
  if (preview.state !== 'ready') return <button type="button" className="bubble-quote" aria-disabled tabIndex={-1} onClick={event => event.stopPropagation()}><strong>{tr('답장')}</strong><span className="ellipsis">{preview.state === 'loading' ? slow ? tr('원본을 불러오는 중…') : '\u00a0' : preview.state === 'error' ? tr('원본을 확인하지 못했습니다.') : tr('삭제된 메시지')}</span></button>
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

export function VoicePlayer({ accountUid, chatId, message, own }: { accountUid: string; chatId: string; message: ChatMessage; own: boolean }) {
  // #71: the bubble draws the player's state for its message (tdesktop HistoryView::Document reads Media::Player) and
  // starts or pauses it there; leaving the screen does not stop it (playback-bar.tsx playVoice).
  const { state, progress, element: playing } = useVoicePlayback(message.id)
  // ⑨: the point a press on the waveform is at, while it is held (tdesktop setSeekingCurrent).
  const [seeking, setSeeking] = useState<number | null>(null)
  const samples = message.mediaMetadata?.voiceWaveform ?? [], seconds = message.mediaMetadata?.voiceDuration
  const bars = Array.from({ length: 36 }, (_, index) => {
    if (!samples.length) return .25
    const start = Math.floor(index * samples.length / 36), end = Math.max(start + 1, Math.floor((index + 1) * samples.length / 36))
    return Math.max(...samples.slice(start, end), 0)
  })
  // A one-time voice message stays the room's: it ends when its bubble goes.
  useEffect(() => () => endVoiceOf(message.id), [message.id])
  function toggle(): void { void playVoice(accountUid, chatId, message) }
  const transcript = useVoiceTranscript(accountUid, chatId, message)
  // ⑨ (tdesktop history_view_document.cpp:1391-1407): the waveform seeks only the voice message in the player, played
  // or paused there, not one ended or closed.
  const seekable = Boolean(playing && isCurrentPlayback(playing) && !playing.ended)
  const shown = seeking ?? progress
  // B51: voice to text is a Mac helper; where there is none the button is left out.
  const canTranscribe = useDesktop(snapshot => snapshot?.onDevice.voiceToText ?? false)
  const unread = useMediaUnread(accountUid, chatId, message)
  return <div className="voice-message-wrap" onClick={event => event.stopPropagation()}>
  <div className={`voice-message${own ? ' own' : ''}`} onDoubleClick={event => event.stopPropagation()}>
    <button type="button" className="voice-message-play" aria-label={state === 'playing' ? tr('일시 정지') : tr('재생')} disabled={!message.attachments?.[0]?.available} onClick={toggle}>
      {state === 'loading' ? <Spinner size={18} /> : state === 'playing' ? <Pause size={20} /> : <Play size={20} />}
    </button>
    <span className="voice-message-body" onClick={() => { if (voiceBodyPlays({ available: Boolean(message.attachments?.[0]?.available), seekable, loading: state === 'loading' })) toggle() }}>
      <span className={`voice-message-wave${seekable ? ' seekable' : ''}`} aria-hidden="true"
        onPointerDown={event => { if (!seekable) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setSeeking(waveSeekFraction(event.clientX, event.currentTarget.getBoundingClientRect())) }}
        onPointerMove={event => { if (seeking !== null) setSeeking(waveSeekFraction(event.clientX, event.currentTarget.getBoundingClientRect())) }}
        onPointerUp={event => { if (seeking === null) return; const at = waveSeekFraction(event.clientX, event.currentTarget.getBoundingClientRect()); setSeeking(null)
          const element = playing
          if (element && isCurrentPlayback(element) && Number.isFinite(element.duration) && element.duration > 0) element.currentTime = at * element.duration }}
        onPointerCancel={() => setSeeking(null)}>{bars.map((value, index) => <i key={index} className={index / bars.length < shown ? 'played' : undefined} style={{ height: `${Math.round(3 + value * 17)}px` }} />)}</span>
      <small>{state === 'error' ? tr('재생할 수 없습니다') : seconds !== undefined ? voiceBubbleTime(seekable, playing?.currentTime ?? 0, seconds, formatDuration) : tr('음성 메시지')}{unread && <MediaUnreadDot />}</small>
    </span>
    {/* MorseChatUIKitNativeMediaBubbleRow sttButton: the voice message's words under it. */}
    {canTranscribe && <button type="button" className={`voice-transcribe${transcript.expanded ? ' active' : ''}`} aria-label={tr('텍스트로 보기')} disabled={!message.attachments?.[0]?.available || transcript.state === 'loading'}
      onClick={() => transcript.toggle()}>{transcript.state === 'loading' ? <Spinner size={14} /> : transcript.state === 'error' ? <MessageSquareWarning size={16} /> : <MessageSquareText size={16} />}</button>}
  </div>
  {/* backlog #228 v3: a right click here opens the message's menu, which writes it out again in another language. */}
  {transcript.expanded && transcript.state !== 'loading' && <p className="voice-transcript selectable">{transcript.text}</p>}
  </div>
}

// Telegram's automatic media download: a photo fills its tile as soon as it arrives, and a press
// still opens the full-size view. Anything else, and a photo with the preference off, keeps the tile.
// #515: a picture whose line dropped is asked again by itself while it is on screen — after a while, and at once when the line is back.
function useLineRetry(load: PhotoLoad, step: (event: PhotoLoadEvent) => void): void {
  const lineReady = useDesktop(snapshot => snapshot?.link === 'ready')
  const rounds = useRef(new LineRounds())
  useEffect(() => { if (load.waiting) rounds.current.dropped(Date.now()) }, [load.waiting, load.drops])
  useEffect(() => { if (lineReady && rounds.current.mayAsk(Date.now())) step('line-back') }, [lineReady])
  const retryIn = photoRetryDelay(load)
  useEffect(() => {
    if (retryIn === null) return
    const timer = setTimeout(() => step('retry'), retryIn)
    return () => clearTimeout(timer)
  }, [retryIn, load.drops])
}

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
  // #619 S18: the viewer opens on this picture while the whole one comes. #1195: a cell of the shared media opened again begins with it.
  const drawnKey = pictureKey(accountUid, chatId, message.id, part.index), [early] = useState(() => grid && part.kind === 'image' ? drawnPicture(drawnKey, message.version) : null)
  const [preview, setPreview] = useState<string | null>(early?.url ?? null)
  const [fetched, setFetched] = useState('')
  const tile = useRef<HTMLButtonElement>(null)
  const ownRatio = photoRatio(message.mediaMetadata, part.index, (message.attachments?.length ?? 1) > 1)
  // Telegram Desktop blurs a photo until its full size is there (Photo::prepareImageCacheWithLarge),
  // but a video only while its thumbnail is under 240px both ways (Gif, kUseNonBlurredThreshold): the
  // 320px thumbnail a Telegram client sends shows sharp, in its low resolution.
  const [sharpThumb, setSharpThumb] = useState<boolean | null>(null), [shortThumb, setShortThumb] = useState(false)
  // #613: a phone sends a smaller one (160px), so the video's own frame is drawn instead (video-frame.ts); so is one's that is shown sharp but
  // would be drawn larger than it is, once that frame is here. The shared-media grid draws only one kept before.
  const frame = useVideoFrame(tile, accountUid, chatId, message, part.index, part.kind === 'video' && part.available && !part.blind && (!albumPlaceholder(message.mediaMetadata, part.index) || sharpThumb === false || shortThumb), !grid)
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
  useLineRetry(load, step)
  // #515 ②: automatic download turned on or raised while the room is open asks for what it held back.
  const limits = useDesktop(snapshot => snapshot?.preferences.autoDownload.photo), before = useRef(limits)
  useEffect(() => { const more = limitsAllowMore(before.current, limits); before.current = limits; if (more) step('allowed-more') }, [limits?.on, limits?.sources.user, limits?.sources.group, limits?.sources.channel])
  // #619 S3: what was answered of the message before it changed is not its answer now.
  useEffect(() => step('message-moved'), [message.version])
  // The device pixels the picture drawn was asked for; 0: the original.
  const drawnFit = useRef(early?.fit ?? 0)
  useEffect(() => { if (preview) pictureDrawn(drawnKey, preview, message.version, drawnFit.current) }, [preview, drawnKey, message.version])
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
    if (!showable || preview || !photoLoadAsks(load)) return
    let alive = true
    // B364: the device pixels the picture must have to fill this tile (aspect-fill long side × devicePixelRatio, TA
    // getClosestPhotoSizeWithSize · TI representationForDisplayAtSize); main picks the smallest server copy that
    // covers it, else the original. A tile not laid out yet asks for the original.
    const box = tile.current?.getBoundingClientRect()
    const fit = box ? coverEdge(box.width, box.height, ownRatio, window.devicePixelRatio || 1) : 0
    void window.morse.photoPreview(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index,
      ...(fit > 0 ? { fit } : {}), ...(grid ? { grid } : {}) }, asked)
      .then(next => { if (!alive) return; if (next === previewInterrupted) step('line-dropped'); else if (next) { drawnFit.current = fit; setPreview(next) } else step('answered-none') }).catch(() => { if (alive) step('refused') })
    return () => { alive = false }
  }, [showable, asked, held, stopped, refused, load.waiting, preview, accountUid, chatId, message.id, message.version, part.index, ownRatio, grid])
  // #619 S5: the window moved to a sharper screen, or the tile grew: the picture is asked for again at its new size, and the one here
  // stays until that comes (tdesktop makes its picture anew when the size × the screen's scale changes, history_view_photo.cpp:577-592).
  useEffect(() => {
    const element = tile.current
    if (!preview || !showable || !element) return
    let alive = true
    const look = (): void => {
      const box = element.getBoundingClientRect(), fit = coverEdge(box.width, box.height, ownRatio, window.devicePixelRatio || 1)
      if (!drawnFit.current || fit <= drawnFit.current * bubbleSlack) return
      drawnFit.current = fit
      void window.morse.photoPreview(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index, fit, ...(grid ? { grid } : {}) }, false)
        .then(next => { if (alive && next && next !== previewInterrupted) setPreview(next) }).catch(() => {})
    }
    const grown = new ResizeObserver(look), stop = onScaleChange(look)
    grown.observe(element)
    return () => { alive = false; grown.disconnect(); stop() }
  }, [preview, showable, accountUid, chatId, message.id, message.version, part.index, ownRatio, grid])
  useEffect(() => {
    if (!wantedThumb || fetched) return
    let alive = true
    void window.morse.photoThumb(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index })
      .then(next => { if (alive && next) setFetched(next) }).catch(() => {})
    return () => { alive = false }
  }, [wantedThumb, fetched, accountUid, chatId, message.id, message.version, part.index])
  // #163: a video in a bubble is fetched ahead while it is on screen; the shared media grid's are not (nor tdesktop's overview).
  useVideoShown(tile, part.kind === 'video' && part.available && !part.blind && !grid, shown => {
    void window.morse.videoShown(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: part.index }, shown).catch(() => {})
  }, `${accountUid}/${chatId}/${message.id}/${message.version}/${part.index}`)
  const placeholder = preview || part.blind ? '' : frame || carried || fetched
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
    {(frame || inlineJpegSrc(placeholder)) && <img className={`media-thumb${frame || sharpThumb ? ' sharp' : ''}`} src={frame || inlineJpegSrc(placeholder)} alt="" aria-hidden="true"
      onLoad={event => { const image = event.currentTarget, size = { width: image.naturalWidth, height: image.naturalHeight }; setSharpThumb(part.kind === 'video' && Math.max(size.width, size.height) >= 240)
        if (part.kind === 'video' && !frame && tile.current) setShortThumb(thumbFallsShort(tile.current.getBoundingClientRect(), size, ownSize(message.mediaMetadata, part.index, (message.attachments?.length ?? 1) > 1), window.devicePixelRatio || 1)) }} />}
    {preview ? <img src={preview} alt={label} onError={() => { pictureGone(drawnKey, preview); setPreview(null) }} />
      : part.blind ? <LockKeyhole size={26} /> : part.kind === 'video' ? <Play size={30} /> : part.kind === 'voice' ? <Mic size={26} />
        : cancels ? <span className="media-download media-loading" aria-hidden="true"><Spinner size={40} /><X size={20} /></span>
          : loading || (grid && placeholder) ? null
            : fetches ? <span className="media-download" aria-hidden="true"><Download size={22} /></span> : <ImageIcon size={26} />}
    {/* tdesktop draws no word on a photo; a video keeps its length, a hidden one says what it is. */}
    {(part.kind !== 'image' || part.blind) && <span className={part.kind === 'video' && !part.blind && !grid ? 'media-length' : undefined}>{label}</span>}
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
function ownSize(metadata: ChatMessage['mediaMetadata'], index: number, album: boolean): { width?: number; height?: number } {
  return album ? { width: metadata?.imageWidthsPx?.[index], height: metadata?.imageHeightsPx?.[index] } : { width: metadata?.mediaWidthPx, height: metadata?.mediaHeightPx }
}
function photoRatio(metadata: ChatMessage['mediaMetadata'], index: number, album: boolean): number | null {
  const { width, height } = ownSize(metadata, index, album)
  return width && height && width > 0 && height > 0 ? width / height : null
}

// iOS sticker message (MessageBubbleLayoutCalculator .sticker: 184pt square, no bubble): a PNG or GIF drawn as it
// is, an MP4 looping silently.
function StickerView({ accountUid, chatId, message, local }: { accountUid: string; chatId: string; message: ChatMessage; local?: boolean }) {
  // Review 12:5x: the set's sheet sends where this bubble is — its chat, or the inquiry room that drew it.
  const target = useContext(StickerSheetPlace) ?? { kind: 'chat' as const, chatId }
  const [ready, setReady] = useState<{ url: string; video: boolean } | null>(null)
  // #515: a sticker's line may drop as a photo's; the same rule asks it again (photo-load.ts).
  const [load, setLoad] = useState(photoLoadStart), step = (event: PhotoLoadEvent): void => setLoad(state => nextPhotoLoad(state, event)), failed = load.held
  useLineRetry(load, step)
  // Review 12-02 19:0x (D13): tdesktop «Loop animated stickers» — off, the chat's sticker plays once.
  const loopStickers = useDesktop(snapshot => snapshot?.preferences.loopAnimatedStickers ?? true)
  // Review 12-02 19:0x (D26): power saving «대화 스티커 멈추기» (tdesktop kStickersChat) — the chat's sticker held still.
  const stillStickers = usePowerSaving().effective('pauseChatStickers')
  // #619 S8: one drawn while the screen was locked is asked for when the lock lifts, as a photo is.
  useDesktopEvent(event => { if (event.type === 'background-photo-availability' && event.available) step('available') })
  // B252: from the room's previews, one per message, so every sticker of the room is drawn — not through the attachment
  // viewer's single slot, which let only the first bubble load (tdesktop: a media view per Sticker,
  // history_view_sticker.cpp:566-575).
  const about = `${accountUid}/${chatId}/${message.id}/${message.version}`, asks = photoLoadAsks(load)
  useEffect(() => { setReady(null); setLoad(photoLoadStart) }, [about])
  useEffect(() => {
    if (!asks) return
    let alive = true
    void window.morse.stickerPreview(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index: 0 })
      .then(value => { if (!alive) return; if (value === previewInterrupted) step('line-dropped'); else if (value) setReady(value); else step('answered-none') })
      .catch(() => { if (alive) step('refused') })
    return () => { alive = false }
  }, [about, asks])
  // Telegram OpenChatMessage → StickerPackScreen: a tap opens the sticker's set, never a photo viewer. One on its way
  // (B269) has no copy on the server yet to name its set.
  if (local) return <div className="sticker-view" data-sticker-url={ready?.url}>
    {ready ? ready.video ? <StickerVideo src={ready.url} loop={loopStickers} still={stillStickers} /> : <img src={ready.url} alt={tr('스티커')} draggable={false} />
      : failed ? <span className="sticker-missing">{tr('스티커')}</span> : null}
  </div>
  // B-menu-now: the pointer coming over it learns whether it is a favourite, for its menu (sticker-favourite.ts).
  return <div className="sticker-view" data-sticker-url={ready?.url} role="button" tabIndex={0} title={tr('스티커팩 보기')}
    onPointerEnter={() => learnStickerId(accountUid, chatId, message.id, message.version)}
    onClick={event => { event.stopPropagation(); showStickerPackSheet(accountUid, chatId, message.id, message.version, target) }}
    onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); showStickerPackSheet(accountUid, chatId, message.id, message.version, target) } }}>
    {ready ? ready.video ? <StickerVideo src={ready.url} loop={loopStickers} still={stillStickers} /> : <img src={ready.url} alt={tr('스티커')} draggable={false} />
      : failed ? <span className="sticker-missing">{tr('스티커')}</span> : <Spinner size={20} />}
  </div>
}

// tdesktop's radial over a medium being sent (history_view_photo.cpp:366-373, :413-456; history_view_document.cpp:923-926):
// how far it has gone up, or turning while it waits.
// P2 gaps 11-27 #7: while it goes up the ring is the medium's cancel (tdesktop _cancell while uploading,
// history_view_photo.cpp:772-773 · :975-976, history_view_gif.cpp:856) — a button with ✕.
export function SendingRing({ value, className, label = tr('업로드 중'), onCancel }: { value: number | null; className?: string; label?: string; onCancel?(): void }) {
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
// backlog #76: the press of a file, and what its line says, for the bubble and for the chat info's «파일» tab alike (tdesktop's
// shared files row opens the document as the bubble does, overview_layout.cpp:1366-1369). `register` leaves the file's
// state for the chat's menu («폴더에서 보기», file-states.ts) — the bubble's only.
export function useFilePress(accountUid: string, chatId: string, message: ChatMessage, part: NonNullable<ChatMessage['attachments']>[number], onOpen: (message: ChatMessage, index: number) => void, register = true) {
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
  useEffect(() => { if (!register) return; setFileState(key, file?.state ?? null); return () => setFileState(key, null) }, [key, file?.state, register])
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
  return { file, press, status, total }
}
// #539 (contracts/539-file-thumb.md, tdesktop HistoryDocumentThumbed — history_view_document.cpp:844-905): a file that came
// with its picture is drawn in a 74 px tile in place of the round button; the button sits in the tile's middle while the
// file is not here (to fetch it, or the ring of one coming or going) and is gone once it is (:865-868). A hidden message's
// picture is blurred under its lock. Without a picture the round button stays, as before.
function FileLook({ thumb, blind, icon, button }: { thumb: string; blind?: boolean; icon: ReactNode; button: ReactNode }) {
  const src = inlineJpegSrc(thumb)
  if (!src) return <span className="file-message-icon">{icon}</span>
  return <span className={`file-message-thumb${blind ? ' blurred' : ''}`}><img src={src} alt="" aria-hidden="true" draggable={false} />
    {button ? <span className="file-thumb-button">{button}</span> : null}</span>
}
// The file's picture, when it is a whole JPEG (fileThumbOk); one file to a message.
function fileThumb(message: ChatMessage): string {
  const thumb = message.mediaMetadata?.thumbData
  return (message.attachments?.length ?? 0) === 1 && fileThumbOk(thumb) ? thumb : ''
}

function FileMessage({ accountUid, chatId, message, part, onOpen, time }: { accountUid: string; chatId: string; message: ChatMessage
  part: NonNullable<ChatMessage['attachments']>[number]; onOpen(message: ChatMessage, index: number): void; time?: ReactNode }) {
  const { file, press, status, total } = useFilePress(accountUid, chatId, message, part, onOpen)
  const thumb = fileThumb(message)
  const ring = file?.state === 'loading' ? <><SendingRing value={total ? Math.min(1, file.loaded / total) : null} label={tr('내려받는 중')} /><X size={16} className="file-message-stop" /></> : null
  return <button type="button" className={`file-message${thumb ? ' thumbed' : ''}${file?.state === 'remote' ? ' remote' : ''}${time ? ' with-time' : ''}`}
    aria-label={`${part.name} · ${file?.state === 'loading' ? tr('내려받기 멈추기') : file?.state === 'remote' ? tr('파일 내려받기') : tr('파일 열기')}`}
    onClick={event => { event.stopPropagation(); press() }}>
    <FileLook thumb={thumb} icon={ring ?? (file?.state === 'remote' ? <Download size={20} /> : <FileIcon size={20} />)} button={ring ?? (file?.state === 'remote' ? <Download size={20} /> : null)} />
    <span className="file-message-text"><FileName name={part.name} /><small>{status}{time}</small></span>
  </button>
}

// local (B269): a message on its way, drawn by the same views as the server's copy — the ring over it while it goes up.
export function Attachments({ accountUid, chatId, message, own, onOpen, local, time }: { accountUid: string; chatId: string; message: ChatMessage; own: boolean; onOpen(message: ChatMessage, index: number): void
  // bytes: how much of an upload has gone, and its whole (P2 gaps-16 ★5).
  // upload (P2 gaps-34 #4): the outbox's progress as it came, for an album's own ring on each tile.
  // time: the room the message's time takes on the size's line of its last file, when the time is the bubble's own there (as on the phones).
  time?: ReactNode
  local?: { progress: number | null; going: boolean; bytes?: { loaded: number; total: number }; upload?: LocalOutgoing['progress']; cancel?(): void } }) {
  const parts = message.attachments ?? []
  // P2 gaps-34 #4 (tdesktop history_view_photo.cpp:772 · :975): an album's photos each draw their own upload at their place in
  // the mosaic — nothing once gone up, the share of the one going up (its ✕ cancels the message), a turning ring for the rest.
  const albumRings = local?.going && parts.length > 1 && albumPartProgress(local.upload, 0) ? parts.map(part => {
    const state = albumPartProgress(local.upload, part.index)
    return state && state.state !== 'done' ? { index: part.index, value: state.state === 'going' ? state.value : null, going: state.state === 'going' } : null
  }).filter(ring => ring !== null) : null
  const ring = local?.going && !albumRings ? <SendingRing value={local.progress} className="over-media" onCancel={local.cancel} /> : null
  if (message.kind === 'voice' && parts[0] && !parts[0].blind) return <VoicePlayer accountUid={accountUid} chatId={chatId} message={message} own={own} />
  if (message.kind === 'video' && message.circular && parts.length === 1 && !parts[0]!.blind) return ring ? <div className="local-media"><RoundVideo accountUid={accountUid} chatId={chatId} message={message} />{ring}</div>
    : <RoundVideo accountUid={accountUid} chatId={chatId} message={message} />
  if (message.kind === 'sticker' && parts[0] && !parts[0].blind) return <StickerView accountUid={accountUid} chatId={chatId} message={message} local={Boolean(local)} />
  // #496: one going up is stopped by its press, as one coming down is (FileMessage): the ✕ in its ring, and «gone / all» under its
  // name (history_view_document.cpp:972 · :1755 · :1775 — FormatDownloadText for an upload too).
  const stop = message.kind === 'file' && local?.going ? local.cancel : undefined
  const fileTime = message.kind === 'file' && !fileThumb(message) ? time : undefined
  if (message.kind === 'file') return <>{parts.map(part => local || part.blind || !part.available
    ? <button key={part.index} type="button" className={`file-message${fileThumb(message) ? ' thumbed' : ''}${local ? ' sending' : ''}${fileTime && part === parts.at(-1) ? ' with-time' : ''}`} disabled={!part.available && !stop} aria-label={stop ? `${part.name} · ${tr('업로드 취소')}` : undefined}
      onClick={event => { event.stopPropagation(); if (stop) stop(); else onOpen(message, part.index) }}>
      <FileLook thumb={fileThumb(message)} blind={part.blind}
        icon={part.blind ? <LockKeyhole size={20} /> : local?.going ? <><SendingRing value={local.progress} />{stop && <X size={16} className="file-message-stop" />}</> : <FileIcon size={20} />}
        button={part.blind ? <LockKeyhole size={20} /> : local?.going ? <><SendingRing value={local.progress} />{stop && <X size={16} className="file-message-stop" />}</> : null} />
      <span className="file-message-text"><FileName name={part.name} /><small>{local ? local.going ? local.bytes ? `${bytes(local.bytes.loaded)} / ${bytes(local.bytes.total)}` : part.size ? `${bytes((local.progress ?? 0) * part.size)} / ${bytes(part.size)}` : tr('업로드 중') : tr('보내는 중') : part.available ? (part.size ? bytes(part.size) : tr('파일')) : tr('아직 열 수 없습니다')}{part === parts.at(-1) ? fileTime : null}</small></span>
    </button>
    : <FileMessage key={part.index} accountUid={accountUid} chatId={chatId} message={message} part={part} onOpen={onOpen} time={part === parts.at(-1) ? fileTime : undefined} />)}</>
  const metadata = message.mediaMetadata
  const single = parts.length === 1
  // iOS records a photo's size in mediaWidthPx/mediaHeightPx and a video's in videoWidthPx/videoHeightPx.
  const width = metadata?.mediaWidthPx ?? metadata?.videoWidthPx, height = metadata?.mediaHeightPx ?? metadata?.videoHeightPx
  const ratio = width && height ? width / height : null
  // B310 (tdesktop GroupedMedia + Ui::LayoutMediaGroup): an album is a mosaic of its photos by their own shapes, every one
  // inside the group's width; the sizes the message carries (imageWidthsPx/imageHeightsPx) place them before they load.
  const mosaic = parts.length > 1 ? albumMosaic(parts.length, metadata) : null
  return <div className={`media-grid ${mosaic ? 'mosaic' : `count-${Math.min(parts.length, 4)}`}${local ? ' local-media' : ''}`} style={mosaic ? { aspectRatio: `${mosaic.width} / ${mosaic.height}` } : single && ratio ? { width: singleMediaWidth(ratio) } : undefined}>{parts.map(part => <MediaTile key={part.index} accountUid={accountUid} chatId={chatId} message={message} part={part} single={single} ratio={ratio} place={mosaic?.tiles[part.index]}
    label={mediaTileLabel(part, metadata?.videoDuration, Boolean(message.circular), formatDuration)}
    onOpen={onOpen} />)}{ring}{mosaic && albumRings?.map(item => {
      const place = mosaic.tiles[item.index]
      return place ? <span key={`ring-${item.index}`} className="album-ring" style={{ left: `${place.left}%`, top: `${place.top}%`, width: `${place.width}%`, height: `${place.height}%` }}>
        <SendingRing value={item.value} className="over-media" onCancel={item.going ? local?.cancel : undefined} /></span> : null
    })}</div>
}

// The link under the pointer when a message menu opens, for Telegram's «링크 복사» / «이메일 복사».
export interface MessageLink { url: string; email: boolean }
// The album item under the pointer, so «저장» saves that picture.
// MorseOutgoingMessageStatusChrome .sent(read: true): iOS draws a read message as `checkmark.circle.fill` in readCheck,
// and Android as the same filled circle; sent stays one tick. #1162 (the user, 12-28): the tick is thin and small and cut out of the circle, so
// what lies behind shows through and one colour draws it: Android's morse_ic_read_check, path for path, its circle as large here as before.
// Review 11-28 15:2x ②: a menu row draws it at its icons' 18.
export function ReadMark({ size = 15 }: { size?: number } = {}) {
  return <svg className="read-mark" width={size} height={size} viewBox="0.6 0.6 12.8 12.8" role="img" aria-label={tr('읽음')}>
    <path fill="currentColor" fillRule="evenodd" d="M7,1A6,6 0,1 1,7 13A6,6 0,1 1,7 1ZM4.75,7.68L5.95,9.18A0.42,0.42 0,0 0,6.63,9.15L9.15,5.31A0.42,0.42 0,0 0,8.45,4.85L6.25,8.21L5.41,7.16A0.42,0.42 0,0 0,4.75,7.68Z" />
  </svg>
}

export interface MessageMenuTarget { link?: MessageLink; part?: number; selectedText?: string }
// P2 gaps-11 #7 (history_inner_widget.cpp:2828-2855): the text chosen inside this one message, when the pointer is on it — tdesktop's
// isUponSelected = 1. A choice reaching another message, or the pointer beside it, gives the message's usual menu.
export function chosenTextAt(element: HTMLElement, x: number, y: number): string | undefined {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return undefined
  if (!element.contains(selection.anchorNode) || !element.contains(selection.focusNode)) return undefined
  if (!Array.from(selection.getRangeAt(0).getClientRects()).some(rect => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom)) return undefined
  return selection.toString() || undefined
}

export interface MessageViewProps {
  accountUid: string; chatId: string; message: ChatMessage; own: boolean; layout: MessageLayout; read: 'sent' | 'read'
  selecting: boolean; selected: boolean; highlighted: boolean
  // B543: pinned in this chat («나에게만» or «모두에게»), shown as a pin before the time (tdesktop BottomInfo Flag::Pinned).
  pinned?: boolean
  // #933: one's own message in a group that counts who has not read it, and how many have not (0: no number).
  counted?: boolean; unread?: number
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
  const translation = useTranslation(accountUid, props.translationRoom ?? chatId, message.id), find = useFoundQuery(accountUid, props.translationRoom ?? chatId, message.id)
  // P2 gaps-5: tdesktop «Use large emoji» off draws an emoji-only message as text (history_view_element.cpp:1749-1757).
  const largeEmoji = useDesktop(snapshot => snapshot?.preferences.largeEmoji ?? true)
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
  const time = positionMilliseconds(message.position)
  // P2 gaps-17 #8 (history_view_bottom_info.cpp:759-764 ForwardedDate): in Saved Messages a forwarded message shows its original's time.
  const savedFrom = chatId === `memo_${accountUid}` && message.forward?.date ? message.forward.date : null
  const local = props.outgoing?.item, failed = local ? deliveryFailed(local.state) : false
  // The sender's name over a group's bubble; P2 gaps-13 ★9 (history_view_message.cpp:1087 · :1138-1154): the owner's carries «방장» on its right.
  const nameStyle = { color: `var(--name-${groupNameColorIndex(message.senderId)})` }
  const nameLine = layout.name && !own && message.senderName ? (selecting || message.system || layout.roomOnly ? <div className="bubble-name ellipsis" style={nameStyle}>{message.senderName}</div>
    : <button type="button" className="bubble-name ellipsis" style={nameStyle} onClick={event => { event.stopPropagation(); controller.openPersonInfo(message.senderId, message.senderName ?? '') }}>{message.senderName}</button>) : null
  const openMenu = (event: MouseEvent<HTMLElement>): void => {
    if (local) { event.preventDefault(); props.outgoing!.onMenu(local, pointFor(event, event.currentTarget)); return }
    // While choosing, a chosen message has the selection's menu (B53 · B61) and one not chosen its own (P2 gaps-35 S1).
    if (message.encrypted) return
    // Text chosen from this message into another keeps the system's copy, as before (gaps-11 #7 takes one message's part).
    const selection = window.getSelection()
    if (selection && !selection.isCollapsed && event.currentTarget.contains(selection.anchorNode) !== event.currentTarget.contains(selection.focusNode)) return
    event.preventDefault()
    const anchor = (event.target as HTMLElement).closest<HTMLAnchorElement>('a.bubble-link')
    const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-part-index]')
    props.onMenu(message, pointFor(event, event.currentTarget), {
      link: anchor?.dataset.link ? { url: anchor.dataset.link, email: anchor.dataset.email !== undefined } : undefined,
      part: tile ? Number(tile.dataset.partIndex) : undefined,
      selectedText: chosenTextAt(event.currentTarget, event.clientX, event.clientY)
    })
  }
  // #927 C15: a service line has the menu as well — its words, and «나에게만 삭제» (tdesktop HistoryItem::canDelete, history_item.cpp:3546-3570; Android 973b7fc66).
  if (message.system) return <div className="history-service" data-message-id={message.id} onContextMenu={selecting ? undefined : openMenu}><span className="service-pill selectable">{message.text || messageKindLabel(message.kind) || tr('시스템 메시지')}{message.startsHere && `\n${tr('들어온 뒤의 대화부터 볼 수 있어요')}`}</span></div>
  // Caption translation: a photo's or a video's caption is shown translated in its own place, as a text is (translationText).
  const translated = !message.encrypted && translation?.status === 'shown' && translation.source === translationText(message) && (translation.manual || props.autoTranslate) ? translation.text : null
  const media = !message.encrypted && message.kind !== 'text' && (message.attachments?.length ?? 0) > 0
  // A poll is a card with no attachment, so it never reached `Attachments`, which draws only what a
  // message carries — a received poll showed as a bubble reading «투표» and nothing else. It is drawn
  // here beside the attachments instead, inside the ordinary bubble, as Telegram draws one.
  const poll = !message.encrypted && message.kind === 'poll' && message.poll ? message.poll : null
  const call = !message.encrypted && message.kind === 'call'
  // A caption with nothing to read (spaces, zero-width characters) is no caption: it would only add an empty
  // line and keep the picture in a bubble.
  const caption = message.caption ?? '', blankCaption = !/[^\s\u200B-\u200D\u2060\uFEFF]/.test(caption)
  const text = message.encrypted ? tr('이 기기에서 열 수 없는 비밀 메시지입니다.') : message.kind === 'text' ? translated === null ? shownWords(message) : shownTranslation(translated, message) : media && blankCaption ? '' : translated ?? caption
  // Telegram draws a video message on its own, never inside a bubble.
  const round = media && ((message.kind === 'video' && message.circular) || message.kind === 'sticker')
  // A bubble has room for the whole notice, and Telegram puts it in the message's own text; every other
  // place has one line, and gets the name (message-kinds.ts).
  // Contract chat-themes §6 (#235, review 12-06 21:4x): a group sender's name in one of twenty colours by their uid, the
  // same as iOS and Android, one table per mode (tokens.css --name-0…19), whatever the chat theme.
  const plainLabel = local?.voicePreview ? '' : !message.encrypted && message.kind !== 'text' && !media && !poll && !call
    ? (message.kind === 'unsupported' ? unsupportedMessageNotice() : message.kind === 'location' && message.place ? tr('위치 · {0}', [message.place]) : messageKindLabel(message.kind, message.circular))
    : local && message.kind === 'text' && !message.text ? tr('첨부') : ''
  // A text message made only of emoji is drawn large with no bubble; a shared channel keeps the words before its
  // address and shows the channel as a card (iOS MorseChatManualTextBubble).
  // #993: a channel's post shared as a card is drawn in place of the words, the link and the forward header the message carries for older apps.
  const shared = message.encrypted ? undefined : message.postCard
  const plainText = !message.encrypted && message.kind === 'text' && translated === null && !shared
  // A note iOS kept in the memo room's own messages, drawn as the note it is rather than as its wire
  // (MorseChatUIKitNativeBubbleRow: memoContentRow, gated on the room being memo_{uid}). It carries no
  // link card, as iOS leaves its linkURL nil.
  const memo = plainText && chatId.startsWith('memo_') ? decodeMemoNote(message.text) : null
  // #1172: a note sent to the chat, as it looks; translated, its words are shown as any text's are.
  const note = plainText ? noteOf(message) : null
  const emojiBody = plainText && !memo && !note && largeEmoji ? emojiOnlyBody(message.text) : null, emojiOnly = emojiBody !== null
  const card = plainText && !memo && !note && !emojiOnly ? linkCardFor(message.text) : null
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
  // #933 (contracts/933-group-unread-count.md §7-2): the number is drawn once the server has the message. Whether the time stands on the text's last line, or in
  // the reactions' last row, is always decided as with two digits — on its way, and once all have read it — so no number changes the bubble's height: a hidden
  // twin of them, as wide as a bubble may be, holds that height, and what is seen takes the width of the number as it is (history.css .bubble-twin).
  const counted = own && props.counted === true, unread = counted && (!local || local.state === 'sent') ? props.unread ?? 0 : 0
  const spaceFor = (count: number): ReactElement => <span className={`bubble-meta-space${message.edited ? ' edited' : ''}${own ? ' own' : ''}${pinned ? ' pinned' : ''}`} style={count ? { marginRight: unreadPillTakes(count) } : undefined} />
  const sized = counted && !round, metaSpace = spaceFor(counted && round ? unreadMost : unread)
  // B543: tdesktop draws the pin in the date line (history_view_bottom_info.cpp:328-337, its width :607-608); iOS and
  // Android put it first, before «수정됨» (MessageBubbleLayoutCalculator.swift:626-630, MessengerView.kt:5819-5823).
  const dateLine = (pill: ReactNode): ReactElement => <span className={`bubble-meta${inlineMeta ? ' inline' : ''}`}>
    {pill}
    {pinned && <Pin size={12} className="bubble-pin" aria-label={tr('고정됨')} />}
    {/* gaps-16 #12 (review 12-06 07:3x): «수정됨» on emoji alone too — history_view_bottom_info.cpp:694-695 · media_unwrapped.cpp:277. */}
    {message.edited && <span>{tr('편집됨')}</span>}
    <time dateTime={new Date(savedFrom ?? time).toISOString()}>{savedFrom ? savedFromTime(savedFrom) : messageTime(time)}</time>
    {local ? (failed ? null : local.state === 'sent' ? <Check size={15} aria-label={tr('보냄')} />
      : <SendingClock size={13} label={local.state === 'uploading' ? tr('업로드 중') : tr('보내는 중')} />)
      : own && (read === 'read' ? <ReadMark /> : <Check size={15} aria-label={tr('보냄')} />)}
  </span>
  const meta = dateLine(unread > 0 ? <UnreadPill count={unread} /> : null)
  // A photo on its way opens as the server's copy does (the user's own log, 12-24: a press on one just sent did nothing until that copy came);
  // a video and a file have nothing here to open.
  const onOpen = local && message.kind !== 'image' ? () => {} : props.onOpenMedia
  // A medium on its way carries the ring of its upload (B269); nothing for the server's copy.
  const going = local ? !failed && local.state !== 'sent' && (local.state === 'uploading' || Boolean(local.progress)) : false
  // P2 gaps-16 ★5 (history_view_file.cpp:83-84 FormatDownloadText): an upload's bytes for the file row, as a download's.
  const sending = local ? { progress: sendingProgress(local.progress), going, upload: local.progress, bytes: local.progress && local.progress.total > 0 ? { loaded: Math.min(local.progress.loaded, local.progress.total), total: local.progress.total } : undefined, cancel: going && props.outgoing?.onCancel ? () => props.outgoing!.onCancel!(local) : undefined } : undefined
  const forwardHeader = shared ? null : local?.forwarded ? <ForwardedOnItsWay /> : !message.encrypted && message.forward ? <ForwardedHeader accountUid={accountUid} forward={message.forward} disabled={selecting} roomOnly={layout.roomOnly} /> : null
  const replyQuote = !message.encrypted && message.reply ? <ReplyQuote preview={message.reply} onOpen={local ? undefined : () => props.onJumpReply(message)}
    onUnasked={local ? undefined : () => { void window.morse.replyShown(accountUid, chatId, message.id).catch(() => {}) }} /> : null
  const reactionRow = (line: ReactElement): ReactElement => <div className="bubble-reactions">{[...message.reactions].sort((a, b) => Number(b.selected) - Number(a.selected)).slice(0, 20).map(reaction => {
    // P2 gaps-65 = gaps-58: the three apps' rule (shared/reaction-faces.ts) — photos instead of a number in a 1:1 always, else while
    // all the reactions together are three or fewer; a chip whose people are not all known shows its number.
    const facesShown = reactionFacesShown(message.reactions.map(reaction => reaction.count), layout.direct === true)
    const faces = facesShown && reaction.users && reaction.users.length >= Math.min(reaction.count, reactionFaceSlots(reaction.count, layout.direct === true)) ? reaction.users.slice(0, reactionFaceSlots(reaction.count, layout.direct === true)) : null
    return <button key={reaction.emoji} type="button" className={reaction.selected ? 'selected' : undefined}
      aria-pressed={reaction.selected} aria-label={`${reaction.emoji} ${reaction.count}${reaction.users?.length ? ` · ${reaction.users.map(user => user.name).join(', ')}` : ''}`} disabled={selecting || !message.version}
      onClick={event => { event.stopPropagation(); props.onReaction(message, reaction.emoji) }}
      onContextMenu={event => { if (!reaction.users?.length) return; event.preventDefault(); event.stopPropagation(); showReactionPeople(reaction.emoji, reaction.count, reaction.users, accountUid, !layout.roomOnly, chatId) }}>
      <span>{reaction.emoji}</span>{faces ? <span className="bubble-reaction-faces">{faces.map(user => <ReactorAvatar key={user.uid} user={user} size={20} roomOnly={layout.roomOnly} />)}</span> : reaction.count}
    </button>
  })}{inlineMeta && line}</div>
  const words = plainLabel ? <em className={message.kind === 'unsupported' ? 'unsupported' : undefined}>{plainLabel}</em> : message.encrypted ? text : <LinkedText accountUid={accountUid} text={shown} disabled={selecting} find={find} />
  return <div className={rowClass(own, layout, `${selected ? ' selected' : ''}${highlighted ? ' highlight' : ''}${selecting ? ' selecting' : ''}${failed ? ' failed' : ''}`)}
    data-message-id={local ? undefined : message.id} data-local-id={local ? message.id : undefined} onContextMenu={openMenu} onClick={selecting && !local ? () => props.onToggle(message) : undefined}
    onDoubleClick={event => { if (!local && !selecting && !message.encrypted && (event.target as HTMLElement).closest('.bubble') && !onMessageText(event.target, event.clientX, event.clientY)) { window.getSelection()?.removeAllRanges(); props.onReply(message) } }}>
    {selecting && <span className="history-check" role="checkbox" aria-checked={selected} aria-label={tr('선택')}><RoundCheck checked={selected} /></span>}
    {failed && <button type="button" className="history-failed" aria-label={tr('보내지 못한 메시지 메뉴')} onClick={event => props.outgoing!.onMenu(local!, pointFor(event, event.currentTarget))}><CircleAlert size={22} /></button>}
    {/* B266 — tdesktop Element::fromLink / fromPhotoLink (history_view_element.cpp:2458-2493, .h:725-727): the sender's
        name and picture in a group open them as a person. Not in a channel's discussion room, which shows its owner by
        the room's name and its people by the room's own copies only (iOS MorseGroupChatSenderDisplay). */}
    {layout.gutter && <span className="history-photo">{layout.photo && (selecting || message.system || layout.roomOnly ? <UserAvatar uid={message.senderId} name={message.senderName || '?'} size={33} roomOnly={layout.roomOnly} />
      : <button type="button" className="history-photo-button" aria-label={message.senderName || tr('보낸 사람')} onClick={event => { event.stopPropagation(); controller.openPersonInfo(message.senderId, message.senderName ?? '') }}>
        <UserAvatar uid={message.senderId} name={message.senderName || '?'} size={33} roomOnly={layout.roomOnly} />
      </button>)}</span>}
    <div className={`bubble${message.encrypted ? ' encrypted' : ''}${mediaOnly ? ' media-only' : ''}${overMedia ? ' info-over' : ''}${bare ? ' bare' : ''}${round ? ' round' : ''}${emojiOnly ? ' emoji-only' : ''}${card?.url ? ' has-link-card' : ''}${shared ? ' has-post-card' : ''}`}>
      {nameLine && (layout.owner ? <div className="bubble-name-row">{nameLine}<span className="bubble-name-badge">{tr('방장')}</span></div> : nameLine)}
      {/* B263: the server names the original's sender by their privacy (forwardInfo); until it has, the header says only
          that it is a forward, in the place and look the confirmed one takes. */}
      {/* #493 (iOS 089daa69e, Telegram's standalone reply): a round video or a sticker has no bubble to hold its forward
          header and its reply, so they stand beside it, away from the row's edge; not while selecting. */}
      {round ? !selecting && (forwardHeader || replyQuote) && <div className="bubble-beside">{forwardHeader}{replyQuote}</div> : <>{forwardHeader}</>}
      {local?.storyReply ? <div className="bubble-label">{tr('스토리 답장')}</div> : !message.encrypted && message.storySource && <StorySource source={message.storySource} />}
      {!round && replyQuote}
      {local?.voicePreview ? <div className="voice-message own local"><QueuedVoicePlay accountUid={accountUid} item={local} /><span className="voice-message-body"><small>{tr('음성 메시지 · {0}', [formatDuration(local.voicePreview.duration)])}</small></span></div>
        : media && (overMedia ? <div className="bubble-media"><Attachments accountUid={accountUid} chatId={chatId} message={message} own={own} onOpen={onOpen} local={sending} />{meta}</div>
        : <Attachments accountUid={accountUid} chatId={chatId} message={message} own={own} onOpen={onOpen} local={sending} time={mediaOnly && !inlineMeta ? spaceFor(counted ? unreadMost : 0) : undefined} />)}
      {poll && <PollCard accountUid={accountUid} message={message} poll={poll} />}
      {shared && <PostCardBody accountUid={accountUid} card={shared} own={own} line={inlineMeta ? null : meta} disabled={selecting} />}
      {call ? <CallRow message={message} /> : memo ? <div className="bubble-memo selectable">
        {memo.title.trim() && <strong><NotebookPen size={14} aria-hidden />{memo.title.trim()}{!memo.body && metaSpace}</strong>}
        {/* The date sits at the bubble's end, so the room it needs belongs to the note's last line. */}
        {memo.body ? <span>{memo.body}{metaSpace}</span> : !memo.title.trim() && metaSpace}
      </div>
        : note ? <NoteBubble accountUid={accountUid} message={message} note={note} pressable={!local && !selecting && !message.alone && Boolean(message.version) && props.onReaction !== undefined} />
        : emojiBody ? emojiBody : !shared && !local?.voicePreview && (text || plainLabel || !media) && (sized && !card?.url && !inlineMeta
          ? <div className="bubble-text selectable bubble-sized"><div>{words}{metaSpace}</div><div className="bubble-twin" aria-hidden="true">{plainLabel ? words : shown}{spaceFor(unreadMost)}</div></div>
          : <div className="bubble-text selectable">{words}{!card?.url && !inlineMeta && metaSpace}</div>)}
      {card?.url && <LinkCard accountUid={accountUid} text={message.text} disabled={selecting} />}
      {/* B113: a sign-in this person may not have made leads to where its session ends (A13-5 §3-4 «기기 관리»). */}
      {message.notice && systemNoticeShortcut(message.notice) === 'sessions' && <button type="button" className="bubble-notice-action" disabled={selecting}
        onClick={event => { event.stopPropagation(); showSessionsBox(accountUid) }}>{tr('기기 관리')}</button>}
      {message.notice && systemNoticeShortcut(message.notice) === 'two-step' && <button type="button" className="bubble-notice-action" disabled={selecting}
        onClick={event => { event.stopPropagation(); showTwoStepBox(accountUid) }}>{tr('2단계 인증')}</button>}
      {message.notice && systemNoticeShortcut(message.notice) === 'recovery-code' && <button type="button" className="bubble-notice-action" disabled={selecting}
        onClick={event => { event.stopPropagation(); void changeBackupCode(accountUid) }}>{tr('복구 코드')}</button>}
      {!media && local?.progress && <div className="bubble-progress" role="progressbar" aria-valuenow={Math.round(100 * (sendingProgress(local.progress) ?? 0))} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.round(100 * (sendingProgress(local.progress) ?? 0))}%` }} /></div>}
      {!inlineMeta && !overMedia && !shared && meta}
      {message.reactions.length > 0 && (counted && inlineMeta ? <div className="bubble-sized">{reactionRow(meta)}
        <div className="bubble-twin" aria-hidden="true">{reactionRow(dateLine(<span className="bubble-unread" style={{ width: unreadPillWidth(unreadMost) }} />))}</div></div> : reactionRow(meta))}
    </div>
    {failed && local?.reason && <div className="history-failed-reason">{local.reason}</div>}
  </div>
})

// #420 (contracts/420-app-tables.md §1): a call in the chat it was made in — a round telephone, the words of call-line.ts, and the bubble's own date line
// under them, as tdesktop's Call media draws one (history_view_call.cpp: its text, the date and the time talked beside a round telephone). Nothing to press
// yet: calling back is another piece. A call that was answered shows which way it went.
function CallRow({ message }: { message: ChatMessage }) {
  const { call } = message, words = callLineText(call), spoken = callLineText(call, true)
  const Icon = call?.voice && call.outcome === 'answered' ? call.out ? PhoneOutgoing : PhoneIncoming : Phone
  return <div className={`call-line${callMissed(call) ? ' missed' : ''}`}>
    <span className="call-line-icon"><Icon size={20} aria-hidden /></span>
    {spoken === words ? <strong>{words}</strong> : <><strong aria-hidden="true">{words}</strong><span className="sr-only">{spoken}</span></>}
  </div>
}

// B384: a text made only of emoji is drawn large with no bubble from the moment it is sent — tdesktop decides an isolated
// emoji from the message's own text (Element::refreshMedia, history_view_element.cpp:1755-1758; isolatedEmoji :1826-1827),
// for a local message on its way as for the server's copy. The one test and the one drawing, for both rows.
function emojiOnlyBody(text: string): ReactElement | null {
  return emojiOnlyText(text) ? <div className="bubble-emoji selectable" style={{ fontSize: emojiOnlyFontSize(text) }}>{text.trim()}</div> : null
}
