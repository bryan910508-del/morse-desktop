import { useEffect, useRef, useState } from 'react'
import { InViewerWindow, useViewerWindow } from '../media/viewer-surface'
import { ViewerFullScreenButton } from '../media/viewer-full-screen-button'
import { ZoomImage, type ZoomImageHandle } from '../media/zoom-image'
import { useViewerKeyboard, viewerCopyKey, viewerPlayKey } from '../media/viewer-keys'
import { ChevronLeft, ChevronRight, Copy, Download, X } from 'lucide-react'
import { controller } from '../app/ui'
import { copyImage } from '../app/copy-image'
import { savedToast } from '../app/saved-toast'
import { useShortcut } from '../app/shortcuts'
import { errorText } from '../app/format'
import { useLineBack } from '../app/line-back'
import { Spinner } from './controls'
import { tr } from '../../../shared/i18n'
import { letterKey } from '../../../shared/shortcuts'

// Ui::UserpicButton with Role::OpenPhoto: a profile picture is a button, and pressing it opens that picture over
// the window (SessionController::openPhoto). Telegram then walks the peer's photo album with the arrows and the
// Left/Right keys (UserPhotos); Morse's server keeps no album, so the pictures walked are the ones this device
// watched go by for that person — what iOS keeps as ProfilePhotoHistory — with the current one first.
interface Album { accountUid: string; peerUid: string }
function PhotoViewer({ url, title, album, close }: { url: string; title: string; album: Album | null; close(): void }) {
  const [failed, setFailed] = useState(false)
  const [count, setCount] = useState(1)
  const [index, setIndex] = useState(0)
  const [shown, setShown] = useState(url)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // The one that could not be brought: asked for again on a press and when the line is back, as the other big views do.
  const [unread, setUnread] = useState<number | null>(null)
  const zoom = useRef<ZoomImageHandle>(null)
  const viewerWindow = useViewerWindow()
  const root = useRef<HTMLDivElement>(null)
  useViewerKeyboard(root)
  useEffect(() => {
    if (!album) return
    let alive = true
    void window.morse.openProfilePhotos(album.accountUid, album.peerUid)
      .then(value => { if (alive && value) setCount(Math.max(1, value.count)) }).catch(() => {})
    return () => { alive = false; void window.morse.closeProfilePhotos(album.accountUid).catch(() => {}) }
  }, [album?.accountUid, album?.peerUid])
  // Moving to a picture asks for it and keeps the one on screen until the next is ready, as the overlay does.
  const go = (step: number): Promise<void> => show(index + step)
  async function show(next: number): Promise<void> {
    if (!album || loading) return
    if (next < 0 || next >= count) return
    setLoading(true); setError(''); setUnread(null)
    try {
      const value = await window.morse.showProfilePhoto(album.accountUid, album.peerUid, next)
      // #856: one whose file is gone is passed over without a word; nothing further that way, the one on screen stays.
      if (value) { setCount(Math.max(1, value.count)); setIndex(value.index) }
      if (!value || value.why) { setError(value?.why === 'failed' ? tr('사진을 불러오지 못했습니다.') : tr('이 사진은 더 이상 볼 수 없습니다.')); if (value?.why === 'failed') setUnread(next); return }
      if (value.url) { setShown(value.url); setFailed(false) }
    } catch (reason) { setError(errorText(reason, tr('사진을 불러오지 못했습니다.'))); setUnread(next) }
    finally { setLoading(false) }
  }
  const missed = unread !== null || (failed && !error)
  const again = (): void => { setFailed(false); if (unread !== null) void show(unread) }
  useLineBack(missed, again)
  useShortcut(120, command => {
    if (!album || count < 2) return false
    if (command === 'previous-dialog') { void go(-1); return true }
    if (command === 'next-dialog') { void go(1); return true }
    return false
  })
  // #466: ⌘/Ctrl+C copies the photo, as in tdesktop's one viewer (OverlayWidget::copyMedia).
  function copy(): void {
    if (!failed && !error) void copyImage(shown)
  }
  // #365: saved as a chat's photo is, by the button or ⌘/Ctrl+S (OverlayWidget::saveMedia) — the picture on screen, as it came.
  const [saving, setSaving] = useState(false)
  async function save(): Promise<void> {
    if (failed || error || saving) return
    setSaving(true)
    try { const token = await window.morse.savePicture(new Uint8Array(await (await fetch(shown)).arrayBuffer())); if (token) savedToast(token) }
    catch (reason) { controller.toast(errorText(reason, tr('파일을 저장하지 못했습니다.')), 'error') }
    finally { setSaving(false) }
  }
  return <div ref={root} className={`media-viewer photo-viewer${viewerWindow.fullScreen ? ' full' : ''}`} role="dialog" aria-modal="true" aria-label={title || tr('프로필 사진')} tabIndex={-1} data-autofocus
    onKeyDown={event => { if (zoom.current?.key(event)) return; if (viewerPlayKey(event)) { event.preventDefault(); event.stopPropagation(); return }; if (viewerCopyKey(event, root.current)) { event.preventDefault(); event.stopPropagation(); copy(); return }; if (event.key === 'ArrowLeft') void go(-1); else if (event.key === 'ArrowRight') void go(1)
      else if ((event.metaKey || event.ctrlKey) && !event.altKey && letterKey(event, 's')) { event.preventDefault(); void save() } }}
    onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
    <header className="media-viewer-top">
      <div className="media-viewer-meta"><strong className="ellipsis">{title}</strong>{count > 1 && <span>{index + 1} / {count}</span>}</div>
      {!failed && !error && <><button className="media-viewer-button" aria-label={tr('복사')} title={tr('복사')} onClick={copy}><Copy size={20} /></button>
        <button className="media-viewer-button" aria-label={tr('저장')} title={tr('저장')} disabled={saving} onClick={() => { void save() }}>{saving ? <Spinner size={18} /> : <Download size={20} />}</button></>}
      {viewerWindow.toggleFullScreen && <ViewerFullScreenButton fullScreen={viewerWindow.fullScreen} onToggle={viewerWindow.toggleFullScreen} />}
      <button className="media-viewer-button" aria-label={tr('닫기')} onClick={close}><X size={22} /></button>
    </header>
    <div className="media-viewer-stage" onMouseDown={event => { if (event.target === event.currentTarget) close() }}>
      {failed || error ? <div className="media-viewer-loading" role="alert"><p>{error || tr('사진을 표시하지 못했습니다.')}</p>{missed && <button type="button" className="button secondary" onClick={again}>{tr('다시 시도')}</button>}</div>
        : <ZoomImage ref={zoom} key={shown} src={shown} alt={title || tr('프로필 사진')} onError={() => setFailed(true)} onBackground={close} />}
      {loading && <div className="media-viewer-loading" role="status"><Spinner size={30} /></div>}
    </div>
    {index > 0 && <button className="media-viewer-nav previous" aria-label={tr('이전')} disabled={loading} onClick={() => { void go(-1) }}><ChevronLeft size={32} /></button>}
    {index < count - 1 && <button className="media-viewer-nav next" aria-label={tr('다음')} disabled={loading} onClick={() => { void go(1) }}><ChevronRight size={32} /></button>}
  </div>
}

export function showPhotoViewer(url: string, title: string, album: Album | null = null): void {
  if (!url) return
  controller.showLayer(close => <InViewerWindow close={close}><PhotoViewer url={url} title={title} album={album} close={close} /></InViewerWindow>)
}
