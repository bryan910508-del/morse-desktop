import { BellOff, Layers, Send, Star, StarOff, Trash2 } from 'lucide-react'
import type { StickerItem } from '../../../shared/stickers'
import type { StickerPack, StickerPackItem } from '../../../shared/sticker-packs'
import type { MenuEntry } from '../ui/popup-menu'
import { confirmBox } from '../ui/layers'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { tr } from '../../../shared/i18n'
import { showStickerPackSheetById as openStickerPackSheet } from './sticker-pack-sheet'
import type { StickerSheetTarget } from './sticker-sheet-target'

// B208: the sticker menus of tdesktop's panel and set box, shared by the entity panel and the set sheet.
// Review 11:4x S1: where the send can go silently, «무음 전송» follows «보내기» — tdesktop's panel menu is FillSendMenu
// (stickers_list_widget.cpp:2741-2746), whose «Send without sound» (menu/menu_send.cpp:747-752) sends with silent set.
// Without `sendSilent` the line is not there (the panel's `silent` off).
const failed = (reason: unknown): void => controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error')

// Kept among the favourites. #865: the oldest one that left for it is told, as on the phones.
export function tellFavourite(full: number | null, words = tr('즐겨찾기에 저장했어요')): void {
  controller.toast(full ? tr('즐겨찾기는 최대 {0}개예요. 가장 오래된 것이 빠졌어요.', [full]) : words)
}

// A favourite (this device's library): send it, or take it out (StickersListWidget::fillContextMenu,
// stickers_list_widget.cpp:2618-2705 — «Send», «Remove from Favorites»).
export function favouriteStickerMenu(accountUid: string, item: StickerItem, send: () => void, sendSilent?: () => void): MenuEntry[] {
  return [
    { label: tr('보내기'), icon: <Send size={18} />, onSelect: send },
    sendSilent && { label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: sendSilent },
    { label: tr('즐겨찾기에서 삭제'), icon: <StarOff size={18} />, danger: true, onSelect: () => { void window.morse.removeSticker(accountUid, item.id).catch(failed) } }
  ]
}

// B210: a recent sticker — send it, keep it in the favourites, or take it out of Recents (the same menu on the Recents
// section, stickers_list_widget.cpp:2675-2682 and :2690 «Remove from Recent» → Api::ToggleRecentSticker).
export function recentStickerMenu(accountUid: string, item: StickerItem, send: () => void, faved: boolean, sendSilent?: () => void): MenuEntry[] {
  return [
    { label: tr('보내기'), icon: <Send size={18} />, onSelect: send },
    sendSilent && { label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: sendSilent },
    !faved && { label: tr('즐겨찾기에 추가'), icon: <Star size={18} />, onSelect: () => { void window.morse.faveSticker(accountUid, item.id).then(full => tellFavourite(full)).catch(failed) } },
    { label: tr('최근에서 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void window.morse.removeRecentSticker(accountUid, item.id).catch(failed) } }
  ]
}

// A set's sticker: send it, keep it in the favourites, open its set, and — in a set this account made — take it out
// (the same menu, :2675-2688; the own set's «Delete», sticker_set_box.cpp:1903-1929).
export function packStickerMenu(accountUid: string, pack: StickerPack, item: StickerPackItem, send: (() => void) | null, openSet: boolean, sendSilent?: () => void, place: StickerSheetTarget | null = null): MenuEntry[] {
  return [
    send && { label: tr('보내기'), icon: <Send size={18} />, onSelect: send },
    send && sendSilent && { label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: sendSilent },
    { label: tr('즐겨찾기에 추가'), icon: <Star size={18} />, onSelect: () => { void window.morse.savePackSticker(accountUid, pack.id, item.id).then(full => tellFavourite(full)).catch(failed) } },
    openSet && { label: tr('스티커팩 보기'), icon: <Layers size={18} />, onSelect: () => openStickerPackSheet(accountUid, pack.id, place) },
    pack.ownerUid === accountUid && { label: tr('스티커팩에서 빼기'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removeFromPack(accountUid, pack, item) } }
  ]
}

// P2 gaps-22 ★4 (StickersListWidget::removeSet → MakeConfirmRemoveSetBox, stickers_list_widget.cpp:4062-4071 · :4130-4188): a set
// someone else made leaves the panel only once asked, by its name.
async function removePack(accountUid: string, pack: StickerPack): Promise<void> {
  if (!await confirmBox({ text: tr('«{0}» 스티커팩을 제거할까요?', [pack.title]), confirm: tr('제거'), danger: true })) return
  try { await window.morse.uninstallStickerPack(accountUid, pack.id); controller.toast(tr('스티커팩을 제거했습니다.')) } catch (reason) { failed(reason) }
}

// A set on the panel's strip: open it, and delete it when this account made it or remove it otherwise
// (FillStickerSetContextMenu, stickers_list_widget.cpp:2723; «Delete pack», sticker_set_box.cpp:936-980).
// place: where the panel sends (review 12:5x), so the set's sheet sends there too.
export function stickerSetMenu(accountUid: string, pack: StickerPack, place: StickerSheetTarget | null = null): MenuEntry[] {
  return [
    { label: tr('스티커팩 보기'), icon: <Layers size={18} />, onSelect: () => openStickerPackSheet(accountUid, pack.id, place) },
    pack.ownerUid === accountUid
      ? { label: tr('스티커팩 삭제'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void deletePack(accountUid, pack) } }
      : { label: tr('스티커팩 제거'), icon: <Trash2 size={18} />, danger: true, onSelect: () => { void removePack(accountUid, pack) } }
  ]
}

export async function removeFromPack(accountUid: string, pack: StickerPack, item: StickerPackItem): Promise<boolean> {
  if (!await confirmBox({ title: tr('스티커팩에서 빼기'), text: tr('«{0}»에서 이 스티커를 뺄까요? 이 스티커팩을 추가한 모든 사람에게서 빠져요.', [pack.title]), confirm: tr('빼기'), danger: true })) return false
  try { await window.morse.removeFromStickerPack(accountUid, pack.id, item.id); controller.toast(tr('스티커팩에서 뺐어요')); return true }
  catch (reason) { failed(reason); return false }
}

export async function deletePack(accountUid: string, pack: StickerPack): Promise<boolean> {
  if (!await confirmBox({ title: tr('스티커팩 삭제'), text: tr('«{0}»을(를) 삭제할까요? 이 스티커팩을 추가한 모든 사람에게서도 사라지고, 되돌릴 수 없어요.', [pack.title]), confirm: tr('삭제'), danger: true })) return false
  try { await window.morse.deleteStickerPack(accountUid, pack.id); controller.toast(tr('스티커팩을 삭제했어요')); return true }
  catch (reason) { failed(reason); return false }
}
