import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { ChevronDown, Globe, Lock, Pencil, Scissors, Smile, X } from 'lucide-react'
import type { ChannelSummary } from '../../../shared/channels'
import type { PostDraftRecord, PostDraftVisibility } from '../../../shared/channel-post-drafts'
import { postAudience } from '../../../shared/post-audience'
import { backgroundImageInfo } from '../../../shared/background-photo-bytes'
import { textBesideFiles } from '../../../shared/insert-text'
import { maxPostPhotos, type PickedPostMedia, type PostMediaInput } from '../../../shared/channel-post-photo'
import { sendsOnEnter } from '../../../shared/shortcuts'
import { overviewTitle } from '../../../shared/uploads'
import { DraftWriter } from '../app/channel-drafts'
import { cancelPost, publishPost, queuedPostText, takeReturnedMedia } from '../app/channel-publish'
import { uploadPercent } from '../../../shared/channel-post-creation'
import { draftFlushers } from '../app/drafts'
import { hasFiles } from '../app/drop'
import { errorText } from '../app/format'
import { useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { EmojiPanel } from '../history/entity-panel'
import { fieldHeight } from '../history/field-height'
import { showPhotoEditor, type PhotoEdit } from '../media/photo-editor'
import { prepareChannelPostPhoto } from '../photos/prepare-channel-post-photo'
import { Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { emojiPlace, postMediaLayout } from './post-box-layout'
import { pieceMoved, usePieceOrder } from './piece-order'
import { PostVideoMark, showPostMediaStep, type PostMediaItem, type PostMediaSource, type PostMediaState } from './channel-post-media-step'
import { makePostVideo, originalPostVideo, postVideoFrame, postVideoStart, postVideoWindow, probePostVideo, type MadePostVideo } from './channel-post-video'
import { tr } from '../../../shared/i18n'

function photoDataURL(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(new Error(tr('사진 미리보기를 만들지 못했습니다.')))
    reader.readAsDataURL(new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' }))
  })
}

// #545: what the composer holds — a prepared photo, or a picked video being made (made: what is sent).
// window: a video over a minute, and the minute of it chosen (chosen: made from `start`).
// width · height: the shape it is laid out by. picked · edit (#609): the photo as it was picked, kept for the editor, and what was
// done to it there (null: nothing) — the editor opens over the photo as picked, as the chat's send box does (B518).
type ComposeVideo = { id: string; kind: 'video'; source: string; url: string; progress: number; stop: AbortController; made?: MadePostVideo; width?: number; height?: number
  window?: { duration: number; start: number; chosen: boolean } }
type ComposePhoto = { id: string; kind: 'image'; bytes: Uint8Array; url: string; width: number; height: number; picked: Blob; edit: PhotoEdit | null }
type ComposeMedia = ComposePhoto | ComposeVideo
const stepItem = (item: ComposeMedia): PostMediaItem => item.kind === 'video'
  ? { id: item.id, url: item.url, video: { progress: item.made ? null : item.progress, ...(item.made ? { width: item.made.width, height: item.made.height, file: item.made.video } : {}),
    ...(item.window && !item.made ? { window: { ...item.window } } : {}) } }
  : { id: item.id, url: item.url }

// A photo made ready for a post, with the shape it has then.
async function readyPhoto(input: Uint8Array): Promise<Pick<ComposePhoto, 'bytes' | 'url' | 'width' | 'height'>> {
  const bytes = await prepareChannelPostPhoto(input, new AbortController().signal), { width, height } = backgroundImageInfo(bytes, true)
  return { bytes, url: await photoDataURL(bytes), width, height }
}

// #1085: what a post that did not go was to show, as it was made ready then.
async function returnedItem(input: PostMediaInput): Promise<ComposeMedia> {
  const id = crypto.randomUUID(), still = input instanceof Uint8Array ? input : input.poster
  const { width, height } = backgroundImageInfo(still, true), url = await photoDataURL(still)
  return input instanceof Uint8Array ? { id, kind: 'image', bytes: input, url, width, height, picked: new Blob([new Uint8Array(input)]), edit: null }
    : { id, kind: 'video', source: '', url, progress: 1, stop: new AbortController(), made: { ...input, posterURL: url, width, height }, width, height }
}

// #609 (가) (the user 12-24, the picture ga-now-and-new.png): the pictures large across the box in the album's shape, the words in a
// field of several lines with emoji, who can see it in words, and «추가 · 취소 · 게시» at the foot — as the chat's send box and tdesktop's
// (send_files_box.cpp) lay a picture and its words out. The draft is kept on this device; one press publishes through the durable
// creation journal.
// closed (#993): a private channel whose posts can be shared with friends — «구독자만» until its author chooses (shared/post-audience.ts).
function ChannelPostBox({ accountUid, channelId, name, type, closed, close }: { accountUid: string; channelId: string; name: string; type?: ChannelSummary['type']; closed: boolean; close(): void }) {
  const enterToSend = useDesktop(snapshot => snapshot?.preferences.enterToSend ?? true), platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported')
  const [text, setText] = useState(''), [visibility, setVisibility] = useState<PostDraftVisibility>(postAudience('public', closed))
  const [loaded, setLoaded] = useState(false), [sending, setSending] = useState(false)
  const progress = useDesktop(snapshot => snapshot?.postCreation?.progress ?? null), going = sending && progress ? uploadPercent(progress) : null
  const [photos, setPhotoState] = useState<ComposeMedia[]>([]), [picking, setPicking] = useState(false)
  const [emojis, setEmojis] = useState<ReturnType<typeof emojiPlace> | null>(null), [dropping, setDropping] = useState(false)
  const field = useRef<HTMLTextAreaElement>(null)
  // #544: the picked media, read live by the «새 게시물» step in its layer; every change goes through setPhotos, so the step
  // sees it at once, before this composer draws again.
  const photosRef = useRef(photos), pickingRef = useRef(false), addRef = useRef<() => void>(() => {}), mediaStep = useRef<string | null>(null)
  const media = useMemo(() => {
    const listeners = new Set<() => void>()
    let state: PostMediaState = { items: photosRef.current.map(stepItem), picking: pickingRef.current, max: maxPostPhotos }
    const source: PostMediaSource & { set(next: Partial<PostMediaState>): void } = {
      get: () => state,
      subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
      remove: id => setPhotos(photosRef.current.filter(item => item.id !== id)),
      add: () => addRef.current(),
      move: (id, target) => movePhoto(id, target),
      windowStart: (id, start) => windowRef.current.move(id, start),
      useWindow: id => windowRef.current.use(id),
      set: next => { state = { ...state, ...next }; for (const listener of listeners) listener() },
    }
    return source
  }, [])
  function setPhotos(next: ComposeMedia[]): void {
    // A video taken out stops being made, and its picked file is let go.
    for (const item of photosRef.current) if (item.kind === 'video' && !next.some(each => each.id === item.id)) {
      item.stop.abort()
      if (item.source) void window.morse.releaseChannelPostVideo(accountUid, item.source).catch(() => {})
    }
    photosRef.current = next; setPhotoState(next)
    media.set({ items: next.map(stepItem) })
  }
  // #609: another order for them, and for nothing on its way or still being read.
  function movePhoto(id: string, target: string): void {
    const next = pickingRef.current || onItsWay.current ? null : pieceMoved(photosRef.current, id, target)
    if (next) setPhotos(next)
  }
  function updateVideo(id: string, change: (item: ComposeVideo) => ComposeVideo): void {
    setPhotos(photosRef.current.map(item => item.id === id && item.kind === 'video' ? change(item) : item))
  }
  // #545 S3: picked videos are readied one at a time, in the order picked: as picked (#612), or made into a 720p minute. S4: one
  // over a minute waits on its page for its owner to drag the minute it sends, and is made once that minute is chosen.
  const making = useRef<Promise<void>>(Promise.resolve())
  const videoOf = (id: string): ComposeVideo | undefined => photosRef.current.find((item): item is ComposeVideo => item.id === id && item.kind === 'video')
  function setPoster(id: string, url: string): void {
    const item = videoOf(id)
    if (!item || item.made) return
    updateVideo(id, each => ({ ...each, url }))
  }
  function makeVideo(id: string): void {
    making.current = making.current.then(async () => {
      const item = videoOf(id)
      if (!item || item.stop.signal.aborted || item.made || (item.window && !item.window.chosen)) return
      let made: MadePostVideo | null = null
      try {
        const url = await window.morse.previewChannelPostVideo(accountUid, item.source)
        if (!item.window) {
          const info = await probePostVideo(url, item.stop.signal)
          updateVideo(id, each => ({ ...each, width: info.width, height: info.height }))
          if (postVideoWindow(info.duration)) {
            updateVideo(id, each => ({ ...each, window: { duration: info.duration, start: 0, chosen: false } }))
            setPoster(id, await postVideoFrame(url, 0, item.stop.signal))
            return
          }
        }
        // #612: as it was picked when every phone plays it; made anew only when not (or when a minute was cut from it).
        const kept = item.window ? null : await window.morse.originalChannelPostVideo(accountUid, item.source)
        let shown = 0
        made = kept ? await originalPostVideo(url, kept.video, item.stop.signal) : await makePostVideo(url, part => { if (part - shown >= .01 || part === 1) { shown = part; updateVideo(id, each => ({ ...each, progress: part })) } }, item.stop.signal, item.window?.start ?? 0)
        if (item.stop.signal.aborted || !videoOf(id)) return
        const done = made
        updateVideo(id, each => ({ ...each, url: done.posterURL, progress: 1, made: done }))
        void window.morse.releaseChannelPostVideo(accountUid, item.source).catch(() => {})
      } catch (reason) {
        if (item.stop.signal.aborted) return
        setPhotos(photosRef.current.filter(each => each.id !== id))
        controller.toast(errorText(reason, tr('영상을 준비하지 못했습니다.')), 'error')
      }
    })
  }
  // The minute's window: moved by its owner (its first frame shown once the window rests), then used.
  const frameTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const windowRef = useRef({
    move: (id: string, start: number) => {
      const item = videoOf(id)
      if (!item?.window || item.window.chosen) return
      const at = postVideoStart(start, item.window.duration)
      updateVideo(id, each => ({ ...each, window: { ...each.window!, start: at } }))
      clearTimeout(frameTimer.current)
      frameTimer.current = setTimeout(() => {
        void (async () => {
          const current = videoOf(id)
          if (!current?.window || current.window.chosen || current.window.start !== at) return
          try { setPoster(id, await postVideoFrame(await window.morse.previewChannelPostVideo(accountUid, current.source), at, current.stop.signal)) } catch { /* the page keeps the frame it has */ }
        })()
      }, 250)
    },
    use: (id: string) => {
      const item = videoOf(id)
      if (!item?.window || item.window.chosen) return
      updateVideo(id, each => ({ ...each, progress: 0, window: { ...each.window!, chosen: true } }))
      makeVideo(id)
    },
  })
  const gone = useRef(false)
  useEffect(() => () => {
    gone.current = true
    clearTimeout(frameTimer.current)
    for (const item of photosRef.current) if (item.kind === 'video') {
      item.stop.abort()
      if (!item.made) void window.morse.releaseChannelPostVideo(accountUid, item.source).catch(() => {})
    }
  }, [])
  function setPickingNow(next: boolean): void { pickingRef.current = next; setPicking(next); media.set({ picking: next }) }
  function openMediaStep(start: number): void {
    if (!photosRef.current.length || mediaStep.current) return
    setEmojis(null)
    // The words come next: their field takes the focus once the layer has given back its own (LayerFrame's clean-up).
    mediaStep.current = showPostMediaStep(media, start, () => { mediaStep.current = null; requestAnimationFrame(() => field.current?.focus({ preventScroll: true })) })
  }
  useEffect(() => () => { if (mediaStep.current) controller.closeLayer(mediaStep.current) }, [])
  const latest = useRef<{ text: string; visibility: PostDraftVisibility }>({ text: '', visibility: postAudience('public', closed) })
  const dirty = useRef(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const writer = useMemo(() => new DraftWriter<PostDraftRecord>(() => window.morse.readPostDraft(accountUid, { channelId }),
    (expected, revision) => window.morse.savePostDraft(accountUid, { channelId, ...latest.current, expected, revision })), [accountUid, channelId])
  const flush = useCallback(async (): Promise<void> => {
    clearTimeout(timer.current)
    if (!dirty.current) return
    dirty.current = false
    try { await writer.save() } catch (error) { dirty.current = true; throw error }
  }, [writer])
  useEffect(() => {
    let alive = true
    void writer.load().then(record => {
      if (!alive || dirty.current) return
      latest.current = { text: record.text, visibility: postAudience(record.visibility, closed) }; setText(record.text); setVisibility(latest.current.visibility)
    }).catch(() => {}).finally(() => { if (alive) setLoaded(true) })
    void Promise.all(takeReturnedMedia(accountUid, channelId).map(returnedItem)).then(items => { if (alive && items.length) setPhotos([...items, ...photosRef.current].slice(0, maxPostPhotos)) })
      .catch(reason => { controller.toast(errorText(reason, tr('사진을 준비하지 못했습니다.')), 'error') })
    draftFlushers.add(flush)
    return () => { alive = false; draftFlushers.delete(flush); void flush().catch(() => {}) }
  }, [writer, flush])
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    // B286: measured on a copy, so the field never collapses to one line on the way (field-height.ts).
    // Beside pictures the words take less, so that both are seen; the rest is scrolled to.
    const height = `${fieldHeight(element, photos.length ? 140 : 320)}px`
    if (element.style.height !== height) element.style.height = height
  }, [text, photos.length > 0])
  // The field cannot be typed in until the draft is read, so the box opened with nothing to type into: it takes the focus then.
  useEffect(() => { if (loaded && !mediaStep.current) field.current?.focus({ preventScroll: true }) }, [loaded])
  function change(next: { text: string; visibility: PostDraftVisibility }): void {
    latest.current = next; dirty.current = true; setText(next.text); setVisibility(next.visibility)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => { void flush().catch(() => {}) }, 300)
  }
  // One post for one press: a second Enter or click before the box is drawn again finds it on its way. What is sent is read as it is now,
  // not as it was last drawn, and once it went nothing of this box can go again.
  const onItsWay = useRef(false)
  async function send(): Promise<void> {
    const content = latest.current, items = photosRef.current
    if (onItsWay.current || !loaded || pickingRef.current || items.some(item => item.kind === 'video' && !item.made) || (!content.text.trim() && !items.length)) return
    onItsWay.current = true
    setSending(true); setEmojis(null)
    clearTimeout(timer.current); dirty.current = false
    try {
      const saved = await writer.save()
      if (!saved.revision) throw new Error(tr('초안을 저장하지 못했습니다.'))
      latest.current = { text: '', visibility: saved.visibility }; setText('')
      const result = await publishPost(accountUid, { channelId, text: saved.text, visibility: saved.visibility, draftRevision: saved.revision, ...(closed ? { asked: true as const } : {}) },
        items.map(photo => photo.kind === 'image' ? photo.bytes : { video: photo.made!.video, poster: photo.made!.poster, duration: photo.made!.duration }))
      setPhotos([])
      if (result === 'queued') controller.toast(queuedPostText)
      await writer.load().catch(() => {})
      close()
    } catch (reason) {
      onItsWay.current = false
      if (!latest.current.text) { latest.current = content; setText(content.text) }
      controller.toast(errorText(reason, tr('글을 게시하지 못했습니다.')), 'error')
      await writer.load().catch(() => {})
    } finally { setSending(false); field.current?.focus({ preventScroll: true }) }
  }
  // ChannelService.createPost: up to 10 photos per post. large: what was picked opens in the «새 게시물» step; what was dropped or pasted
  // onto this box is seen here at once.
  async function take(read: (room: number) => Promise<PickedPostMedia[]>, large: boolean): Promise<void> {
    if (!loaded || pickingRef.current || onItsWay.current || photosRef.current.length >= maxPostPhotos) return
    setPickingNow(true)
    try {
      const before = photosRef.current.length
      // #545: photos and videos from one pick, in the order picked.
      const files = await read(maxPostPhotos - before), prepared: ComposeMedia[] = []
      if (gone.current) { for (const file of files) if (file.kind === 'video') void window.morse.releaseChannelPostVideo(accountUid, file.id).catch(() => {}); return }
      for (const file of files) {
        if (file.kind === 'video') { prepared.push({ id: crypto.randomUUID(), kind: 'video', source: file.id, url: '', progress: 0, stop: new AbortController() }); continue }
        const picked = new Blob([new Uint8Array(file.bytes)])
        prepared.push({ id: crypto.randomUUID(), kind: 'image', ...await readyPhoto(file.bytes), picked, edit: null })
      }
      setPhotos([...photosRef.current, ...prepared].slice(0, maxPostPhotos))
      for (const item of prepared) if (item.kind === 'video') makeVideo(item.id)
      // #544: what was just picked opens large in its own step, from the first new one (from «+» there, the step shows it).
      if (large && prepared.length && !mediaStep.current) openMediaStep(before)
    } catch (reason) { controller.toast(errorText(reason, tr('사진을 준비하지 못했습니다.')), 'error') }
    finally { setPickingNow(false) }
  }
  const addPhotos = (): Promise<void> => take(room => window.morse.pickChannelPostMedia(accountUid, room), true)
  addRef.current = () => { void addPhotos() }
  function addFiles(files: File[]): void {
    if (!files.length) return
    if (photosRef.current.length + files.length > maxPostPhotos) controller.toast(tr('사진은 최대 10장까지 고를 수 있습니다.'))
    void take(room => window.morse.addChannelPostMedia(accountUid, room, files.slice(0, room)), false)
  }
  // The pencil: the chat's own photo editor, over the photo as it was picked.
  function editPhoto(photo: ComposePhoto): void {
    setEmojis(null)
    showPhotoEditor(photo.picked, photo.edit, async result => {
      const ready = await readyPhoto(result ? result.bytes : new Uint8Array(await photo.picked.arrayBuffer()))
      setPhotos(photosRef.current.map(item => item.id === photo.id && item.kind === 'image' ? { ...item, ...ready, edit: result?.edit ?? null } : item))
    })
  }
  // iOS MorseEntityKeyboard insertEmoji: at the caret, replacing a selection.
  function insertText(added: string): void {
    const element = field.current, words = latest.current.text, start = element?.selectionStart ?? words.length, end = element?.selectionEnd ?? words.length
    const next = words.slice(0, start) + added + words.slice(end)
    if (next.length > 5000) return
    change({ ...latest.current, text: next })
    requestAnimationFrame(() => { const target = field.current; if (target) { target.focus({ preventScroll: true }); target.setSelectionRange(start + added.length, start + added.length) } })
  }
  const subscribers = visibility === 'subscribers', stillMaking = photos.some(item => item.kind === 'video' && !item.made), full = photos.length >= maxPostPhotos
  const layout = postMediaLayout(photos), uncut = photos.findIndex(item => item.kind === 'video' && !!item.window && !item.window.chosen)
  const mosaic = useRef<HTMLDivElement>(null), mosaicScroll = useRef<HTMLDivElement>(null), order = usePieceOrder(mosaic, mosaicScroll, loaded && !sending && !picking && photos.length > 1, movePhoto)
  const setAudience = (next: PostDraftVisibility): void => { if (next !== latest.current.visibility) change({ ...latest.current, visibility: next }) }
  return <div className="post-box-area" onDragOver={event => { if (!hasFiles(event.dataTransfer)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setDropping(true) }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropping(false) }}
    onDrop={event => { if (!hasFiles(event.dataTransfer)) return; event.preventDefault(); setDropping(false); addFiles(Array.from(event.dataTransfer.files)) }}
    onPaste={event => {
      const files = Array.from(event.clipboardData.files).filter(file => file.type.startsWith('image/') || file.type.startsWith('video/'))
      if (!files.length) return
      event.preventDefault()
      const beside = textBesideFiles(event.clipboardData.getData('text/plain'), Array.from(event.clipboardData.files).map(file => file.name))
      if (beside && event.target === field.current) insertText(beside)
      addFiles(files)
    }}>
    <Box title={<><span className="ellipsis">{tr('{0}에 게시', [name])}</span>{photos.length > 0 && <span className="box-title-count">{overviewTitle(photos)}</span>}</>} width={460} onClose={close}
      className={`post-box${dropping ? ' dropping' : ''}`} buttons={<>
        <button type="button" className="button flat" title={tr('사진 추가 (최대 10장)')} disabled={!loaded || sending || picking || full} onClick={() => { void addPhotos() }}>{picking ? <Spinner size={14} /> : null}{tr('추가')}</button>
        <span className="box-buttons-gap" />
        {going === null ? <button type="button" className="button flat" disabled={sending} onClick={close}>{tr('취소')}</button>
          : <button type="button" className="button flat" onClick={() => { void cancelPost(accountUid, false) }}>{tr('전송 취소')}</button>}
        <button type="button" className="button flat" title={stillMaking ? tr('영상을 준비하는 중입니다') : undefined} disabled={!loaded || sending || picking || stillMaking || (!text.trim() && !photos.length)}
          onClick={() => { void send() }}>{sending ? <Spinner size={14} /> : null}{going === null ? tr('게시') : `${going}%`}</button>
      </>}>
      {photos.length > 0 && <div ref={mosaicScroll} className={`post-box-media${photos.length === 1 ? ' one' : ''}`} style={{ '--ratio': layout.ratio } as CSSProperties}><div ref={mosaic} className={`post-box-mosaic${order.className}`} {...order.list}>
        {photos.map((photo, index) => { const tile = layout.tiles[index]!, piece = order.piece(photo.id)
          return <div key={photo.id} {...piece} className={`post-box-tile${piece.className}`} style={{ left: `${tile.left}%`, top: `${tile.top}%`, width: `${tile.width}%`, height: `${tile.height}%`, ...piece.style }}>
            <button type="button" className="channel-compose-photo-open" aria-label={tr('게시물 사진 {0}', [index + 1])} disabled={sending} onClick={() => openMediaStep(index)} aria-keyshortcuts={photos.length > 1 ? 'Alt+ArrowLeft Alt+ArrowRight' : undefined}>
              {photo.url ? <img src={photo.url} alt="" /> : <span className="channel-compose-making" />}
              {photo.kind === 'video' && <PostVideoMark progress={photo.made ? null : photo.progress} cut={!!photo.window && !photo.window.chosen} />}</button>
            <span className="post-box-tools" data-piece-tools>
              {photo.kind === 'image' && <button type="button" aria-label={tr('사진 편집')} title={tr('사진 편집')} disabled={sending || picking} onClick={() => editPhoto(photo)}><Pencil size={15} /></button>}
              <button type="button" aria-label={photo.kind === 'video' ? tr('영상 빼기') : tr('사진 빼기')} disabled={sending} onClick={() => setPhotos(photosRef.current.filter(item => item.id !== photo.id))}><X size={16} /></button>
            </span>
          </div> })}
      </div></div>}
      {uncut >= 0 && <button type="button" className="post-box-uncut" onClick={() => openMediaStep(uncut)}><Scissors size={14} />{tr('1분이 넘는 영상입니다. 보낼 1분을 고르세요.')}</button>}
      <div className="post-box-words">
        <textarea ref={field} className="post-box-field" rows={2} value={text} maxLength={5000} disabled={!loaded || sending} placeholder={tr('글 쓰기')} aria-label={tr('채널 글 작성')}
          onChange={event => change({ ...latest.current, text: event.target.value })} onBlur={() => { void flush().catch(() => {}) }}
          onKeyDown={event => { if (sendsOnEnter(event.nativeEvent, platform, enterToSend)) { event.preventDefault(); if (!event.repeat) void send() } }} />
        <button type="button" className="icon-button small" data-entity-toggle aria-label={tr('이모지')} aria-expanded={emojis !== null} disabled={!loaded || sending}
          onClick={event => { const at = event.currentTarget.getBoundingClientRect(); setEmojis(open => open ? null : emojiPlace(at, { width: window.innerWidth, height: window.innerHeight })) }}><Smile size={22} /></button>
      </div>
      <div className="post-box-audience">
        <button type="button" className="post-box-who" aria-haspopup="menu" aria-label={`${tr('공개 범위')}: ${subscribers ? tr('구독자만') : tr('전체 공개')}`} disabled={!loaded || sending}
          onClick={event => popupMenu.open(pointFor(event, event.currentTarget), [
            { label: tr('전체 공개'), icon: <Globe size={18} />, onSelect: () => setAudience(closed ? 'open' : 'public') },
            { label: tr('구독자만'), icon: <Lock size={18} />, onSelect: () => setAudience('subscribers') }])}>
          {subscribers ? <Lock size={15} /> : <Globe size={15} />}{subscribers ? tr('구독자만') : tr('전체 공개')}<ChevronDown size={14} /></button>
        <span>{closed ? tr('«전체 공개»로 올리면 구독하지 않은 사람도 볼 수 있어요.') : subscribers ? tr('구독자만 볼 수 있어요') : type === undefined || type === 'public' ? tr('누구나 볼 수 있어요') : tr('이 채널을 볼 수 있는 사람은 모두 볼 수 있어요')}</span>
      </div>
    </Box>
    {emojis && <div className="post-box-emoji" style={emojis}><EmojiPanel inBox onEmoji={insertText} onClose={() => setEmojis(null)} focusField={() => field.current?.focus({ preventScroll: true })} /></div>}
  </div>
}

// ChannelDetailView.floatingComposeButton opens the composer as its own sheet, instead of keeping a
// message field under the channel: a channel is read, not talked in.
// #609: a click beside it does not throw away what was picked (the words are kept, pictures and videos are not): tdesktop's send box, too, stays
// (send_files_box.cpp:890 setCloseByOutsideClick(false)).
export function showComposeBox(accountUid: string, channelId: string, name: string, type?: ChannelSummary['type'], closed = false): void {
  controller.showLayer(close => <ChannelPostBox accountUid={accountUid} channelId={channelId} name={name} type={type} closed={closed} close={close} />, { keepOnOutsideClick: true })
}
