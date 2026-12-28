import { stickerPanelTurned } from './sticker-playback'
import { useEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { Plus, Star } from 'lucide-react'
import emojis from './emoji-data.json'
import { recentStickerRow, type StickerItem } from '../../../shared/stickers'
import type { StickerPack } from '../../../shared/sticker-packs'
import { StickerPackItemView } from './sticker-pack-sheet'
import { StickerVideo } from './sticker-video'
import { initials } from '../app/format'
import { useDesktop } from '../app/store'
import { useShortcut } from '../app/shortcuts'
import { popupMenu, pointFor, type MenuEntry } from '../ui/popup-menu'
import { showStickerEditor } from './sticker-editor'
import type { StickerSheetTarget } from './sticker-sheet-target'
import { favouriteStickerMenu, packStickerMenu, recentStickerMenu, stickerSetMenu } from './sticker-actions'
import { readRecentEmoji, recentEmojiShown, recordRecentEmoji } from './recent-emoji'
import { useEmojiKeywordTables } from './emoji-suggest'
import { emojiPanelSearch, emojiSearchBack } from '../../../shared/emoji-keywords'
import { allTonesHand, allTonesKey, emojiHoldMs, emojiPress, groupEmoji, readEmojiVariants, saveAllEmojiVariants, saveEmojiVariant, shownEmoji } from './emoji-variants'

// #70: the cells, once — an emoji and its tones together (emoji-variants.ts).
const grouped = groupEmoji(emojis as string[])
import { tr } from '../../../shared/i18n'
import { readEntityTab, writeEntityTab, type EntityTab } from './entity-tab'
import { useStickerHold } from './sticker-hold'
import { stickerSearchEmoji, stickersForEmoji } from '../../../shared/sticker-search'

// Telegram's TabbedSelector and iOS MorseEntityKeyboard: emoji to insert, this device's stickers (★) and the
// account's installed sticker sets to send, chosen from a pack strip, with «스티커 만들기» for a new one.
// silent: the room can take a silent send (review 11:4x S1), so the sticker menus offer «무음 전송».
// place: where this panel sends (review 12:5x) — a set's sheet opened from here sends there too.
// focusField: give the message field its caret back when the search closes (#143 contract §2).
// P2 gaps-47 E2 (tabbed_panel.cpp:459-467 · emoji_list_widget.cpp:3470-3484): kept once opened and only hidden while closed, so its
// place and its search stay; `open` turns its away-click and Esc on and off.
export function EntityPanel({ accountUid, place, open = true, onEmoji, onSticker, onPackSticker, onClose, focusField, silent = false }: { accountUid: string; place: StickerSheetTarget; open?: boolean; onEmoji(emoji: string): void; onSticker(sticker: StickerItem, silent?: boolean): void; onPackSticker(setId: string, itemId: string, silent?: boolean): void; onClose(): void; focusField(): void; silent?: boolean }) {
  // P2 gaps-14 ★5 (tabbed_selector.cpp:419-420 · :1399-1401): the tab last used, kept on this device.
  const [tab, setTab] = useState<EntityTab>(() => readEntityTab())
  const choose = (next: EntityTab): void => { setTab(next); writeEntityTab(undefined, next) }
  const search = useEmojiSearch(focusField)
  // B57: read when the panel opens, so the row does not move under the pointer while emoji are being picked.
  const [recent, setRecent] = useState(() => recentEmojiShown(readRecentEmoji()))
  useEffect(() => { if (open) setRecent(recentEmojiShown(readRecentEmoji())) }, [open])
  // Closed, its stickers are held; opened again they go on (sticker-playback.ts).
  useEffect(() => { stickerPanelTurned() }, [open])
  const pick = (emoji: string): void => { recordRecentEmoji(emoji); onEmoji(emoji) }
  const [packId, setPackId] = useState<string | null>(null)
  const stickers = useDesktop(snapshot => snapshot?.stickers ?? null)
  const recentList = useDesktop(snapshot => snapshot?.recentStickers ?? null)
  // tdesktop: the recent row leaves out the favourites and shows 20 (shared/stickers.ts recentStickerRow); drawn again
  // whenever either list changes, so ★ in or out shows at once.
  const recentStickers = useMemo(() => recentList === null ? null : recentStickerRow(recentList, stickers), [recentList, stickers])
  const packs = useDesktop(snapshot => snapshot?.stickerPacks ?? null)
  const pack: StickerPack | null = packId ? packs?.find(known => known.id === packId) ?? null : null
  // P2 gaps-14 #3 (stickers_list_widget.cpp:2515-2517 · :3849-3876): a sticker held shows large; let go, nothing is sent.
  const held = useStickerHold()
  // P2 gaps-14 #2 (stickers_list_widget.cpp:690-712): the sticker tab's search — set stickers with the emoji the words give.
  const found = tab === 'stickers' && search.query.trim() ? stickersForEmoji(packs ?? [], stickerSearchEmoji(search.query, search.results)) : null
  const heldView = (key: string): ReactNode => {
    const kind = key.slice(0, 1), id = key.slice(2)
    if (kind === 's') { const [setId, itemId] = id.split(':'); const set = packs?.find(known => known.id === setId), item = set?.items.find(known => known.id === itemId); return set && item ? <StickerPackItemView pack={set} item={item} /> : null }
    if (kind === 'p') { const item = pack?.items.find(known => known.id === id); return pack && item ? <StickerPackItemView pack={pack} item={item} /> : null }
    const item = (kind === 'f' ? stickers : kind === 'r' ? recentStickers : null)?.find(known => known.id === id)
    return item ? <LibrarySticker item={item} /> : null
  }
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent): void => {
      const target = event.target as HTMLElement
      if (root.current?.contains(target) || target.closest('[data-entity-toggle]') || target.closest('.layer, .popup-menu')) return
      onClose()
    }
    window.addEventListener('pointerdown', away)
    return () => { window.removeEventListener('pointerdown', away) }
  }, [onClose, open])
  // Review 11-30 18:0x ③: Esc by the shortcut stack, so only the top closes — a box above (100) first, then the tone picker
  // (EmojiGrid, 96), then the panel; the chat beneath keeps it (tdesktop gives Escape to the one widget that has it, history_widget.cpp:9254-9259).
  // #143: a search being typed is emptied first (search.clear), then the panel closes.
  useShortcut(95, command => {
    if (!open || command !== 'back') return false
    if (search.clear()) return true
    onClose(); return true
  })
  // B208: every sticker of the panel has its menu, as tdesktop's StickersListWidget::fillContextMenu gives every sticker
  // of every section one (stickers_list_widget.cpp:2618-2705), and each set on the strip has the set's
  // (FillStickerSetContextMenu, :2723). Until 0.241.16 only this device's favourites had one, so a right click on a
  // set's sticker did nothing.
  const menuAt = (event: MouseEvent<HTMLElement>, entries: MenuEntry[]): void => { event.preventDefault(); popupMenu.open(pointFor(event, event.currentTarget), entries) }
  // Closed, it stands as it was last drawn: React passes over the very same elements, so a letter typed in the field beside it does not draw its
  // hundreds of emoji again. Opened, it is drawn as things are now.
  const drawn = useRef<ReactNode>(null)
  if (open || drawn.current === null) drawn.current = <>
    <div className="entity-tabs" role="tablist">
      <button type="button" role="tab" aria-selected={tab === 'emoji'} className={tab === 'emoji' ? 'active' : undefined} onClick={() => choose('emoji')}>{tr('이모지')}</button>
      <button type="button" role="tab" aria-selected={tab === 'stickers'} className={tab === 'stickers' ? 'active' : undefined} onClick={() => { choose('stickers'); search.set('') }}>{tr('스티커')}</button>
    </div>
    {tab === 'emoji' ? <EmojiGrid pick={pick} recent={recent} search={search} />
      : <>
        {/* P2 gaps-14 ★8 (stickers_list_footer.cpp:960-985): a plain wheel scrolls the strip sideways, as the folder tabs do. */}
        <div className="entity-pack-strip" role="tablist" aria-label={tr('스티커팩')}
          onWheel={event => { if (event.deltaX || !event.deltaY) return; event.currentTarget.scrollLeft += event.deltaY }}>
          <button type="button" role="tab" aria-selected={packId === null} className={packId === null ? 'active' : undefined} title={tr('즐겨찾기')} onClick={() => setPackId(null)}><Star size={18} /></button>
          {(packs ?? []).map(known => <button key={known.id} type="button" role="tab" aria-selected={packId === known.id} className={packId === known.id ? 'active' : undefined} title={known.title} onClick={() => setPackId(known.id)}
            onContextMenu={event => menuAt(event, stickerSetMenu(accountUid, known, place))}>
            {known.items[0] ? <StickerPackItemView pack={known} item={known.items[0]} /> : <span>{initials(known.title)}</span>}
          </button>)}
        </div>
        {found ? <div className="entity-stickers" {...held.handlers}>
          <EmojiSearchField search={search} label={tr('스티커 검색')} />
          {found.map(hit => <button key={`${hit.pack.id}/${hit.item.id}`} type="button" className="entity-sticker" data-hold={`s:${hit.pack.id}:${hit.item.id}`} aria-label={stickerName(hit.item.emoji)} title={hit.item.emoji || undefined} onClick={() => onPackSticker(hit.pack.id, hit.item.id)}
            onContextMenu={event => menuAt(event, packStickerMenu(accountUid, hit.pack, hit.item, () => onPackSticker(hit.pack.id, hit.item.id), true, silent ? () => onPackSticker(hit.pack.id, hit.item.id, true) : undefined, place))}>
            <StickerPackItemView pack={hit.pack} item={hit.item} />
          </button>)}
          {!found.length && <p className="entity-empty">{tr('스티커를 찾지 못했어요')}</p>}
        </div> : pack ? <div className="entity-stickers" {...held.handlers}>
          <EmojiSearchField search={search} label={tr('스티커 검색')} />
          {pack.items.map(item => <button key={item.id} type="button" className="entity-sticker" data-hold={`p:${item.id}`} aria-label={stickerName(item.emoji)} title={item.emoji || undefined} onClick={() => onPackSticker(pack.id, item.id)}
            onContextMenu={event => menuAt(event, packStickerMenu(accountUid, pack, item, () => onPackSticker(pack.id, item.id), true, silent ? () => onPackSticker(pack.id, item.id, true) : undefined, place))}>
            <StickerPackItemView pack={pack} item={item} />
          </button>)}
          {!pack.items.length && <p className="entity-empty">{tr('이 스티커팩에는 스티커가 없어요.')}</p>}
        </div> : <div className="entity-stickers" {...held.handlers}>
          <EmojiSearchField search={search} label={tr('스티커 검색')} />
          <button type="button" className="entity-create" onClick={() => showStickerEditor(accountUid, made => { if (made?.kind === 'favourite') onSticker(made.sticker); else if (made) onPackSticker(made.setId, made.itemId) })}><Plus size={22} /><span>{tr('스티커 만들기', [], 'tile')}</span></button>
          {stickers === null ? null : stickers.map(item => <button key={item.id} type="button" className="entity-sticker" data-hold={`f:${item.id}`} aria-label={stickerName()} onClick={() => onSticker(item)}
            onContextMenu={event => menuAt(event, favouriteStickerMenu(accountUid, item, () => onSticker(item), silent ? () => onSticker(item, true) : undefined))}>
            <LibrarySticker item={item} />
          </button>)}
          {/* B210: the server's Recents under the favourites, as tdesktop's sticker panel orders its sections
              (FavedSetId, then RecentSetId — stickers_list_widget.cpp:3395-3420). */}
          {recentStickers !== null && recentStickers.length > 0 && <>
            <div className="entity-section-label">{tr('최근 사용')}</div>
            {recentStickers.map(item => <button key={`recent-${item.id}`} type="button" className="entity-sticker" data-hold={`r:${item.id}`} aria-label={stickerName()} onClick={() => onSticker(item)}
              onContextMenu={event => menuAt(event, recentStickerMenu(accountUid, item, () => onSticker(item), Boolean(stickers?.some(known => known.id === item.id)), silent ? () => onSticker(item, true) : undefined))}>
              <LibrarySticker item={item} />
            </button>)}
          </>}
          {stickers !== null && !stickers.length && !recentStickers?.length && <p className="entity-empty">{packs?.length ? tr('채팅에서 스티커를 눌러 스티커팩을 추가해 보세요.') : tr('사진으로 첫 스티커를 만들어 보세요.')}</p>}
        </div>}
      </>}
    {held.preview && <div className="sticker-hold-preview" aria-hidden="true"><div className="sticker-hold-preview-item">{heldView(held.preview)}</div></div>}
  </>
  return <div ref={root} className={`entity-panel${open ? '' : ' closed'}`} inert={!open} aria-hidden={!open} role="dialog" aria-label={tr('이모지와 스티커')}>{drawn.current}</div>
}

