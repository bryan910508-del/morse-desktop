import { useEffect, useMemo, useState } from 'react'
import { List, Users, X } from 'lucide-react'
import { shownPins, type PinnedMessagesSnapshot } from '../../../shared/pinned-messages'
import { dialogById, useDesktop } from '../app/store'
import { canPinForAll } from '../../../shared/pin-permission'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Box, confirmBox } from '../ui/layers'
import { tr } from '../../../shared/i18n'
import { hidePinHere, pinsHiddenHere } from './pins-hidden-here'

// iOS BookmarkBar / Telegram HistoryView pinned bar: the current pinned message with its kind
// ("고정" or "모두에게 고정") and position; a click jumps to it and moves on to the next pin. B543: once there, the history
// shows it again however often it is clicked (`onJumped`, tdesktop pinned bar → showPeerHistory, history_widget.cpp:9735-9748).
// #100: pins hidden on this device only (pins-hidden-here.ts).

// 다-16: a pin that is everyone's, taken away by someone who may, goes for everyone — said where it is asked.
const unpinQuestion = (everyone: boolean): string => tr('이 메시지의 고정을 해제할까요?') + (everyone ? ' ' + tr('모두에게 고정한 메시지입니다. 해제하면 모두에게서 고정이 풀립니다.') : '')
export function PinnedBar({ accountUid, chatId, onJumped }: { accountUid: string; chatId: string; onJumped?(messageId: string): void }) {
  const pinned = useDesktop(snapshot => snapshot?.pinnedMessages?.chatId === chatId ? snapshot.pinnedMessages : null)
  const room = useDesktop(snapshot => dialogById(snapshot, chatId))
  const canPinAll = canPinForAll(room, accountUid)
  const [hiddenVersion, setHiddenVersion] = useState(0)
  const hidden = useMemo(() => pinsHiddenHere(accountUid, chatId), [accountUid, chatId, hiddenVersion])
  const items = useMemo(() => shownPins(pinned, chatId).filter(item => !hidden.has(item.id)), [pinned, chatId, hidden])
  const [index, setIndex] = useState(0)
  useEffect(() => { if (index >= items.length) setIndex(Math.max(0, items.length - 1)) }, [index, items.length])
  if (!items.length) return null
  const position = index % items.length, current = items[position]!
  const open = (): void => {
    if (current.status === 'ready') void window.morse.jumpPinned(accountUid, chatId, current.id).then(() => onJumped?.(current.id), reason => controller.toast(errorText(reason, tr('고정된 메시지로 이동하지 못했습니다.')), 'error'))
    setIndex((position + 1) % items.length)
  }
  // P2 gaps-4 #1: with one pin, tdesktop's ✕ at the bar's right end unpins it, asking first (history_widget.cpp:9906-9922 ·
  // :10656-10672; window_peer_menu.cpp:4106-4124) — the message menu's own unpin (togglePin). Several pins: none here.
  const unpin = async (): Promise<void> => {
    const target = current
    if (!await confirmBox({ title: tr('고정 해제'), text: unpinQuestion(target.forAll && canPinAll), confirm: tr('고정 해제') })) return
    await togglePin(accountUid, chatId, target.id, pinned, canPinAll)
  }
  // #100: without the right to unpin it for everyone, the ✕ hides it here only.
  const hideHere = current.forAll && !current.forMe && !canPinAll
  const hide = (): void => {
    hidePinHere(accountUid, chatId, current.id); setHiddenVersion(value => value + 1)
    controller.toast(tr('고정 메시지를 이 기기에서 숨겼어요. 새로 고정되면 다시 보여요.'))
  }
  return <div className="pinned-bar-row">
  <button type="button" className="pinned-bar" onClick={open} aria-label={tr('고정된 메시지로 이동')}>
    <span className="pinned-bar-line" aria-hidden="true" />
    <span className="pinned-bar-text">
      <span className="pinned-bar-label">{current.forAll ? <><Users size={12} />{tr('모두에게 고정')}</> : tr('고정', [], 'label')}{items.length > 1 && <small>{position + 1}/{items.length}</small>}</span>
      <span className="pinned-bar-preview ellipsis">{current.status === 'loading' ? '\u00a0' : current.preview || tr('메시지')}</span>
    </span>
  </button>
  {items.length === 1 && <button type="button" className="icon-button small pinned-bar-close" aria-label={hideHere ? tr('고정 메시지 숨기기') : tr('고정 해제')} title={hideHere ? tr('고정 메시지 숨기기') : tr('고정 해제')} onClick={() => { if (hideHere) hide(); else void unpin() }}><X size={18} /></button>}
  {/* P2 gaps-4 #1: with several, tdesktop's «all pinned» (history_widget.cpp:9906-9922 → openSection). */}
  {items.length > 1 && <button type="button" className="icon-button small pinned-bar-close" aria-label={tr('고정된 메시지 모두 보기')} title={tr('고정된 메시지 모두 보기')}
    onClick={() => controller.showLayer(close => <PinnedListBox accountUid={accountUid} chatId={chatId} onJumped={onJumped} close={close} />)}><List size={18} /></button>}
  </div>
}

