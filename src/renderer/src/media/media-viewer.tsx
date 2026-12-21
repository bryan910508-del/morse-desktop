import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useViewerWindow } from './viewer-window'
import { ViewerFullScreenButton } from './viewer-full-screen-button'
import { ChevronLeft, ChevronRight, Copy, Download, File as FileIcon, FolderOpen, Forward, MessageSquare, Trash2, X } from 'lucide-react'
import type { ChatMessage } from '../../../shared/model'
import type { MediaReady } from '../../../shared/media'
import { positionMilliseconds } from '../../../shared/model'
import { controller } from '../app/ui'
import { dialogById, useDesktop, useDesktopEvent } from '../app/store'
import { useShortcut } from '../app/shortcuts'
import { bytes, errorText, fullTime } from '../app/format'
import { Spinner } from '../ui/controls'
import { copyImage } from '../app/copy-image'
import { leaveFullScreenOnEscape, useFocusAfterFullScreen, toggleVideoFullScreen, toggleViewerPlayback, videoFullScreenKey, viewerPlayKey } from './viewer-keys'
import { ZoomImage, type ZoomImageHandle } from './zoom-image'
import { tr } from '../../../shared/i18n'
import { canForwardMessage } from '../../../shared/forward'
import { showShareBox } from '../boxes/share-box'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { fileReady } from '../history/file-states'
import { viewerMenuItems, viewerMenuLabel, type ViewerMenuItem } from './viewer-menu'