// A click outside the panel (not on its toggle, a menu or a box) or Esc closes it — Esc by the shortcut stack at 95, so the
// comments pane beneath (channel-section.tsx, 90) stays and a box above (100) closes first (review 11-30 18:0x ③).
// first: what Esc does before it closes (#143: empty the search field); true when it did something.
// inBox: the panel of a box (#609, a post) — a click elsewhere in that box closes it, and its Esc goes before the box's own.
const inBoxLevel = 10
function useAwayClose(root: RefObject<HTMLDivElement | null>, onClose: () => void, inBox: boolean, first: () => boolean = () => false): void {
  useEffect(() => {
    const away = (event: PointerEvent): void => {
      const target = event.target as HTMLElement
      if (root.current?.contains(target) || target.closest('[data-entity-toggle]') || target.closest('.popup-menu')) return
      const box = target.closest('.layer')
      if (box && box !== root.current?.closest('.layer')) return
      onClose()
    }
    window.addEventListener('pointerdown', away)
    return () => { window.removeEventListener('pointerdown', away) }
  }, [root, onClose])
  useShortcut(inBox ? 95 + inBoxLevel : 95, command => {
    if (command !== 'back') return false
    if (first()) return true
    onClose(); return true
  })
}

// #143 (review 12-01 14:2x queue ①): the search field on top of the emoji, as tdesktop's emoji list has it
// (EmojiListWidget::setupSearch, emoji_list_widget.cpp:637-651; the field's placeholder «Search», ui/controls/
// tabbed_search.cpp:295): what is typed finds emoji by their CLDR keywords in the app's language and English
// (shared/emoji-keywords.ts emojiPanelSearch, the strip's tables), every word that starts with it; empty, the panel is as
// before; nothing found says so (lng_emoji_nothing_found, emoji_list_widget.cpp:3958). Esc empties the field before it
// closes the panel. The field is not focused by itself: the message field keeps the caret, as in tdesktop.
// The three apps' contract (contracts/emoji-panel-search.md, review 12-02 15:0x ①): results null — nothing typed, or the
// tables not read yet or not at all — is the panel as it is (§2, §4); Esc while searching (typed, or the field focused)
// empties the field, leaves it and gives the message field its caret (focusField), and only then closes the panel (§2,
// emojiSearchBack); the sticker tab empties it.
interface EmojiSearch { query: string; set(value: string): void; clear(): boolean; results: string[] | null; field: RefObject<HTMLInputElement | null>; focused(value: boolean): void }
export function useEmojiSearch(focusField: () => void): EmojiSearch {
  const tables = useEmojiKeywordTables()
  const [query, set] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const state = useRef({ query: '', focused: false }); state.current.query = query
  const results = useMemo(() => emojiPanelSearch(tables ?? [], query), [tables, query])
  return { query, set, results, field, focused: value => { state.current.focused = value },
    clear: () => {
      if (emojiSearchBack(state.current.query, state.current.focused) !== 'search') return false
      set(''); field.current?.blur(); focusField(); return true
    } }
}
export function EmojiSearchField({ search, label = tr('이모지 검색') }: { search: EmojiSearch; label?: string }) {
  return <input ref={search.field} className="entity-emoji-search" type="search" value={search.query} placeholder={tr('검색')} aria-label={label} spellCheck={false}
    onFocus={() => search.focused(true)} onBlur={() => search.focused(false)} onChange={event => search.set(event.currentTarget.value)} />
}
function EmojiSearchResults({ results, pick }: { results: string[]; pick(emoji: string): void }) {
  if (!results.length) return <div className="entity-emoji-label entity-emoji-empty">{tr('이모지를 찾지 못했어요')}</div>
  return <>{results.map(emoji => <button key={`found-${emoji}`} type="button" onClick={() => pick(emoji)}>{emoji}</button>)}</>
}

