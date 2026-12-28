import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import type { DialogSummary } from '../../../shared/model'
import { peerBarKind, peerBarWorthAsking, type PeerBarFacts } from '../../../shared/peer-bar'
import { onceBlocked, setBlocked, useBlockedUids } from '../app/blocked-users'
import { trackWrite } from '../app/drafts'
import { errorText } from '../app/format'
import { desktop, useDesktop } from '../app/store'
import { controller, ui } from '../app/ui'
import { BlockChoiceButtons, blockedText, widerBlockOn, type BlockChoice } from '../boxes/block-box'
import { Switch } from '../ui/controls'
import { Box } from '../ui/layers'
import { tr } from '../../../shared/i18n'

// B52 (Telegram R-64): the bar over a 1:1 a stranger opened — «차단 · 연락처 추가 · ×» (shared/peer-bar.ts).
export function PeerBar({ accountUid, dialog }: { accountUid: string; dialog: DialogSummary }) {
  const peerUid = dialog.kind === 'direct' ? dialog.participantUids.find(uid => uid !== accountUid) ?? null : null
  const contact = useDesktop(state => peerUid && state?.contacts ? state.contacts.items.some(item => item.uid === peerUid) : null)
  // P2 gaps-83 B2 (api_updates.cpp:2250): the list main listens to, as the field reads it — not one read.
  const blockedUids = useBlockedUids(accountUid)
  const [hidden, setHidden] = useState<{ peer: string; value: boolean } | null>(null)
  const [adding, setAdding] = useState(false)
  const [unarchiving, setUnarchiving] = useState(false)
  const facts: PeerBarFacts = { accountUid, chatId: dialog.id, kind: dialog.kind, createdBy: dialog.createdBy, peerUid, peerDeleted: dialog.peerDeleted, contact,
    blocked: blockedUids ? Boolean(peerUid && blockedUids.includes(peerUid)) : null, hidden: hidden && hidden.peer === peerUid ? hidden.value : null,
    autoArchived: dialog.autoArchived === true }
  const worth = peerBarWorthAsking(facts)
  // The setting is read once per person and chat opened; a failed read leaves the bar out rather than guessing.
  useEffect(() => {
    if (!peerUid || !worth || hidden?.peer === peerUid) return
    let alive = true
    void window.morse.peerBarHidden(accountUid, peerUid).then(value => { if (alive) setHidden({ peer: peerUid, value }) }).catch(() => {})
    return () => { alive = false }
  }, [accountUid, peerUid, worth])
  const kind = peerBarKind(facts)
  if (!peerUid || kind === 'none') return null
  const name = dialog.title
  async function add(): Promise<void> {
    if (adding) return
    setAdding(true)
    try {
      const result = await trackWrite(window.morse.addChatContact(accountUid, { id: crypto.randomUUID(), chatId: dialog.id, uid: peerUid! }))
      controller.toast(result.outcome === 'added' ? tr('{0}님을 연락처에 추가했습니다.', [name]) : result.outcome === 'exists' ? tr('이미 연락처에 있습니다.') : result.message, result.outcome === 'rejected' ? 'error' : 'default')
    } catch (reason) { controller.toast(errorText(reason, tr('연락처에 추가하지 못했습니다.')), 'error') }
    finally { setAdding(false) }
  }
  function close(): void {
    setHidden({ peer: peerUid!, value: true })
    void trackWrite(window.morse.hidePeerBar(accountUid, peerUid!)).catch(reason => controller.toast(errorText(reason, tr('설정을 저장하지 못했습니다.')), 'error'))
  }
  // #172 (contracts/archive-unknown.md §4): a chat the server archived and muted — tdesktop's UnarchiveOrBlock bar
  // (history_view_contact_status.cpp:809-810); «보관 해제» is out of the archive and the notifications back on in one write
  // (:943-956 ToggleHistoryArchived + resetToDefault).
  async function unarchive(): Promise<void> {
    if (unarchiving) return
    setUnarchiving(true)
    try { await trackWrite(window.morse.setChatFlags(accountUid, dialog.id, { archived: false, muted: false })) }
    catch (reason) { controller.toast(errorText(reason, tr('보관을 풀지 못했습니다.')), 'error') }
    finally { setUnarchiving(false) }
  }
  if (kind === 'unarchive') return <div className="peer-bar" role="region" aria-label={tr('연락처에 없는 사용자')}>
    <button type="button" className="peer-bar-action" disabled={unarchiving} onClick={() => { void unarchive() }}>{tr('보관 해제')}</button>
    <button type="button" className="peer-bar-action danger" onClick={() => { void showPeerBlockBox(accountUid, dialog, peerUid!) }}>{tr('차단')}</button>
  </div>
  return <div className="peer-bar" role="region" aria-label={tr('연락처에 없는 사용자')}>
    <button type="button" className="peer-bar-action danger" onClick={() => { void showPeerBlockBox(accountUid, dialog, peerUid!) }}>{tr('차단')}</button>
    <button type="button" className="peer-bar-action" disabled={adding} onClick={() => { void add() }}>{tr('연락처 추가')}</button>
    <button type="button" className="icon-button small peer-bar-close" aria-label={tr('닫기')} onClick={close}><X size={18} /></button>
  </div>
}