// Media::View::OverlayWidget: full-window viewer with save and album paging.
function MediaViewer({ accountUid, chatId, message, initialIndex, senderName, close, remove }: { accountUid: string; chatId: string; message: ChatMessage; initialIndex: number; senderName: string; close(): void; remove?: () => void }) {
  const available = (message.attachments ?? []).filter(item => item.available)
  // Backlog #80: a protected room's caption is not copied here either (shared/copy-protection.ts).
  const copyProtected = useDesktop(snapshot => dialogById(snapshot, chatId)?.contentProtected === true)
  const [index, setIndex] = useState(initialIndex)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [ready, setReady] = useState<MediaReady | null>(null)
  const [progress, setProgress] = useState<{ loaded: number; total: number | null }>({ loaded: 0, total: null })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const player = useRef<HTMLMediaElement | null>(null)
  const zoom = useRef<ZoomImageHandle>(null)
  const viewerWindow = useViewerWindow()
  const root = useRef<HTMLDivElement>(null)
  useFocusAfterFullScreen(root)
  const position = available.findIndex(item => item.index === index)
  const attachment = available[position]
  useDesktopEvent(event => { if (event.type === 'media-progress' && event.accountUid === accountUid && event.requestId === requestId) setProgress({ loaded: event.loaded, total: event.total }) })
  useEffect(() => {
    let current = true
    setReady(null); setError(''); setProgress({ loaded: 0, total: null })
    void window.morse.openMedia(accountUid, chatId, { requestId, messageId: message.id, version: message.version, index }).then(value => { if (current) setReady(value) })
      .catch(reason => { if (current) setError(errorText(reason, tr('첨부를 불러오지 못했습니다.'))) })
    return () => { current = false; player.current?.pause(); void window.morse.closeMedia(accountUid, requestId).catch(() => {}) }
  }, [accountUid, chatId, message.id, message.version, index, requestId])
  useEffect(() => {
    const pause = (): void => player.current?.pause()
    window.addEventListener('blur', pause)
    return () => window.removeEventListener('blur', pause)
  }, [])
  const go = (step: number): void => {
    const next = available[position + step]
    if (next) { setIndex(next.index); setRequestId(crypto.randomUUID()) }
  }
  useShortcut(120, command => {
    // Esc reaches the window's shortcuts, not the viewer's own keys, once Chromium has ended a video's full screen with
    // it: above the layers (100), the viewer takes it then rather than close.
    if (command === 'back' && leaveFullScreenOnEscape('Escape')) return true
    if (command === 'previous-dialog') { go(-1); return true }
    if (command === 'next-dialog') { go(1); return true }
    return false
  })
  async function save(): Promise<void> {
    if (!ready || saving || copyProtected) return
    setSaving(true)
    try { if (await window.morse.saveMedia(accountUid, requestId)) controller.toast(tr('파일을 저장했습니다.')) }
    catch (reason) { controller.toast(errorText(reason, tr('파일을 저장하지 못했습니다.')), 'error') }
    finally { setSaving(false) }
  }
  // OverlayWidget::copyMedia: the photo, or the frame the video is on («Copy frame»); ⌘/Ctrl+C does the same.
  const copyable = Boolean(ready?.url) && (ready?.presentation === 'image' || ready?.presentation === 'video')
  function copy(): void {
    if (!ready?.url || !copyable) return
    if (ready.presentation === 'video') { if (player.current instanceof HTMLVideoElement) void copyImage(player.current) }
    else void copyImage(ready.url)
  }
  const percent = progress.total ? Math.round(100 * progress.loaded / Math.max(1, progress.total)) : null
  // #481: tdesktop's viewer menu (OverlayWidget::fillContextMenuActions, media_view_overlay_widget.cpp:2249), on a right-click.
  function openMenu(event: { preventDefault(): void; clientX: number; clientY: number }): void {
    event.preventDefault()
    const shown = ready?.requestId === requestId ? ready : null
    const presentation = shown?.presentation ?? null
    const items = viewerMenuItems({ confirmed: message.serverConfirmed === true, presentation, ready: Boolean(shown), copyProtected,
      forwardable: canForwardMessage(message, copyProtected), removable: Boolean(remove), fileHere: message.kind === 'file' && fileReady(chatId, message.id, index) })
    const act: Record<ViewerMenuItem, () => void> = {
      chat: () => { close(); controller.openChatAt(accountUid, chatId, message.id) },
      folder: () => { void window.morse.showFileInFolder(accountUid, chatId, { requestId: crypto.randomUUID(), messageId: message.id, version: message.version, index })
        .catch(reason => controller.toast(errorText(reason, tr('파일을 열지 못했습니다.')), 'error')) },
      copy: () => copy(),
      forward: () => { close(); showShareBox(accountUid, [message]) },
      delete: () => { close(); remove?.() },
      save: () => { void save() },
    }
    const icons: Record<ViewerMenuItem, ReactNode> = { chat: <MessageSquare size={18} />, folder: <FolderOpen size={18} />, copy: <Copy size={18} />, forward: <Forward size={18} />, delete: <Trash2 size={18} />, save: <Download size={18} /> }
    const entries: MenuEntry[] = items.map(item => ({ label: viewerMenuLabel(item, presentation), icon: icons[item], danger: item === 'delete', onSelect: act[item] }))
    popupMenu.open(pointFor(event), entries)
  }
  return <div ref={root} className={`media-viewer${viewerWindow.fullScreen ? ' full' : ''}`} data-copy-protected={copyProtected || undefined} role="dialog" aria-modal="true" aria-label={tr('첨부 보기')} tabIndex={-1} data-autofocus
    onContextMenu={openMenu}
    onKeyDown={event => {
      if (leaveFullScreenOnEscape(event.key)) { event.preventDefault(); event.stopPropagation(); return }
      if (zoom.current?.key(event)) return
      if (ready?.presentation === 'video' && videoFullScreenKey(event)) { event.preventDefault(); event.stopPropagation(); toggleVideoFullScreen(player.current); return }
      if (viewerPlayKey(event)) { event.preventDefault(); event.stopPropagation(); toggleViewerPlayback(player.current); return }
      if (event.key === 'ArrowLeft') go(-1); else if (event.key === 'ArrowRight') go(1)
      else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'c' && !window.getSelection()?.toString()) { event.preventDefault(); copy() }
      // P2 gaps-4 #2: tdesktop's viewer saves on ⌘/Ctrl+S (media_view_overlay_widget.cpp:7411-7412) — the «저장» button's own.
      else if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 's') { event.preventDefault(); void save() }
    }}
    onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <header className="media-viewer-top">
      {/* P2 gaps-4 #5: tdesktop's «Show in chat» (media_view_overlay_widget.cpp:2255-2259) — the sender and time open the chat at the message. */}
      <button type="button" className="media-viewer-meta" disabled={!message.serverConfirmed} title={tr('대화에서 보기')} aria-label={tr('대화에서 보기')}
        onClick={() => { close(); controller.openChatAt(accountUid, chatId, message.id) }}><strong className="ellipsis">{senderName}</strong><span>{fullTime(positionMilliseconds(message.position))}{available.length > 1 ? ` · ${position + 1} / ${available.length}` : ''}</span></button>
      {copyable && <button className="media-viewer-button" aria-label={ready?.presentation === 'video' ? tr('프레임 복사') : tr('복사')} title={ready?.presentation === 'video' ? tr('프레임 복사') : tr('복사')} onClick={copy}><Copy size={20} /></button>}
      {/* P2 gaps-4 #9: tdesktop's viewer «Forward» (media_view_overlay_widget.cpp:2326-2330) — the chat's share box, the chat's rule
          (#80: a protected room's message is not forwarded from its viewer either, as from its menu). */}
      {canForwardMessage(message, copyProtected) && <button className="media-viewer-button" aria-label={tr('전달')} title={tr('전달')}
        onClick={() => { close(); showShareBox(accountUid, [message]) }}><Forward size={20} /></button>}
      {!copyProtected && <button className="media-viewer-button" aria-label={tr('저장')} disabled={!ready || saving} onClick={() => { void save() }}>{saving ? <Spinner size={18} /> : <Download size={20} />}</button>}
      <ViewerFullScreenButton fullScreen={viewerWindow.fullScreen} onToggle={viewerWindow.toggleFullScreen} />
      <button className="media-viewer-button" aria-label={tr('닫기')} onClick={close}><X size={22} /></button>
    </header>
    <div className="media-viewer-stage" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
      {!ready && !error && <div className="media-viewer-loading" role="status"><Spinner size={34} /><span>{percent !== null ? `${percent}%` : progress.loaded ? bytes(progress.loaded) : tr('불러오는 중')}</span></div>}
      {error && <div className="media-viewer-loading" role="alert"><p>{error}</p><button className="button secondary" onClick={() => setRequestId(crypto.randomUUID())}>{tr('다시 시도')}</button></div>}
      {ready?.url && ready.presentation === 'image' && <ZoomImage ref={zoom} key={ready.url} src={ready.url} alt={message.caption || attachment?.name || tr('사진')} onBackground={close} />}
      {ready?.url && ready.presentation === 'video' && <video ref={element => { player.current = element }} src={ready.url} controls autoPlay controlsList="nodownload noremoteplayback" disablePictureInPicture onError={() => setError(tr('이 동영상 형식은 재생할 수 없습니다. 저장해서 확인해 주세요.'))} />}
      {ready?.url && ready.presentation === 'audio' && <audio ref={element => { player.current = element }} src={ready.url} controls autoPlay controlsList="nodownload noremoteplayback" />}
      {ready?.presentation === 'file' && <div className="media-viewer-file"><FileIcon size={48} /><strong>{ready.name}</strong><span>{bytes(ready.size)}</span>{!copyProtected && <button className="button primary" disabled={saving} onClick={() => { void save() }}>{tr('저장')}</button>}</div>}
    </div>
    {position > 0 && <button className="media-viewer-nav previous" aria-label={tr('이전')} onClick={() => go(-1)}><ChevronLeft size={32} /></button>}
    {position >= 0 && position < available.length - 1 && <button className="media-viewer-nav next" aria-label={tr('다음')} onClick={() => go(1)}><ChevronRight size={32} /></button>}
    {message.caption && <p className="media-viewer-caption selectable">{message.caption}</p>}
  </div>
}

export function showMediaViewer(accountUid: string, chatId: string, message: ChatMessage, index: number, senderName: string, remove?: () => void): void {
  controller.showLayer(close => <MediaViewer accountUid={accountUid} chatId={chatId} message={message} initialIndex={index} senderName={senderName} close={close} remove={remove} />)
}
