import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { InViewerWindow, useViewerWindow } from './viewer-surface'
import { ViewerFullScreenButton } from './viewer-full-screen-button'
import { ChevronLeft, ChevronRight, Copy, Download, EllipsisVertical, File as FileIcon, FolderOpen, Forward, Images, MessageSquare, Trash2, X } from 'lucide-react'
import type { ChatMessage } from '../../../shared/model'
import { localMediaVersion, type MediaReady } from '../../../shared/media'
import { positionMilliseconds } from '../../../shared/model'
import { controller } from '../app/ui'
import { dialogById, useDesktop, useDesktopEvent } from '../app/store'
import { useTranslation } from '../app/translations'
import { translationAvailable, translationText } from '../../../shared/translation'
import { inquiryQueueChatId } from '../../../shared/channel-inquiries'
import { useShortcut } from '../app/shortcuts'
import { useLineBack } from '../app/line-back'
import { videoLineLost } from './video-error'
import { earlyPicture, pictureGone, pictureKey } from './drawn-pictures'
import { usePowerSaving } from '../app/power-saving'
import { letterKey } from '../../../shared/shortcuts'
import { bytes, errorText, fullTime } from '../app/format'
import { Spinner } from '../ui/controls'
import { copyImage } from '../app/copy-image'
import { leaveFullScreenOnEscape, useFocusAfterFullScreen, toggleVideoFullScreen, setVideoFilled, useVideoFilled, toggleViewerPlayback, videoFullScreenKey, viewerPlayKey, useViewerKeyboard, viewerCopyKey, HeldCopy, useSpaceHold, useVideoKeys } from './viewer-keys'
import { chatVideoPlace, restoreVideoPosition, saveVideoPosition } from './viewer-position'
import { applyStoredVolume, keepVideoVolume } from './viewer-volume'
import { ZoomImage, type ZoomImageHandle } from './zoom-image'
import { ViewerVideo, sentVideoSize } from './viewer-video'
import { useVideoFrame } from '../history/video-frame'
import { albumPlaceholder, inlineJpegSrc } from '../../../shared/media-metadata'
import { rotatedLeft } from './viewer-zoom'
import { RotateCcw } from 'lucide-react'
import { tr } from '../../../shared/i18n'
import { canForwardMessage } from '../../../shared/forward'
import { showShareBox, type ShareOrigin } from '../boxes/share-box'
import { LinkedText } from '../history/linked-text'
// 1-21 review ④: a video with sound pauses the voice player, as tdesktop's viewer does.
import { pausePlayback } from '../history/playback-bar'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { fileReady } from '../history/file-states'
import { viewerMenuItems, viewerMenuLabel, type ViewerMenuItem } from './viewer-menu'
import { MediaStripFeed, stripAfterDelete, type StripEntry } from '../../../shared/media-strip'
import { useRoomStrip } from './room-strip'
import { useControlsRest } from './viewer-idle'
import { savedToast, showSavedFile } from '../app/saved-toast'

// A viewer opened with no list (a secret chat) pages only through its own message.
const noStrip = new MediaStripFeed()
// #481: the room's «삭제» in the viewer menu, for whichever message is on screen as the viewer pages.
export interface ViewerRemoval { removable(message: ChatMessage): boolean; remove(message: ChatMessage): void }
// A room that is not a chat of the list (a channel's 1:1 inquiry): where «대화에서 보기» goes, and what a forward says it comes from.
export interface ViewerRoom { show(message: ChatMessage): void; origin: ShareOrigin }

// Media::View::OverlayWidget: full-window viewer with save, paging through the chat's photos and videos the window holds
// (#59 (가), shared/media-strip.ts — tdesktop's PhotoVideo shared media, media_view_overlay_widget.cpp:1638-1648).
// #636: the pictures there are of the video already — the first frame its bubble keeps (#613, nothing is read for it here), else the small one it was sent with.
function ChatVideo({ accountUid, chatId, message, index, ...rest }: { accountUid: string; chatId: string; message: ChatMessage; index: number } & Omit<ComponentProps<typeof ViewerVideo>, 'size' | 'pictures'>) {
  const place = useRef(null), frame = useVideoFrame(place, accountUid, chatId, message, index, true, false)
  return <ViewerVideo {...rest} size={index === 0 ? sentVideoSize(message.mediaMetadata) : null} pictures={[frame, inlineJpegSrc(albumPlaceholder(message.mediaMetadata, index))]} />
}