// #787: the block first, then the report and the deletion, each by itself (window_peer_menu.cpp:2812-2820): a report that did not get through leaves the
// person blocked all the same, and what failed is said. Only a block that failed ends it, with the box still open.
// #1075: once blocked the box and the chat go; neither waits for the report's answer.
export async function blockStranger(accountUid: string, dialog: DialogSummary, peerUid: string, { report, remove, wider = false, blocked }: { report: boolean; remove: boolean; wider?: boolean; blocked?: () => void }): Promise<void> {
  const answer = setBlocked(accountUid, { uid: peerUid, userId: '', displayName: dialog.title }, true, wider)
  await onceBlocked(accountUid, peerUid, answer)
  blocked?.()
  const refused = (work: Promise<unknown>, words: string): Promise<string> => trackWrite(work).then(() => '', reason => errorText(reason, words))
  const reporting = report ? refused(window.morse.report(accountUid, { target: { type: 'user', targetId: peerUid }, category: 'spam', extra: '' }), tr('신고 실패: 다시 시도해 주세요.')) : null
  let removing: Promise<string> | null = null
  if (remove) {
    // The block may have taken a while: only this chat is closed, not the one opened since.
    if (ui().chatId === dialog.id) controller.closeChat()
    removing = refused(window.morse.deleteChat(accountUid, dialog.id, false), tr('대화를 삭제하지 못했습니다.'))
  }
  const [{ limited }, reportFailed, removeFailed] = await Promise.all([answer.catch(() => ({ limited: false })), reporting, removing])
  const reported = reportFailed === '', failed = [reportFailed, removeFailed].filter(Boolean)
  controller.toast([reported && !limited ? tr('신고하고 차단했습니다.') : blockedText(limited), ...(reported && limited ? [tr('신고가 접수됐어요')] : []), ...failed].join('\n'), failed.length ? 'error' : 'default')
}

// Telegram's block box from that bar: block, with «report spam» and «delete this chat». Review 12-07 14:4x: «report spam» starts
// off — tdesktop offers it only where the server marked a spam candidate (window_peer_menu.cpp:2729-2731), and Morse has no
// such signal, so a report goes only when the person turns it on.
function PeerBlockBox({ accountUid, dialog, peerUid, wide, close }: { accountUid: string; dialog: DialogSummary; peerUid: string; wide: boolean; close(): void }) {
  const [report, setReport] = useState(false), [remove, setRemove] = useState(true), [busy, setBusy] = useState(false)
  async function confirm(choice: BlockChoice): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      await blockStranger(accountUid, dialog, peerUid, { report, remove, wider: choice === 'wider', blocked: close })
    } catch (reason) { controller.toast(errorText(reason, tr('차단하지 못했습니다.')), 'error'); setBusy(false) }
  }
  return <Box title={wide ? tr('{0}님을 차단할까요?', [dialog.title]) : tr('사용자 차단')} width={380} className={wide ? 'stacked-buttons' : undefined} onClose={busy ? undefined : close} buttons={wide ? <BlockChoiceButtons busy={busy} choose={choice => { void confirm(choice) }} cancel={close} /> : <>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat danger" disabled={busy} data-autofocus onClick={() => { void confirm('one') }}>{tr('차단')}</button>
  </>}>
    {!wide && <p className="box-text">{tr('{0}님을 차단할까요? 설정 → 개인 계정 및 보안 → 차단된 사용자에서 언제든 해제할 수 있어요.', [dialog.title])}</p>}
    <label className="settings-toggle"><span className="settings-toggle-text"><span>{tr('스팸으로 신고')}</span></span>
      <Switch label={tr('스팸으로 신고')} checked={report} disabled={busy} onChange={setReport} /></label>
    <label className="settings-toggle"><span className="settings-toggle-text"><span>{tr('이 대화 삭제')}</span><small>{tr('내 모든 기기에서 지워지고, 되돌릴 수 없어요.')}</small></span>
      <Switch label={tr('이 대화 삭제')} checked={remove} disabled={busy} onChange={setRemove} /></label>
  </Box>
}
let opening = false
export async function showPeerBlockBox(accountUid: string, dialog: DialogSummary, peerUid: string): Promise<void> {
  if (opening) return
  opening = true
  try { const active = desktop.value?.activeAccountUid, wide = await widerBlockOn(accountUid); if (desktop.value?.activeAccountUid === active) controller.showLayer(close => <PeerBlockBox accountUid={accountUid} dialog={dialog} peerUid={peerUid} wide={wide} close={close} />) }
  finally { opening = false }
}
