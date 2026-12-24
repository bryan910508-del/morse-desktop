import { useState } from 'react'
import { Copy, EllipsisVertical, Flag, Link } from 'lucide-react'
import { stickerCellLayers, stickerPackItemURL, stickerPackThumbURL, type StickerPack, type StickerPackItem } from '../../../shared/sticker-packs'
import { useDesktop } from '../app/store'
import { controller, useUi } from '../app/ui'
import { errorText } from '../app/format'
import { Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { StickerVideo } from './sticker-video'
import { offerStickerStill } from './sticker-still'
import { tr } from '../../../shared/i18n'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { deletePack, packStickerMenu } from './sticker-actions'
import { stickerSheetOpen, stickerSheetSend, type StickerSheetTarget } from './sticker-sheet-target'
import { canSendSilently } from '../../../shared/silent-send'
import { showReportBox } from '../boxes/report-box'

// #369: the stickers this window has drawn — main keeps their bytes, so they come at once and draw alone.
const shownStickers = new Set<string>()

// One sticker of a set, drawn as the bubble draws it (iOS MorseStickerSetItemView). #369 (contracts/sticker-outline-369-draft.md
// §3-6): until it is drawn, the cell shows the server's outline in the placeholder colour — a rounded square when there
// is none — then its small thumbnail, as Telegram's cells fill (TA StickerEmojiCell.java:241-260 · TI
// EmojiKeyboardItemLayer.swift:206-210); the outline's frame is 512, as TA draws one with no size (DocumentObject.java:123-150).
export function StickerPackItemView({ pack, item }: { pack: StickerPack; item: StickerPackItem }) {
  const url = stickerPackItemURL(pack.id, item.id)
  const [layers] = useState(() => stickerCellLayers(item, shownStickers.has(item.id)))
  const [drawn, setDrawn] = useState(false), [thumbShown, setThumbShown] = useState(false)
  const ready = (): void => { shownStickers.add(item.id); setDrawn(true); offerStickerStill(pack, item) }
  const sticker = item.kind === 'mp4' ? <StickerVideo src={url} onReady={ready} /> : <img src={url} alt={item.emoji || tr('스티커')} draggable={false} loading="lazy" onLoad={ready} />
  if (layers.length === 1) return sticker
  return <span className="sticker-cell">
    {!drawn && !thumbShown && layers.includes('outline') && <svg className="sticker-outline" viewBox="0 0 512 512" aria-hidden="true"><path d={item.outline} /></svg>}
    {!drawn && !thumbShown && layers.includes('placeholder') && <span className="sticker-placeholder" aria-hidden="true" />}
    {!drawn && layers.includes('thumb') && <img className={`sticker-thumb${thumbShown ? ' shown' : ''}`} src={stickerPackThumbURL(pack.id, item.id)} alt="" aria-hidden="true" draggable={false}
      onLoad={() => setThumbShown(true)} onError={() => setThumbShown(false)} />}
    <span className={`sticker-original${drawn ? ' shown' : ''}`}>{sticker}</span>
  </span>
}

// Telegram StickerPackScreen, as iOS MorseStickerPackSheet: the set's title and count, its stickers, and one
// action - «스티커 N개 추가» while the set is not installed, «스티커 N개 제거» while it is. A sticker tapped here
// goes to the place the sheet was opened from (review 12:5x: a chat, or a 1:1 inquiry room), and nowhere once that
// place has gone.
function StickerPackSheet({ accountUid, target, close }: { accountUid: string; target: StickerSheetTarget | null; close(): void }) {
  const state = useDesktop(snapshot => snapshot?.stickerPack ?? null)
  const activeAccountUid = useDesktop(snapshot => snapshot?.activeAccountUid ?? null)
  const chatId = useUi(ui => ui.chatId), inquiryThread = useUi(ui => ui.inquiry?.thread ?? null)
  const sendable = stickerSheetOpen(target, accountUid, { chatId, inquiryThread, activeAccountUid })
  const [sending, setSending] = useState(false)
  const pack = state?.pack ?? null
  const busy = Boolean(state?.busy) || sending
  const toggle = (): void => {
    if (!pack) return
    const action = state?.installed ? window.morse.uninstallStickerPack(accountUid, pack.id) : window.morse.installStickerPack(accountUid, pack.id)
    void action.then(() => controller.toast(state?.installed ? tr('스티커팩을 제거했습니다.') : tr('스티커팩을 추가했습니다.')))
      .catch(reason => controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error'))
  }
  const send = (item: StickerPackItem, silent = false): void => {
    if (!pack || !target || !sendable || busy) return
    setSending(true)
    void stickerSheetSend(window.morse, accountUid, target, pack.id, item.id, silent)
      .then(() => close())
      .catch(reason => { setSending(false); controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error') })
  }
  // Review 11-23 11:24 (contracts/sticker-pack-link.md §7-2): another maker's name is not shown — a link carries the pack
  // to anyone, and Telegram's set box shows its title and stickers only.
  const subtitle = pack ? tr('스티커 {0}개', [String(pack.items.length)]) : ''
  const owner = Boolean(pack && pack.ownerUid === accountUid)
  // Every pack's more menu (tdesktop sticker_set_box.cpp:827-830 «Copy link», TI StickerPackScreen share): its link and its
  // share words copied as a channel's are (channel-info-panel.tsx, through main), and a stranger's pack reported (§7-3).
  const copy = (kind: 'text' | 'link'): void => {
    if (!pack) return
    void window.morse.copyStickerPackLink(accountUid, pack.id, kind)
      .then(() => controller.toast(kind === 'link' ? tr('링크를 복사했습니다.') : tr('공유 문구를 복사했습니다.')))
      .catch(reason => controller.toast(errorText(reason, kind === 'link' ? tr('링크를 복사하지 못했습니다.') : tr('공유 문구를 복사하지 못했습니다.')), 'error'))
  }
  const more = pack && state?.status === 'ready' ? <button className="icon-button small" aria-label={tr('더 보기', [], 'menu')} disabled={busy} onClick={event => popupMenu.open(pointFor(event, event.currentTarget), [
    { label: tr('공유 문구 복사'), icon: <Copy size={18} />, onSelect: () => copy('text') },
    { label: tr('링크 복사'), icon: <Link size={18} />, onSelect: () => copy('link') },
    !owner ? { label: tr('신고'), icon: <Flag size={18} />, danger: true, onSelect: () => showReportBox(accountUid, { type: 'stickerSet', targetId: pack.id }, tr('신고')) } : null
  ])}><EllipsisVertical size={18} /></button> : undefined
  // B208: a set this account made can be deleted from its sheet (tdesktop's own set box, sticker_set_box.cpp:936-980).
  const remove = (): void => { if (pack) void deletePack(accountUid, pack).then(done => { if (done) close() }) }
  return <Box title={pack ? pack.title : tr('스티커')} width={420} onClose={busy ? undefined : close} className="sticker-pack-box" actions={more} buttons={pack && owner ? <>
    <button className="button flat danger block" disabled={busy} onClick={remove}>{tr('스티커팩 삭제')}</button>
  </> : pack ? <>
    <button className={`button ${state?.installed ? 'flat danger' : 'primary'} block`} disabled={busy} onClick={toggle}>
      {state?.busy && <Spinner size={14} />}
      {state?.installed ? tr('스티커 {0}개 제거', [String(pack.items.length)]) : tr('스티커 {0}개 추가', [String(pack.items.length)])}
    </button>
  </> : undefined}>
    {!state || state.status === 'loading' ? <div className="sticker-pack-loading"><Spinner size={20} /></div>
      : state.status !== 'ready' || !pack ? <p className="sticker-pack-empty">{state.message || tr('스티커팩을 찾을 수 없습니다.')}</p>
      : <>
        <p className="sticker-pack-sub">{subtitle}{owner ? ` · ${tr('내 스티커팩')}` : ''}</p>
        <div className="sticker-pack-grid" role="list">
          {pack.items.map(item => <button key={item.id} type="button" role="listitem" className={`sticker-pack-item${item.id === state.highlighted ? ' highlighted' : ''}`}
            disabled={busy || !sendable} title={sendable ? tr('이 대화에 보내기') : undefined} onClick={() => send(item)}
            onContextMenu={event => { event.preventDefault(); popupMenu.open(pointFor(event, event.currentTarget), packStickerMenu(accountUid, pack, item, sendable ? () => send(item) : null, false, target && (target.kind === 'inquiry' || canSendSilently(accountUid, target.chatId)) ? () => send(item, true) : undefined)) }}>
            <StickerPackItemView pack={pack} item={item} />
          </button>)}
        </div>
        {state.message && <p className="box-error" role="alert">{state.message}</p>}
      </>}
  </Box>
}

// Opened from a sticker bubble: the main process hashes the sticker and looks its set up while the sheet shows.
export function showStickerPackSheet(accountUid: string, chatId: string, messageId: string, version: string, target: StickerSheetTarget | null): void {
  void window.morse.openStickerPack(accountUid, chatId, messageId, version).catch(() => {})
  controller.showLayer(close => <StickerPackSheet accountUid={accountUid} target={target} close={close} />, { onClose: () => { void window.morse.closeStickerPack(accountUid).catch(() => {}) } })
}

// B208: opened from the sticker panel (a set on its strip, or a sticker's «스티커팩 보기»).
export function showStickerPackSheetById(accountUid: string, setId: string, target: StickerSheetTarget | null): void {
  void window.morse.openStickerPackById(accountUid, setId).catch(() => {})
  controller.showLayer(close => <StickerPackSheet accountUid={accountUid} target={target} close={close} />, { onClose: () => { void window.morse.closeStickerPack(accountUid).catch(() => {}) } })
}
