import type { SelectionBarButton } from '../../../shared/message-selection'
import { tr } from '../../../shared/i18n'

// Review 20:4x: tdesktop's selection bar (history_view_top_bar_widget.cpp @42f8a36d4) — the top bar of a chat, and of an
// inquiry room, while messages are chosen: its filled buttons from the left with the count inside (:1170-1210), «Cancel»
// at the right end (:1211, lng_selected_clear). The buttons are only those every chosen message can do
// (selectionBarButtons); with none, the room's own bar stays and Esc or the menu clears the selection.
export function SelectionBar({ buttons, onForward, onDelete, onCancel }: { buttons: SelectionBarButton[]; onForward(): void; onDelete(): void; onCancel(): void }) {
  return <div className="selection-bar">
    <div className="selection-bar-actions">
      {buttons.map(button => <button key={button.kind} type="button" className={`selection-bar-button${button.kind === 'delete' ? ' danger' : ''}`}
        onClick={button.kind === 'forward' ? onForward : onDelete}>{button.label}</button>)}
    </div>
    <button type="button" className="button flat selection-bar-cancel" onClick={onCancel}>{tr('취소')}</button>
  </div>
}