// Review 12-02 15:3x ③ (P3, observed with 463557ba): the emoji half, one widget for the chat's panel and a comment's —
// tdesktop's comment field opens the same TabbedSelector as a chat (history_view_compose_controls.cpp:1259-1261), whose one
// EmojiListWidget groups the tones and keeps the picker, the held press and the colour-all button. Until then a comment's
// panel drew every tone as a cell of its own. The open picker takes «back» above the panels' 95, so Esc closes it first.
// #143: the search field on top of both panels' grid; while it has results they stand in for the grid (a found emoji
// with tones goes in the tone kept for it).
function EmojiGrid({ pick, recent, search, inBox = false }: { pick(emoji: string): void; recent: string[]; search: EmojiSearch; inBox?: boolean }) {
  // #70 (tdesktop showPicker / colorChosen, emoji_list_widget.cpp:3083-3110 · :3316-3335): the tone kept for each emoji,
  // and the picker open over one cell — from a press or a right click — the cells with tones marked in their corner.
  // all: the picker of the «기본 피부색» button, whose tone is every emoji's (review 12-02 15:0x ③).
  const [variants, setVariants] = useState(readEmojiVariants)
  const [picker, setPicker] = useState<{ base: string; left: number; top: number; all?: boolean } | null>(null)
  // Bundle 0315 security pass P3: typed words put the results in the grid's place — an open tone picker closes with it.
  useEffect(() => { setPicker(null) }, [search.query])
  const emojiBox = useRef<HTMLDivElement>(null)
  const openPicker = (base: string, cell: HTMLElement, all = false): void => {
    const box = emojiBox.current?.getBoundingClientRect(), at = cell.getBoundingClientRect()
    setPicker({ base, all, left: box ? Math.max(4, Math.min(at.left - box.left, box.width - 6 * 40 - 12)) : 0, top: box ? at.bottom - box.top + (emojiBox.current?.scrollTop ?? 0) : 0 })
  }
  // Review 12-02 15:0x ③ (#70 P3): a press opens the picker as tdesktop's (mousePressEvent, emoji_list_widget.cpp:2867-2877) —
  // at once while no tone was chosen for that emoji, after a press held emojiHoldMs once one was (emojiPress); the click that
  // ends such a press inserts nothing. A release over a tone picks it, on the cell it closes a held one (mouseReleaseEvent
  // :2891-2902). The one timer is cleared on release, on leaving the cell and when the panel goes.
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; held: boolean; swallow: boolean }>({ held: false, swallow: false })
  const endHold = (): void => { clearTimeout(hold.current.timer); hold.current.timer = undefined }
  useEffect(() => () => { clearTimeout(hold.current.timer) }, [])
  const press = (base: string, event: ReactPointerEvent<HTMLButtonElement>): void => {
    endHold(); hold.current.swallow = false; hold.current.held = false
    if (event.button !== 0) return
    const cell = event.currentTarget
    const how = emojiPress(variants, base, grouped)
    if (how === 'picker') { hold.current.swallow = true; openPicker(base, cell) }
    else if (how === 'hold') hold.current.timer = setTimeout(() => { hold.current.timer = undefined; hold.current.swallow = true; hold.current.held = true; openPicker(base, cell) }, emojiHoldMs)
  }
  const release = (): void => { endHold(); if (hold.current.held) { hold.current.held = false; setPicker(null) } }
  const choose = (at: { base: string; all?: boolean }, variant: string): void => {
    hold.current.held = false; setPicker(null)
    if (at.all) { setVariants(saveAllEmojiVariants(variants, variant, grouped)); return }
    setVariants(saveEmojiVariant(variants, at.base, variant, grouped)); pick(variant)
  }
  const pickerOpen = useRef(false); pickerOpen.current = picker !== null
  useShortcut(inBox ? 96 + inBoxLevel : 96, command => {
    if (command !== 'back' || !pickerOpen.current || emojiBox.current?.closest('.entity-panel.closed')) return false
    setPicker(null); return true
  })
  return <div ref={emojiBox} className="entity-emoji" onScroll={() => setPicker(null)}>
    <EmojiSearchField search={search} />
    {search.results ? <EmojiSearchResults results={search.results} pick={emoji => pick(grouped.variants.has(emoji) ? shownEmoji(emoji, variants, grouped) : emoji)} /> : <>
    <div className="entity-emoji-label">{tr('최근 사용')}</div>
    {recent.map(emoji => <button key={`recent-${emoji}`} type="button" onClick={() => pick(emoji)}>{emoji}</button>)}
    <div className="entity-emoji-label">{tr('이모지')}
      <button type="button" className="entity-emoji-all" aria-haspopup="menu" aria-label={tr('기본 피부색')} title={tr('기본 피부색')} onClick={event => openPicker(allTonesHand, event.currentTarget, true)}>{variants[allTonesKey] || allTonesHand}</button></div>
    {grouped.cells.map(base => { const shown = shownEmoji(base, variants, grouped)
      return <button key={base} type="button" className={grouped.variants.has(base) ? 'toned' : undefined} aria-haspopup={grouped.variants.has(base) ? 'menu' : undefined}
        onPointerDown={event => press(base, event)} onPointerUp={release} onPointerLeave={endHold}
        onClick={() => { if (hold.current.swallow) { hold.current.swallow = false; return } setPicker(null); pick(shown) }}
        onContextMenu={event => { if (grouped.variants.has(base)) { event.preventDefault(); openPicker(base, event.currentTarget) } }}>{shown}</button> })}
    </>}
    {picker && <div className="entity-emoji-picker" role="menu" aria-label={picker.all ? tr('기본 피부색') : tr('피부색')} style={{ left: picker.left, top: picker.top }}>
      {picker.all && <div className="entity-emoji-picker-label">{tr('기본 피부색')}</div>}
      {(grouped.variants.get(picker.base) ?? []).map(variant => <button key={variant} type="button" role="menuitem" className={(picker.all ? variants[allTonesKey] || allTonesHand : shownEmoji(picker.base, variants, grouped)) === variant ? 'active' : undefined}
        onPointerUp={() => { if (hold.current.held) choose(picker, variant) }}
        onClick={() => choose(picker, variant)}>{variant}</button>)}
    </div>}
  </div>
}

