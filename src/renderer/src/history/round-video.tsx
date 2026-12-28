// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.2.8, 272f6f5c),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
import { useEffect, useRef, useState } from 'react'
import { Play, VolumeX } from 'lucide-react'
import { inlineJpegSrc } from '../../../shared/media-metadata'
import type { ChatMessage } from '../../../shared/model'
import { tr } from '../../../shared/i18n'
import { duration as formatDuration } from '../app/format'
import { Spinner } from '../ui/controls'
import { endPlayback, isCurrentPlayback, roomName, startPlayback, useRoundPlayback } from './playback-bar'
import { playbackFrom } from './voice-queue'
import { useRoundLoop } from './round-loop'
import { MediaUnreadDot, useMediaUnread } from './media-unread'
import { thumbFallsShort, useVideoFrame } from './video-frame'

// Telegram's round video message (history_view_gif.cpp, isVideoMessage): the square video cut to a
// circle no wider than maxVideoMessageSize (240px), its length at the bottom. A press does not open the
// viewer - ResolveDocument hands a video message to Media::Player::playPause - so it plays right in the
// bubble with sound, a ring round the edge showing how far it has gone. Its thumbnail follows the same
// blur rule as any video's (sharp from 240px).
//
// #631: until it is pressed it plays there by itself, silent and over again, while it can be seen (round-loop.ts), with a crossed-out
// speaker at the top (displayMute, :915-922) and its length below. The press gives the same picture its sound, from the
// start; ended or closed in the bar, it goes back to playing silent. Only what is pressed is in the player (playback-bar.tsx).
// `still`: in a list of them (the shared voice list), where tdesktop draws rows, none plays before it is pressed.
export function RoundVideo({ accountUid, chatId, message, still = false }: { accountUid: string; chatId: string; message: ChatMessage; still?: boolean }) {
  const part = message.attachments?.[0], available = Boolean(part?.available)
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle')
  // Where the press opened it itself: one that does not play by itself.
  const [opened, setOpened] = useState<string | null>(null)
  const [position, setPosition] = useState({ at: 0, length: 0 })
  // Whether the video has a picture of its own to show, and whether all of it has come.
  const [drawn, setDrawn] = useState(false), [whole, setWhole] = useState(false)
  const [sharp, setSharp] = useState<boolean | null>(null), [short, setShort] = useState(false), place = useRef<HTMLButtonElement>(null)
  const video = useRef<HTMLVideoElement | null>(null), request = useRef<string | null>(null)
  // 1-21 review ②: the element given to the player, kept here — React has set the DOM ref `video` to null by the time
  // the cleanup below runs, so the round video stayed the player's (its bar in every chat) after its bubble went.
  const played = useRef<HTMLVideoElement | null>(null)
  const sounding = useRoundPlayback(message.id), unread = useMediaUnread(accountUid, chatId, message)
  const loop = useRoundLoop(place, accountUid, chatId, message, available && !opened && !still, sounding && !opened)
  const url = opened ?? loop.url, looping = Boolean(loop.url) && !opened && !sounding
  // Its first frame (#613) is read out of the video apart only where the video itself does not come, or once it is here whole.
  const carried = message.mediaMetadata?.thumbData ?? '', frame = useVideoFrame(place, accountUid, chatId, message, 0, available && (!carried || sharp === false || short), whole || !loop.allowed)
  const thumb = frame || carried, seconds = message.mediaMetadata?.videoDuration ?? 0
  useEffect(() => () => {
    played.current?.pause(); endPlayback(played.current)
    const id = request.current; if (id) void window.morse.closeMedia(accountUid, id).catch(() => {})
  }, [accountUid])
  useEffect(() => { setDrawn(false) }, [url])
  function sound(element: HTMLVideoElement, from: number | null): void {
    element.loop = false; element.muted = false
    if (from !== null) element.currentTime = from
    played.current = element; startPlayback({ accountUid, chatId, messageId: message.id, kind: 'round', element, from: playbackFrom(message, accountUid, roomName(chatId)) })
    // A picture already going makes no «play» of its own.
    void element.play().then(() => { if (isCurrentPlayback(element) && !element.paused) setState('playing') }).catch(error => { if ((error as Error).name !== 'AbortError' && !element.error) setState('error') })
  }
  // Silent, while it can be seen; what the press took to the player is the player's.
  useEffect(() => {
    const element = video.current
    if (!element || !looping || state === 'loading') return
    element.muted = true; element.loop = true; element.defaultPlaybackRate = element.playbackRate = 1
    if (loop.seen) void element.play().catch(() => {}); else element.pause()
  }, [loop.url, loop.seen, looping, state === 'loading'])
  // Out of the player — ended, closed in its bar, or another took its place: back to the start, silent.
  const was = useRef(false)
  useEffect(() => {
    if (was.current && !sounding && !opened) { setState(now => now === 'playing' || now === 'paused' ? 'idle' : now); setPosition({ at: 0, length: 0 }); if (video.current) video.current.currentTime = 0 }
    was.current = sounding
  }, [sounding])
  // Pressed: the video that plays here already, the one on its way, or else one of its own.
  useEffect(() => {
    if (state !== 'loading' || request.current || sounding) return
    if (loop.url) { if (video.current) sound(video.current, 0) } else if (loop.state !== 'opening') void open()
  }, [state, loop.url, loop.state])
  useEffect(() => { if (opened && video.current) sound(video.current, null) }, [opened])
  async function open(): Promise<void> {
    const id = crypto.randomUUID(); request.current = id
    try {
      const ready = await window.morse.openMedia(accountUid, chatId, { requestId: id, messageId: message.id, version: message.version, index: 0 })
      if (request.current !== id) return
      if (!ready.url) { request.current = null; setState('error'); return }
      setOpened(ready.url)
    } catch { if (request.current === id) { request.current = null; setState('error') } }
  }
  function press(): void {
    const element = video.current
    if (state === 'playing' && element) { element.pause(); return }
    if (state === 'paused' && element) { sound(element, null); return }
    if (state !== 'loading' && available) setState('loading')
  }
  function failed(): void {
    // Pressed and not begun yet, it goes on by itself with the next one; stopped on the way, it says so.
    if (opened || state === 'playing' || state === 'paused') setState('error')
    if (opened || sounding) endPlayback(played.current)
    // #665: one opened by the press is let go, or every later press found it still «open» and only turned.
    if (opened) {
      const id = request.current; request.current = null; setOpened(null)
      if (id) void window.morse.closeMedia(accountUid, id).catch(() => {})
      return
    }
    loop.broken()
  }
  const length = Number.isFinite(position.length) && position.length > 0 ? position.length : seconds
  const progress = length ? Math.min(1, position.at / length) : 0
  const shown = state === 'playing' || state === 'paused' ? Math.max(0, Math.ceil(length - position.at)) : length
  const silent = looping && drawn && state !== 'loading'
  const ring = 2 * Math.PI * 48
  return <button ref={place} type="button" className={`round-video ${state}`} disabled={!available} aria-label={state === 'playing' ? tr('일시 정지') : tr('영상 메시지 재생')}
    onClick={event => { event.stopPropagation(); press() }}>
    {(frame || inlineJpegSrc(thumb)) && <img className={`round-video-thumb${frame || sharp ? ' sharp' : ''}`} src={frame || inlineJpegSrc(thumb)} alt="" aria-hidden="true"
      onLoad={event => { const image = event.currentTarget, size = { width: image.naturalWidth, height: image.naturalHeight }; setSharp(Math.max(size.width, size.height) >= 240)
        if (!frame && place.current) setShort(thumbFallsShort(place.current.getBoundingClientRect(), size, { width: message.mediaMetadata?.mediaWidthPx, height: message.mediaMetadata?.mediaHeightPx }, window.devicePixelRatio || 1)) }} />}
    {url && <video key={url} ref={element => { video.current = element }} src={url} playsInline preload="auto"
      onLoadedData={() => setDrawn(true)}
      onProgress={event => { const { buffered, duration } = event.currentTarget; if (!whole && buffered.length === 1 && buffered.start(0) < .1 && buffered.end(0) > duration - .1) setWhole(true) }}
      onPlay={event => { if (isCurrentPlayback(event.currentTarget)) setState('playing') }} onPause={() => setState(current => current === 'playing' ? 'paused' : current)}
      onTimeUpdate={event => { const element = event.currentTarget; if (isCurrentPlayback(element)) setPosition({ at: element.currentTime, length: element.duration }) }}
      onEnded={event => { const element = event.currentTarget; element.currentTime = 0; setPosition({ at: 0, length: element.duration }); setState('paused') }}
      onError={failed} />}
    <svg className="round-video-ring" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="48" style={{ strokeDasharray: ring, strokeDashoffset: ring * (1 - progress) }} />
    </svg>
    {silent ? <span className="round-video-muted" aria-hidden="true"><VolumeX size={14} /></span>
      : state !== 'playing' && <span className="round-video-icon">{state === 'loading' ? <Spinner size={24} /> : <Play size={30} />}</span>}
    <span className="round-video-time">{state === 'error' ? tr('재생할 수 없습니다') : formatDuration(Math.ceil(shown))}{unread && <MediaUnreadDot />}</span>
  </button>
}
