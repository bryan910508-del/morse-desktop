import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { Check, Image as ImageIcon } from 'lucide-react'
import { backgroundPresets, defaultChatBackground, dragPosition, sameBackground, type BackgroundPhotoScope, type ChatBackground } from '../../../shared/chat-background'
import { desktop, useDesktop } from '../app/store'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { BackgroundSurface } from '../history/background'
import { Spinner, Switch } from '../ui/controls'
import { Box } from '../ui/layers'
import { prepareBackgroundPhoto } from '../photos/prepare-background-photo'
import { tr } from '../../../shared/i18n'
import { chatThemeVariables, type ChatThemeId } from '../../../shared/chat-themes'
import { chatThemeName, chatThemeOrder } from '../../../shared/chat-theme-choices'

const deviceScope: BackgroundPhotoScope = { kind: 'device' }

// Morse chat background: presets or a device photo, with brightness. The built-in «Morse 패턴» picture left the app (the
// user's decision 12-06 18:2x: no maker or rights record).
// #259 (user 12-07 11:1x · 11:2x, contracts/chat-themes-decisions.md): a room's own theme, on this device only —
// «전체 테마 따름» first (the default, clears the room's), then «클래식» and the picture themes, as Settings' strip.
function RoomThemeStrip({ value, app, disabled, onChoose }: { value: ChatThemeId | null; app: ChatThemeId; disabled: boolean; onChoose(theme: ChatThemeId | null): void }) {
  const thumb = (id: ChatThemeId): CSSProperties => id === 'classic' ? {} : { backgroundImage: `url(/themes/${id}-light-thumb.webp), url(/themes/${id}-dark-thumb.webp)` }
  return <div className="chat-theme-strip" role="group" aria-label={tr('테마')}>
    <button type="button" className="chat-theme-card" aria-pressed={value === null} disabled={disabled} onClick={() => onChoose(null)}><span className={`chat-theme-thumb${app === 'classic' ? ' classic' : ''}`} style={thumb(app)} aria-hidden="true" /><span className="chat-theme-name ellipsis">{tr('전체 테마 따름')}</span></button>
    {chatThemeOrder.map(id => <button key={id} type="button" className="chat-theme-card" aria-pressed={value === id} disabled={disabled} onClick={() => onChoose(id)}>
      <span className={`chat-theme-thumb${id === 'classic' ? ' classic' : ''}`} style={thumb(id)} aria-hidden="true" />
      <span className="chat-theme-name ellipsis">{chatThemeName(id)}</span>
    </button>)}
  </div>
}

