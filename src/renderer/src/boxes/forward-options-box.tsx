import { useEffect, useRef, useState } from 'react'
import { Trash2, Type, UserRound, UserRoundX, Users } from 'lucide-react'
import type { ChatMessage } from '../../../shared/model'
import { dropAfterCaptions, dropAfterNames, forwardPreviewRoom, forwardPreviewShown, type ForwardDraftView } from '../../../shared/forward-draft'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Spinner } from '../ui/controls'
import { Box } from '../ui/layers'
import { MessageView, type MessageLayout } from '../history/message'
import { showForwardDraftBox } from './share-box'
import { tr } from '../../../shared/i18n'

// F-forward «검토 정함 4» (Desktop): tdesktop's EditDraftOptions for a forward (history_view_draft_options.cpp) — the
// messages as my copy would go now on top (PreviewWrap::showForwardSelector :261-315), the options under them (:1006-1069)
// and the note (:1075-1081), Save · Cancel (:1184-1215). An option changes the preview at once; only Save puts it in the
// field. Cancel, Escape or closing keeps the option the field had. «받는 이 바꾸기» carries the option not saved.
const layout = (top: boolean, bottom: boolean): MessageLayout => ({ date: false, unread: false, top, bottom, name: false, photo: false, gutter: false, roomOnly: false })
const none = (): void => {}

function ForwardOptionsBox({ accountUid, draft, close }: { accountUid: string; draft: ForwardDraftView; close(): void }) {
  const [drop, setDrop] = useState(draft.drop)
  const [preview, setPreview] = useState<ChatMessage[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const dropRef = useRef(drop); dropRef.current = drop
  // The box's preview and its picture key; the key goes when the box does.
  useEffect(() => {
    let live = true
    window.morse.forwardDraftPreview(accountUid, draft.chatId).then(list => { if (live) setPreview(list) }, () => { if (live) setFailed(true) })
    return () => { live = false; void window.morse.closeForwardDraftPreview(accountUid, draft.chatId).catch(() => {}) }
  }, [accountUid, draft.chatId])
  async function save(): Promise<void> {
    if (busy) return
    setBusy(true)
    try {
      if (drop !== draft.drop) await trackWrite(window.morse.setForwardDraftDrop(accountUid, draft.chatId, drop))
      close()
    } catch (reason) { controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error'); setBusy(false) }
  }
  // Enter is Save (draft_options.cpp:1211-1215) — an Enter of the box's own, or with nothing focused. Self-review ≈12-31
  // F1: not one another handler took (the bar's Enter that opened the box reaches window after the box's effect), nor one
  // of anything else on screen (the lock screen's passcode, F4).
  const host = useRef<HTMLDivElement>(null)
  const ownEnter = (target: EventTarget | null): boolean => {
    const dialog = host.current?.closest('[role=dialog]')
    return target === document.body || Boolean(dialog && target instanceof Node && dialog.contains(target))
  }
  useEffect(() => {
    const key = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !ownEnter(event.target)) return
      // A row or a button pressed by Enter does what it says; Enter elsewhere in the box saves.
      if (event.target instanceof HTMLButtonElement) return
      if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); void save() }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  const change = (): void => { close(); showForwardDraftBox(accountUid, { ...draft, drop }) }
  const remove = (): void => {
    close()
    void window.morse.clearForwardDraft(accountUid, draft.chatId).catch(reason => controller.toast(errorText(reason, tr('처리하지 못했습니다. 다시 시도해 주세요.')), 'error'))
  }
  const shown = preview?.map(message => forwardPreviewShown(message, drop)) ?? null
  return <Box title={draft.count === 1 ? tr('메시지 전달') : tr('메시지 {0}개 전달', [draft.count])} width={420} className="forward-options-box" buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" data-autofocus disabled={busy} onClick={() => { void save() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    {/* The preview rows take no press and read nothing: they are not messages of this room. Release review ≈12-31 R2:
        the scroller around them takes the wheel, so a long preview can be read to its end (the box scrolls, :1136-1142). */}
    <div className="forward-options-preview" ref={host}>
      <div className="forward-options-rows" inert>
      {/* Self-review ≈12-31 F6: every original gone since — said as the send would say it. */}
      {shown && shown.length === 0 ? <p className="box-note">{tr('원본이 변경되었거나 만료되었습니다. 최신 메시지를 다시 선택해 주세요.')}</p>
        : shown ? shown.map((message, index) => <MessageView key={message.id} accountUid={accountUid} chatId={draft.sourceChatId} message={message} own
        layout={layout(index > 0, index < shown.length - 1)} read="sent" selecting={false} selected={false} highlighted={false} autoTranslate={false} translationRoom={forwardPreviewRoom(draft.sourceChatId)}
        onMenu={none} onReply={none} onJumpReply={none} onOpenMedia={none} onToggle={none} onReaction={none} />)
        : failed ? <p className="box-note">{tr('전달 미리보기를 불러오지 못했습니다.')}</p>
        : <div className="forward-options-loading"><Spinner size={20} /></div>}
      </div>
    </div>
    <div className="forward-options-actions" role="group">
      <button type="button" onClick={() => setDrop(dropAfterNames(dropRef.current))}>
        {drop ? <UserRound size={18} /> : <UserRoundX size={18} />}{drop ? tr('보낸 이 이름 보이기') : tr('보낸 이 이름 숨기기')}
      </button>
      {draft.captions > 0 && <button type="button" onClick={() => setDrop(dropAfterCaptions(dropRef.current))}>
        <Type size={18} />{drop === 'namesAndCaptions' ? tr('캡션 보이기') : tr('캡션 숨기기')}
      </button>}
      <button type="button" onClick={change}><Users size={18} />{tr('받는 이 바꾸기')}</button>
      <button type="button" className="danger" onClick={remove}><Trash2 size={18} />{tr('전달하지 않기')}</button>
    </div>
    <p className="box-note">{draft.count === 1 ? tr('보낸 이 이름을 숨기면 이 메시지는 내가 보낸 것처럼 보입니다.') : tr('보낸 이 이름을 숨기면 이 메시지들은 내가 보낸 것처럼 보입니다.')}</p>
  </Box>
}

export function showForwardOptionsBox(accountUid: string, draft: ForwardDraftView): void {
  controller.showLayer(close => <ForwardOptionsBox accountUid={accountUid} draft={draft} close={close} />)
}