// tdesktop's pinned section (history_view_pinned_section.cpp) as a box: the chat's pins, a press going to one as the bar
// does, its ✕ unpinning it after asking, as the bar's own ✕ does. It follows the pins as they change.
function PinnedListBox({ accountUid, chatId, onJumped, close }: { accountUid: string; chatId: string; onJumped?(messageId: string): void; close(): void }) {
  const pinned = useDesktop(snapshot => snapshot?.pinnedMessages?.chatId === chatId ? snapshot.pinnedMessages : null)
  const room = useDesktop(snapshot => dialogById(snapshot, chatId))
  const canPinAll = canPinForAll(room, accountUid)
  const items = useMemo(() => shownPins(pinned, chatId), [pinned, chatId])
  useEffect(() => { if (!items.length) close() }, [items.length])
  const go = (item: typeof items[number]): void => {
    if (item.status !== 'ready') return
    close()
    void window.morse.jumpPinned(accountUid, chatId, item.id).then(() => onJumped?.(item.id), reason => controller.toast(errorText(reason, tr('고정된 메시지로 이동하지 못했습니다.')), 'error'))
  }
  // P2 gaps-15 ★8 (history_view_pinned_section.cpp:219-226 · :509-513 → UnpinAllMessages, window_peer_menu.cpp:4233-4270): «모두 고정 해제»,
  // asked once — each pin this account may take away, as each row's ✕; one kept for everyone it cannot unpin is left.
  const unpinnable = items.filter(item => item.forMe || canPinAll)
  const unpinAll = async (): Promise<void> => {
    if (!await confirmBox({ title: tr('모두 고정 해제'), text: tr('고정된 메시지를 모두 해제할까요?'), confirm: tr('모두 고정 해제') })) return
    for (const item of unpinnable) await togglePin(accountUid, chatId, item.id, pinned, canPinAll)
  }
  const unpin = async (item: typeof items[number]): Promise<void> => {
    if (!await confirmBox({ title: tr('고정 해제'), text: unpinQuestion(item.forAll && canPinAll), confirm: tr('고정 해제') })) return
    await togglePin(accountUid, chatId, item.id, pinned, canPinAll)
  }
  return <Box title={tr('고정된 메시지')} width={400} onClose={close} buttons={<>
    {unpinnable.length > 0 && <button className="button flat" onClick={() => { void unpinAll() }}>{tr('모두 고정 해제')}</button>}
    <button className="button flat" onClick={close}>{tr('닫기')}</button></>}>
    <div className="peer-list">{items.map(item => <div key={item.id} className="pinned-list-row">
      <button type="button" className="pinned-list-open" disabled={item.status !== 'ready'} onClick={() => go(item)}>
        <span className="pinned-bar-label">{item.forAll ? <><Users size={12} />{tr('모두에게 고정')}</> : tr('고정', [], 'label')}</span>
        <span className="pinned-bar-preview ellipsis">{item.status === 'loading' ? '\u00a0' : item.preview || tr('메시지')}</span>
      </button>
      {(item.forMe || canPinAll) && <button type="button" className="icon-button small" aria-label={tr('고정 해제')} title={tr('고정 해제')} onClick={() => { void unpin(item) }}><X size={16} /></button>}
    </div>)}</div>
  </Box>
}

function PinTypeBox({ accountUid, chatId, messageId, canPinAll, close }: { accountUid: string; chatId: string; messageId: string; canPinAll: boolean; close(): void }) {
  const pin = (scope: 'me' | 'all'): void => {
    close()
    void trackWrite(window.morse.pinMessage(accountUid, { chatId, messageId, scope, pin: true })).catch(reason => controller.toast(errorText(reason, tr('메시지를 고정하지 못했습니다.')), 'error'))
  }
  return <Box title={tr('메시지 고정')} width={360} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('취소')}</button>}>
    <p className="box-text">{tr('모두에게 고정하면 상대방 채팅방에도 동일하게 표시됩니다.')} {tr('나에게만 고정하면 이 컴퓨터에만 표시됩니다.')}</p>
    <div className="pin-type-actions">
      <button type="button" className="button secondary block" onClick={() => pin('me')}>{tr('나에게만 고정')}</button>
      {canPinAll && <button type="button" className="button primary block" onClick={() => pin('all')}>{tr('모두에게 고정')}</button>}
    </div>
  </Box>
}

function PinLimitBox({ limit, close }: { limit: number; close(): void }) {
  return <Box title={tr('메시지 고정')} width={360} onClose={close} buttons={<button className="button flat" onClick={close}>{tr('확인')}</button>}>
    <p className="box-text">{tr('메시지는 최대 {0}개까지 고정할 수 있어요.', [limit])}</p>
  </Box>
}

// ChatRoomView.handleBookmarkFromMenu: a pinned message is unpinned (both kinds); otherwise the
// limit is checked, then the user chooses "나에게만 고정" or "모두에게 고정".
// #100: canPinAll — whether this account pins and unpins for everyone here (shared/pin-permission.ts).
export async function togglePin(accountUid: string, chatId: string, messageId: string, pinned: PinnedMessagesSnapshot | null, canPinAll = true): Promise<void> {
  const item = pinned?.chatId === chatId ? pinned.items.find(entry => entry.id === messageId) : undefined
  if (item) {
    try {
      if (item.forMe) await trackWrite(window.morse.pinMessage(accountUid, { chatId, messageId, scope: 'me', pin: false }))
      if (item.forAll && canPinAll) await trackWrite(window.morse.pinMessage(accountUid, { chatId, messageId, scope: 'all', pin: false }))
    } catch (reason) { controller.toast(errorText(reason, tr('고정을 해제하지 못했습니다.')), 'error') }
    return
  }
  const limit = pinned?.limit ?? 3, count = pinned?.items.filter(entry => entry.status !== 'unavailable').length ?? 0
  if (count >= limit) { controller.showLayer(close => <PinLimitBox limit={limit} close={close} />); return }
  controller.showLayer(close => <PinTypeBox accountUid={accountUid} chatId={chatId} messageId={messageId} canPinAll={canPinAll} close={close} />)
}