// chatId null edits the device default used by chats without their own background.
function ChatBackgroundBox({ accountUid, chatId, close }: { accountUid: string; chatId: string | null; close(): void }) {
  const device = useDesktop(state => state?.preferences.chatBackground ?? defaultChatBackground)
  const appTheme = useDesktop(snapshot => snapshot?.preferences.chatTheme ?? 'classic')
  const scope: BackgroundPhotoScope = chatId ? { kind: 'chat', accountUid, chatId } : deviceScope
  const [record, setRecord] = useState<{ value: ChatBackground | null; theme: ChatThemeId | null; version: string } | null>(chatId ? null : { value: device, theme: null, version: '' })
  const [value, setValue] = useState<ChatBackground | null>(chatId ? null : device), [theme, setTheme] = useState<ChatThemeId | null>(null)
  // Over a picture theme only «테마 기본» and «내 사진» — the room's theme decides that in a room.
  const pictureTheme = (chatId ? theme ?? appTheme : appTheme) !== 'classic'
  // The preview shows the theme the room would have: its picture for the mode in force, none for «클래식».
  const mode = useDesktop(snapshot => snapshot?.preferences.theme ?? 'system'), systemDark = useDesktop(snapshot => snapshot?.systemDark ?? true)
  const previewLook = (chatThemeVariables(chatId ? theme ?? appTheme : appTheme, mode === 'dark' || mode === 'black' || (mode === 'system' && systemDark)) ?? { '--chat-image': 'none' }) as CSSProperties
  const [busy, setBusy] = useState<'photo' | 'save' | null>(null), [error, setError] = useState('')
  const staged = useRef<string | null>(null)
  useEffect(() => {
    if (!chatId) return
    let alive = true
    void window.morse.chatBackground(accountUid, chatId).then(next => { if (alive) { setRecord(next); setValue(next.value); setTheme(next.theme) } })
      .catch(reason => { if (alive) setError(errorText(reason, tr('배경을 불러오지 못했습니다.'))) })
    return () => { alive = false }
  }, [accountUid, chatId])
  useEffect(() => () => { if (staged.current) void window.morse.releaseBackgroundPhoto(staged.current).catch(() => {}) }, [])
  const preview = value ?? device
  const photo = value?.preset === 'photo' ? value : null
  // The user on Desktop 12-07 17:0x: the photo is placed by dragging it in the preview (or the arrow keys), not by sliders.
  const drag = useRef<{ pointer: number; start: { x: number; y: number }; from: { x: number; y: number }; size: { width: number; height: number } } | null>(null)
  function startDrag(event: PointerEvent<HTMLDivElement>): void {
    if (!photo || busy) return
    const area = event.currentTarget.getBoundingClientRect()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, start: { x: photo.positionX, y: photo.positionY }, from: { x: event.clientX, y: event.clientY }, size: { width: area.width, height: area.height } }
  }
  function moveDrag(event: PointerEvent<HTMLDivElement>): void {
    const held = drag.current
    if (!held || held.pointer !== event.pointerId || value?.preset !== 'photo') return
    const next = dragPosition(held.start, event.clientX - held.from.x, event.clientY - held.from.y, held.size.width, held.size.height)
    setValue({ ...value, positionX: next.x, positionY: next.y })
  }
  const endDrag = (): void => { drag.current = null }
  function nudge(event: KeyboardEvent<HTMLDivElement>): void {
    const step = ({ ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] } as Record<string, [number, number]>)[event.key]
    if (!photo || !step || busy) return
    event.preventDefault()
    setValue({ ...photo, positionX: Math.max(0, Math.min(100, photo.positionX + step[0])), positionY: Math.max(0, Math.min(100, photo.positionY + step[1])) })
  }

  async function pick(): Promise<void> {
    if (busy) return
    setBusy('photo'); setError('')
    let id: string | null = null, raw: Uint8Array | null = null, bytes: Uint8Array | null = null
    try {
      const picked = await window.morse.pickBackgroundPhoto(scope)
      if (!picked) return
      id = picked.id; raw = picked.bytes
      bytes = await prepareBackgroundPhoto(raw, new AbortController().signal)
      await window.morse.prepareBackgroundPhoto(id, bytes)
      const previous = staged.current
      staged.current = id
      setValue({ preset: 'photo', photoId: id, brightness: preview.brightness, positionX: 50, positionY: 50 })
      id = null
      if (previous) void window.morse.releaseBackgroundPhoto(previous).catch(() => {})
    } catch (reason) { setError(errorText(reason, tr('사진을 준비하지 못했습니다.'))) }
    finally {
      raw?.fill(0); bytes?.fill(0)
      if (id) void window.morse.releaseBackgroundPhoto(id).catch(() => {})
      setBusy(null)
    }
  }
  async function save(): Promise<void> {
    if (busy || !record) return
    setBusy('save'); setError('')
    try {
      if (chatId) await trackWrite(window.morse.saveChatBackground(accountUid, chatId, { operationId: crypto.randomUUID(), expectedVersion: record.version, value, theme }))
      else desktop.replace(await trackWrite(window.morse.updatePreferences({ chatBackground: value ?? defaultChatBackground })))
      close()
      controller.toast(tr('배경을 저장했습니다.'))
    } catch (reason) { setError(errorText(reason, tr('배경을 저장하지 못했습니다.'))); setBusy(null) }
  }
  return <Box title={chatId ? tr('대화 배경') : tr('기본 채팅 배경')} width={760} className="plain-headings" buttons={<>
    <button className="button flat" disabled={busy === 'save'} onClick={close}>{tr('취소')}</button>
    <button className="button flat" disabled={Boolean(busy) || !record || (sameBackground(value, record.value) && theme === record.theme)} onClick={() => { void save() }}>{busy === 'save' && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    {/* The user on Desktop 12-07 17:0x: the preview stays in sight with its brightness under it while anything is adjusted
        (tdesktop keeps the dimming slider on its preview, background_preview_box.cpp:327-397); wide = side by side,
        narrow = the preview fixed on top (notes.css). */}
    <div className="background-layout">
    <div className="background-stage">
      <div className={`background-preview${photo ? ' movable' : ''}`} style={previewLook} tabIndex={photo ? 0 : undefined} aria-label={photo ? tr('사진을 끌어 위치를 맞춰요') : undefined}
        onPointerDown={photo ? startDrag : undefined} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={photo ? nudge : undefined}>
        <BackgroundSurface value={preview} scope={value === null ? deviceScope : scope} />
        <span className="background-preview-bubble in">{tr('안녕하세요!')}</span>
        <span className="background-preview-bubble out">{tr('배경을 미리 보고 있어요')}</span>
      </div>
      {photo && <p className="background-hint">{tr('사진을 끌어 위치를 맞춰요')}</p>}
      {/* P2 gaps-20 #4 (BackgroundPreviewBox::recreateBlurCheckbox, background_preview_box.cpp:536-552): a photo may be blurred. */}
      {photo && <label className="background-slider background-blur"><span>{tr('흐리게')}</span>
        <Switch checked={Boolean(photo.blur)} label={tr('흐리게')} onChange={on => { const { blur: _blur, ...rest } = photo; setValue(on ? { ...rest, blur: true } : rest) }} /></label>}
      <label className="background-slider">
        <span>{tr('밝기 {0}{1}', [preview.brightness > 0 ? '+' : '', preview.brightness])}</span>
        <input type="range" min={-100} max={100} step={5} value={preview.brightness} disabled={value === null || Boolean(busy)} onChange={event => { if (value) setValue({ ...value, brightness: Number(event.target.value) }) }} />
      </label>
    </div>
    <div className="background-controls">
      {chatId && <div className="section-label">{tr('이 대화 테마')}</div>}
      {chatId && <RoomThemeStrip value={theme} app={appTheme} disabled={Boolean(busy)} onChoose={setTheme} />}
      <p className="box-note">{chatId ? tr('이 기기에서 이 대화에만 적용됩니다. 상대방 화면은 바뀌지 않습니다.') : tr('따로 배경을 정하지 않은 모든 대화에 적용됩니다.')}</p>
      {chatId && <button type="button" className={`background-inherit${value === null ? ' active' : ''}`} aria-pressed={value === null} disabled={Boolean(busy)} onClick={() => setValue(null)}>
        {value === null && <Check size={16} />}{tr('기기 기본 배경 사용')}</button>}
      <div className="background-photo-actions">
        <button className="button secondary" disabled={Boolean(busy)} onClick={() => { void pick() }}>{busy === 'photo' ? <Spinner size={14} /> : <ImageIcon size={16} />}{tr('내 사진')}</button>
      </div>
      {/* Chat themes ④ (user 12-06 21:4x «배경만 하는 건 없애고 테마로»): over a picture theme only «테마 기본» and «내 사진»;
          the colour presets are «클래식»'s. A chat that has one already keeps it (contract §8). */}
      {([tr('기본'), tr('단색'), tr('그라데이션')] as const).filter(group => !pictureTheme || group === tr('기본')).map(group => <div key={group} className="background-group">
        <div className="section-label">{group}</div>
        <div className="background-grid">{backgroundPresets.filter(preset => preset.group === group && (!pictureTheme || preset.id === 'theme')).map(preset => <button key={preset.id} type="button" className={`background-swatch${value?.preset === preset.id ? ' active' : ''}`}
          aria-pressed={value?.preset === preset.id} disabled={Boolean(busy)} onClick={() => setValue({ preset: preset.id, brightness: preview.brightness })}>
          <span className="background-swatch-paint"><BackgroundSurface value={{ preset: preset.id, brightness: 0 }} scope={deviceScope} />{value?.preset === preset.id && <Check size={16} />}</span>
          <span className="ellipsis">{preset.label}</span>
        </button>)}</div>
      </div>)}
    </div>
    </div>
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showChatBackgroundBox(accountUid: string, chatId: string | null): void {
  controller.showLayer(close => <ChatBackgroundBox accountUid={accountUid} chatId={chatId} close={close} />)
}