// #81 ⓔ: the emoji half of the panel alone, for a field that takes words only — a channel comment, whose server keeps its
// text. tdesktop's comment thread has the same toggle as a chat (history_view_compose_controls.cpp:1259-1261); the recent
// row is the same device's list the chat's panel reads and writes.
export function EmojiPanel({ onEmoji, onClose, focusField, inBox = false }: { onEmoji(emoji: string): void; onClose(): void; focusField(): void; inBox?: boolean }) {
  const [recent] = useState(() => recentEmojiShown(readRecentEmoji()))
  const pick = (emoji: string): void => { recordRecentEmoji(emoji); onEmoji(emoji) }
  const root = useRef<HTMLDivElement>(null)
  const search = useEmojiSearch(focusField)
  useAwayClose(root, onClose, inBox, search.clear)
  return <div ref={root} className="entity-panel" role="dialog" aria-label={tr('이모지')}>
    <EmojiGrid pick={pick} recent={recent} search={search} inBox={inBox} />
  </div>
}

// #898: a sticker is called by the emoji its pack gives it; one kept by itself has none.
export const stickerName = (emoji = ''): string => emoji ? `${tr('스티커')} ${emoji}` : tr('스티커')
function LibrarySticker({ item }: { item: StickerItem }) {
  return item.kind === 'mp4' ? <StickerVideo src={item.url} lazy /> : <img src={item.url} alt={tr('스티커')} draggable={false} loading="lazy" />
}