function MediaViewer({ accountUid, chatId, opened, initialIndex, senderName, strip, removal, room, close }: { accountUid: string; chatId: string; opened: ChatMessage; initialIndex: number; senderName: string; strip?: MediaStripFeed; removal?: ViewerRemoval; room?: ViewerRoom; close(): void }) {
  const feed = strip ?? noStrip
  const [place, setPlace] = useState<{ entry: StripEntry; index: number }>(() => ({ entry: { message: opened, sender: senderName }, index: initialIndex }))
  const shown = place.entry, index = place.index
  // Backlog #80: a protected room's caption is not copied here either (shared/copy-protection.ts).
  const copyProtected = useDesktop(snapshot => dialogById(snapshot, chatId)?.contentProtected === true)
  // #481: a chat of the list has an info panel with its shared media («모든 사진 보기»).
  const overview = useDesktop(snapshot => Boolean(dialogById(snapshot, chatId)))
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const { entries, slots, position, inWindow, whole, more, waiting, go } = useRoomStrip(accountUid, chatId, feed, place, slot => { setPlace({ entry: slot.entry, index: slot.index }); setRequestId(crypto.randomUUID()) })
  const [ready, setReady] = useState<MediaReady | null>(null)
  const [progress, setProgress] = useState<{ loaded: number; total: number | null }>({ loaded: 0, total: null })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  // P2 gaps-4 #8: the photo turned and flipped as tdesktop's viewer does it; another item starts as it is — another message too, as the viewer pages (rejoin F3).
  const [turn, setTurn] = useState({ rotation: 0, flipX: false, flipY: false })
  useEffect(() => { setTurn({ rotation: 0, flipX: false, flipY: false }) }, [shown.message.id, index])
  // #509: which attachments were saved from this viewer, and by which opening — by message and index, as the viewer pages
  // through the room (rejoin self-review 12-23).
  const [saved, setSaved] = useState<Record<string, string>>({})
  const player = useRef<HTMLMediaElement | null>(null)
  // #619 S10: where a video stood when its line dropped, for the next opening of it; `unplayable`: the file itself cannot be played.
  const stood = useRef<{ key: string; at: number } | null>(null), [unplayable, setUnplayable] = useState(false)
  const zoom = useRef<ZoomImageHandle>(null)
  const viewerWindow = useViewerWindow()
  // #516: the video filling the viewer (Ctrl/⌘+F, a double-click) lets go when the viewer closes.
  const filled = useVideoFilled()
  useEffect(() => () => setVideoFilled(false), [])
  useEffect(() => setVideoFilled(false), [shown.message.id, index])
  const root = useRef<HTMLDivElement>(null)
  useFocusAfterFullScreen(root)
  useViewerKeyboard(root)
  // P2 gaps-6 #8: tdesktop's video keys (K · J/L; in full screen 0–9 · ←/→).
  const videoKeys = useVideoKeys(player, filled || (!viewerWindow.toggleFullScreen && viewerWindow.fullScreen))
  // Review 12-05 13:28 ①: Space held plays 2× (viewer-keys.ts SpaceHold); a video a minute or longer opens where it was
  // left (viewer-position.ts) — the video this item showed is kept as it is left, closed or another item shown.
  const spaceHold = useSpaceHold(player)
  const played = useRef<HTMLMediaElement | null>(null)
  // The newest copy of the message on screen (an edited caption); its attachment is read as it was when it was chosen.
  const message = slots[position]?.entry.message ?? shown.message
  // P2 gaps-74 T6 (media_view_overlay_widget.cpp:4240): the caption as the chat shows it — translated by hand, or by «전체번역»
  // where the chat takes it (history-widget.tsx autoTranslateOn) — by the bubble's rule (message.tsx `translated`). An inquiry
  // room keeps its translations under its own name and takes no «전체번역» (channel-inquiry-panel.tsx).
  const translation = useTranslation(accountUid, room ? inquiryQueueChatId(chatId) : chatId, message.id)
  const autoTranslating = useDesktop(snapshot => (snapshot?.preferences.autoTranslateChats ?? false) && translationAvailable(snapshot?.translationRoute)) && !room && !chatId.startsWith('memo_')
  const caption = !message.encrypted && translation?.status === 'shown' && translation.source === translationText(message) && (translation.manual || autoTranslating) ? translation.text : message.caption
  const album = slots.filter(slot => slot.entry.message.id === shown.message.id), inAlbum = album.findIndex(slot => slot.index === index)
  // «n / all» of the room once all of it is known; until then only a message's own album is counted.
  const count = whole ? { at: position, of: slots.length } : { at: inAlbum, of: album.length }
  const attachment = message.attachments?.find(item => item.index === index)
  const savedKey = `${message.id}:${index}`
  // One's own picture opened while it goes up: main has it under its id once the server does — the room's list then holds it —, and it is asked
  // for then. Until that the picture the chat drew stands, as tdesktop's viewer shows a photo being sent from what this device has.
  const came = useRef('')
  if (entries.some(item => item.message.id === shown.message.id)) came.current = shown.message.id
  const sending = shown.message.version === localMediaVersion && came.current !== shown.message.id
  const lineReady = useLineBack(Boolean(error) && !unplayable, () => setRequestId(crypto.randomUUID()))
  useDesktopEvent(event => { if (event.type === 'media-progress' && event.accountUid === accountUid && event.requestId === requestId) setProgress({ loaded: event.loaded, total: event.total }) })
  useEffect(() => {
    let current = true
    setReady(null); setError(''); setUnplayable(false); setProgress({ loaded: 0, total: null })
    if (sending) return
    const version = shown.message.version === localMediaVersion ? entries.find(item => item.message.id === shown.message.id)?.message.version ?? shown.message.version : shown.message.version
    void window.morse.openMedia(accountUid, chatId, { requestId, messageId: shown.message.id, version, index }).then(value => { if (current) setReady(value) })
      .catch(reason => { if (current) setError(errorText(reason, tr('첨부를 불러오지 못했습니다.'))) })
    return () => {
      current = false; saveVideoPosition(played.current, accountUid, chatVideoPlace(chatId, shown.message.id, shown.message.version, index)); played.current = null
      player.current?.pause(); void window.morse.closeMedia(accountUid, requestId).catch(() => {})
    }
  }, [accountUid, chatId, shown.message.id, shown.message.version, index, requestId, sending])
  // P2 gaps-34 ★1: a video goes on when another app or window is clicked — tdesktop pauses only for a call
  // (media_view_overlay_widget.cpp:960-972); closing the viewer still stops it.
  // backlog #59 (review 11-30 07:1x 3): the message on screen deleted, the viewer shows what is now at its place, or closes
  // when no photo or video is left (Telegram Android PhotoViewer messagesDeleted, shared/media-strip.ts stripAfterDelete).
  useEffect(() => {
    const next = stripAfterDelete(entries, shown, feed.reaches, came.current === shown.message.id)
    if (next.kind === 'close') close()
    else if (next.kind === 'show') { setPlace({ entry: next.slot.entry, index: next.slot.index }); setRequestId(crypto.randomUUID()) }
  }, [entries]) // eslint-disable-line react-hooks/exhaustive-deps
  useShortcut(120, command => {
    // Esc reaches the window's shortcuts, not the viewer's own keys, once Chromium has ended a video's full screen with
    // it: above the layers (100), the viewer takes it then rather than close.
    if (command === 'back' && leaveFullScreenOnEscape('Escape')) return true
    if (command === 'previous-dialog') { go(-1); return true }
    if (command === 'next-dialog') { go(1); return true }
    return false
  })
  // Review 12-19 08:2x ②: main forwards what the open chat holds; one read past it (room-strip.ts) is read again there first, and
  // refused when it is gone or changed since.
  const forwarding = useRef(false)
  const showInChat = (): void => { close(); if (room) room.show(message); else controller.openChatAt(accountUid, chatId, message.id) }
  const forward = async (): Promise<void> => {
    if (forwarding.current) return
    forwarding.current = true
    try { if (!inWindow) await window.morse.holdRoomMedia(accountUid, chatId, message.id, message.version) }
    catch (reason) { controller.toast(errorText(reason, tr('전달할 최신 메시지를 다시 선택해 주세요.')), 'error'); return }
    finally { forwarding.current = false }
    close(); showShareBox(accountUid, [message], room?.origin)
  }
  async function save(): Promise<void> {
    if (!ready || saving || copyProtected) return
    setSaving(true)
    try { const token = await window.morse.saveMedia(accountUid, requestId); if (token) { setSaved(value => ({ ...value, [savedKey]: token })); savedToast(token) } }
    catch (reason) { controller.toast(errorText(reason, tr('파일을 저장하지 못했습니다.')), 'error') }
    finally { setSaving(false) }
  }
  // OverlayWidget::copyMedia: the photo, or the frame the video is on («Copy frame»); ⌘/Ctrl+C does the same. Not in a protected
  // room (1-07 release review ①: copyMedia refuses under hasCopyMediaRestriction, media_view_overlay_widget.cpp:3735-3738).
  const copyable = !copyProtected && Boolean(ready?.url) && (ready?.presentation === 'image' || ready?.presentation === 'video')
  const held = useRef(new HeldCopy())
  const photo = ready?.requestId === requestId && ready.presentation === 'image' ? ready.url : undefined
  useEffect(() => {
    held.current.shown(requestId)
    const mark = photo ? held.current.taken(requestId) : null
    if (photo && mark && !copyProtected) void copyImage(photo, mark)
  }, [photo, requestId])
  function copy(): void {
    if (!held.current.press(requestId, Boolean(ready))) return
    if (!ready?.url || !copyable) return
    if (ready.presentation === 'video') { if (player.current?.tagName === 'VIDEO') void copyImage(player.current as HTMLVideoElement) }
    else void copyImage(ready.url)
  }
  const percent = progress.total ? Math.round(100 * progress.loaded / Math.max(1, progress.total)) : null
  // #619 S18: the picture the chat had already, at its place, until the whole one is here; the stage was black meanwhile.
  const [noEarly, setNoEarly] = useState(''), shownKey = pictureKey(accountUid, chatId, message.id, index)
  const still = ready?.requestId === requestId && ready.presentation === 'image' ? ready.url : null
  const found = earlyPicture(shownKey, message, index), early = found && found.src !== noEarly ? found : null
  const coming = <div className="media-viewer-loading" role="status"><Spinner size={34} /><span>{percent !== null ? `${percent}%` : progress.loaded ? bytes(progress.loaded) : tr('불러오는 중')}</span></div>
  // #636: a video stands at its size from the first moment (viewer-video.tsx); what main says it is, once it does (a file it cannot play).
  const arrived = ready?.requestId === requestId ? ready : null, film = !error && (arrived ? arrived.presentation : attachment?.kind) === 'video'
  // P2 gaps-11 #10 · #956: the bar, the arrows and a video's own controls rest as one (viewer-idle.ts).
  const resting = useControlsRest(root, film ? 'film' : error || (arrived && arrived.presentation !== 'image') ? 'other' : 'picture', player)
  // The photos beside the one shown are read ahead, one after the other, once it is here (preloadData, :7950-7978) — within the automatic
  // download's limit, and none while power is saved.
  const saver = usePowerSaving().active, photoHere = Boolean(still)
  useEffect(() => {
    if (!photoHere || saver) return
    let current = true
    void (async () => {
      for (const beside of [slots[position + 1], slots[position - 1], slots[position + 2]]) {
        const part = beside?.entry.message.attachments?.find(item => item.index === beside.index)
        if (!beside || part?.kind !== 'image' || part.blind || !part.available) continue
        if (!current) return
        await window.morse.photoPreview(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: beside.entry.message.id, version: beside.entry.message.version, index: beside.index }, false).catch(() => {})
      }
    })()
    return () => { current = false }
  }, [photoHere, requestId, saver])
  // #481: tdesktop's viewer menu (OverlayWidget::fillContextMenuActions, media_view_overlay_widget.cpp:2249), on a right-click, or under
  // its «…» (#511, _moreNav :1821-1823).
  function showMenu(point: { x: number; y: number }): void {
    const loaded = ready?.requestId === requestId ? ready : null
    const presentation = loaded?.presentation ?? null
    // Review 12-22 23:5x ⑧: until the viewer knows what it shows, the message's kind says whether it is a file.
    const shownAs = presentation ?? (message.kind === 'file' ? 'file' : null)
    const items = viewerMenuItems({ confirmed: message.serverConfirmed === true, presentation, ready: Boolean(loaded), copyProtected,
      forwardable: canForwardMessage(message, copyProtected), removable: !sending && removal?.removable(message) === true, fileHere: message.kind === 'file' && fileReady(chatId, message.id, index), savedHere: Boolean(saved[savedKey]), overview })
    const act: Record<ViewerMenuItem, () => void> = {
      chat: () => showInChat(),
      folder: () => { if (saved[savedKey]) { showSavedFile(saved[savedKey]); return }
        void window.morse.showFileInFolder(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index })
        .catch(reason => controller.toast(errorText(reason, tr('파일을 열지 못했습니다.')), 'error')) },
      copy: () => copy(),
      forward: () => { void forward() },
      delete: () => { close(); removal?.remove(message) },
      save: () => { void save() },
      all: () => { close(); controller.openSharedMedia(chatId, shownAs === 'file' ? 'files' : 'media') },
    }
    const icons: Record<ViewerMenuItem, ReactNode> = { chat: <MessageSquare size={18} />, folder: <FolderOpen size={18} />, copy: <Copy size={18} />, forward: <Forward size={18} />, delete: <Trash2 size={18} />, save: <Download size={18} />, all: <Images size={18} /> }
    const entries: MenuEntry[] = items.map(item => ({ label: viewerMenuLabel(item, shownAs), icon: icons[item], danger: item === 'delete', onSelect: act[item] }))
    popupMenu.open(point, entries)
  }
  return <div ref={root} className={`media-viewer${viewerWindow.fullScreen ? ' full' : ''}${filled ? ' video-fill' : ''}${resting ? ' resting' : ''}`} data-own-window={viewerWindow.toggleFullScreen ? '' : undefined} data-copy-protected={copyProtected || undefined} role="dialog" aria-modal="true" aria-label={tr('첨부 보기')} tabIndex={-1} data-autofocus
    onContextMenu={event => { event.preventDefault(); showMenu(pointFor(event)) }}
    onKeyUp={event => { if (spaceHold.release(event)) { event.preventDefault(); event.stopPropagation() } }}
    onKeyDown={event => {
      if (leaveFullScreenOnEscape(event.key)) { event.preventDefault(); event.stopPropagation(); return }
      if (zoom.current?.key(event)) return
      if (ready?.presentation === 'video' && videoFullScreenKey(event)) { event.preventDefault(); event.stopPropagation(); toggleVideoFullScreen(player.current, undefined, viewerWindow); return }
      if (viewerPlayKey(event)) { event.preventDefault(); event.stopPropagation(); if (!spaceHold.press(event)) toggleViewerPlayback(player.current); return }
      if (ready?.presentation === 'video' && videoKeys(event)) return
      // P2 gaps-4 #8: tdesktop's H and V flip the photo (media_view_overlay_widget.cpp:7432-7452).
      const plain = ready?.presentation === 'image' && !event.metaKey && !event.ctrlKey && !event.altKey
      if (plain && (event.key === 'h' || event.key === 'H')) { setTurn(value => ({ ...value, flipX: !value.flipX })); return }
      if (plain && (event.key === 'v' || event.key === 'V')) { setTurn(value => ({ ...value, flipY: !value.flipY })); return }
      if (viewerCopyKey(event, root.current)) { event.preventDefault(); event.stopPropagation(); copy(); return }
      if (event.key === 'ArrowLeft') go(-1); else if (event.key === 'ArrowRight') go(1)
      // P2 gaps-4 #2: tdesktop's viewer saves on ⌘/Ctrl+S (media_view_overlay_widget.cpp:7411-7412) — the «저장» button's own.
      else if ((event.metaKey || event.ctrlKey) && !event.altKey && letterKey(event, 's')) { event.preventDefault(); void save() }
    }}
    onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <header className="media-viewer-top">
      {/* P2 gaps-4 #5: tdesktop's «Show in chat» (media_view_overlay_widget.cpp:2255-2259) — the sender and time open the chat at the message. */}
      <button type="button" className="media-viewer-meta" disabled={!message.serverConfirmed} title={tr('대화에서 보기')} aria-label={tr('대화에서 보기')}
        onClick={() => showInChat()}><strong className="ellipsis">{shown.sender}</strong><span>{fullTime(positionMilliseconds(message.position))}{count.of > 1 && count.at >= 0 ? ` · ${count.at + 1} / ${count.of}` : ''}</span></button>
      {copyable && <button className="media-viewer-button" aria-label={ready?.presentation === 'video' ? tr('프레임 복사') : tr('복사')} title={ready?.presentation === 'video' ? tr('프레임 복사') : tr('복사')} onClick={copy}><Copy size={20} /></button>}
      {/* P2 gaps-4 #9: tdesktop's viewer «Forward» (media_view_overlay_widget.cpp:2326-2330) — the chat's share box, the chat's rule
          (a copy-protected chat's message is not forwarded, as its menu: history-widget canForwardMessage(message, copyProtected)). */}
      {canForwardMessage(message, copyProtected) && <button className="media-viewer-button" aria-label={tr('전달')} title={tr('전달')}
        onClick={() => { void forward() }}><Forward size={20} /></button>}
      {!copyProtected && <button className="media-viewer-button" aria-label={tr('저장')} disabled={!ready || saving} onClick={() => { void save() }}>{saving ? <Spinner size={18} /> : <Download size={20} />}</button>}
      <button className="media-viewer-button" aria-label={tr('더 보기', [], 'menu')} title={tr('더 보기', [], 'menu')} aria-haspopup="menu"
        onClick={event => showMenu(pointFor(null, event.currentTarget))}><EllipsisVertical size={20} /></button>
      {viewerWindow.toggleFullScreen && <ViewerFullScreenButton fullScreen={viewerWindow.fullScreen} onToggle={viewerWindow.toggleFullScreen} />}
      <button className="media-viewer-button" aria-label={tr('닫기')} onClick={close}><X size={22} /></button>
    </header>
    <div className="media-viewer-stage" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
      {!ready && !error && !early && !film && coming}
      {error && <div className="media-viewer-loading" role="alert"><p>{error}</p><button className="button secondary" onClick={() => setRequestId(crypto.randomUUID())}>{tr('다시 시도')}</button></div>}
      {(still || (early && !ready && !error)) && <ZoomImage ref={zoom} key={requestId} src={still} early={early} onEarlyError={() => { if (early) { pictureGone(shownKey, early.src); setNoEarly(early.src) } }} alt={message.caption || attachment?.name || tr('사진')} onBackground={close}
        rotation={turn.rotation} flipX={turn.flipX} flipY={turn.flipY}>{!still && !sending && coming}</ZoomImage>}
      {/* P2 gaps-4 #8: tdesktop's rotate button among its lower controls, a quarter to the left a press (playbackControlsRotate :5493-5500). */}
      {still && <button className="media-viewer-button media-viewer-rotate" aria-label={tr('왼쪽으로 돌리기')} title={tr('왼쪽으로 돌리기')}
        onClick={() => setTurn(value => ({ ...value, rotation: rotatedLeft(value.rotation) }))}><RotateCcw size={20} /></button>}
      {film && <ChatVideo key={requestId} accountUid={accountUid} chatId={chatId} message={message} index={index} player={player} mounted={element => { played.current = element; applyStoredVolume(element) }} onVolumeChange={event => keepVideoVolume(event.currentTarget)} src={arrived?.url ?? null} coming={coming} controlsList={viewerWindow.toggleFullScreen ? 'nodownload noremoteplayback nofullscreen' : 'nodownload noremoteplayback'} disablePictureInPicture
        onDoubleClick={event => { event.preventDefault(); toggleVideoFullScreen(player.current, undefined, viewerWindow) }} onPlay={event => { if (!event.currentTarget.muted) pausePlayback() }} 
        onLoadedMetadata={event => { const kept = stood.current; stood.current = null; if (kept?.key === savedKey && kept.at < event.currentTarget.duration) event.currentTarget.currentTime = kept.at
          else restoreVideoPosition(event.currentTarget, accountUid, chatVideoPlace(chatId, shown.message.id, shown.message.version, index)) }}
        onError={event => {
          const element = event.currentTarget
          if (videoLineLost(element.error?.code, lineReady)) { stood.current = { key: savedKey, at: element.currentTime }; setError(tr('연결이 끊겨 동영상을 이어 받지 못했습니다. 다시 시도하면 멈춘 곳부터 이어집니다.')) }
          else { setUnplayable(true); setError(tr('이 동영상 형식은 재생할 수 없습니다. 저장해서 확인해 주세요.')) }
        }} />}
      {spaceHold.boosted && <div className="media-viewer-boost" aria-hidden="true">2×</div>}
      {ready?.url && ready.presentation === 'audio' && <audio ref={element => { player.current = element }} src={ready.url} controls autoPlay controlsList="nodownload noremoteplayback" />}
      {ready?.presentation === 'file' && <div className="media-viewer-file"><FileIcon size={48} /><strong>{ready.name}</strong><span>{bytes(ready.size)}</span>{!copyProtected && <button className="button primary" disabled={saving} onClick={() => { void save() }}>{tr('저장')}</button>}</div>}
    </div>
    {(position > 0 || more.older) && <button className="media-viewer-nav previous" aria-label={tr('이전')} aria-busy={waiting === 'older' || undefined} onClick={() => go(-1)}>{waiting === 'older' ? <Spinner size={28} /> : <ChevronLeft size={32} />}</button>}
    {((position >= 0 && position < slots.length - 1) || more.newer) && <button className="media-viewer-nav next" aria-label={tr('다음')} aria-busy={waiting === 'newer' || undefined} onClick={() => go(1)}>{waiting === 'newer' ? <Spinner size={28} /> : <ChevronRight size={32} />}</button>}
    {/* P2 gaps-6 #11 (tdesktop refreshCaption, media_view_overlay_widget.cpp:4252-4275): the caption's links as the chat's. */}
    {caption && <p className="media-viewer-caption selectable"><LinkedText accountUid={accountUid} text={caption} /></p>}
  </div>
}

// strip: the list the viewer pages through while it is open (the history's or the shared media panel's); none, the message's own.
// remove: the room's own «삭제» for the message on screen (#481), when that message may be removed there (removable).
export function showMediaViewer(accountUid: string, chatId: string, message: ChatMessage, index: number, senderName: string, strip?: MediaStripFeed, removal?: ViewerRemoval, room?: ViewerRoom): void {
  controller.showLayer(close => <InViewerWindow close={close}><MediaViewer accountUid={accountUid} chatId={chatId} opened={message} initialIndex={index} senderName={senderName} strip={strip} removal={removal} room={room} close={close} /></InViewerWindow>)
}
