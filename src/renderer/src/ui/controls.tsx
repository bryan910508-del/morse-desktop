import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { Check } from 'lucide-react'
import { composingKey } from '../../../shared/shortcuts'
import { tr } from '../../../shared/i18n'

export function Spinner({ size = 18 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} role="progressbar" aria-label={tr('처리 중')} />
}

// #1093: a list that could not be read says so and is asked for again here (as «내보낸 사람» does), not by closing it and opening it anew. Only for what
// ended: a stream that lost its line is tried again by itself (FirestoreReader.watch), and what is gone or refused has no button.
export function ReadFailed({ text, again }: { text: string; again(): void }) {
  return <div className="empty-state" role="alert">{text}<button type="button" className="button secondary" onClick={again}>{tr('다시 시도')}</button></div>
}

export function Switch({ checked, onChange, disabled, label }: { checked: boolean; onChange(value: boolean): void; disabled?: boolean; label: string }) {
  return <button type="button" role="switch" className="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} />
}

export function RoundCheck({ checked }: { checked: boolean }) {
  return <span className={`round-check${checked ? ' checked' : ''}`} aria-hidden="true">{checked && <Check size={13} strokeWidth={3} />}</span>
}

export function TextField({ label, value, onChange, maxLength, placeholder, multiline, rows, autoFocus, disabled, invalid, counter, onSubmit, type = 'text', refocus }: {
  label?: string; value: string; onChange(value: string): void; maxLength?: number; placeholder?: string; multiline?: boolean; rows?: number
  autoFocus?: boolean; disabled?: boolean; invalid?: boolean; counter?: boolean; onSubmit?(): void; type?: 'text' | 'password'
  // P2 gaps-75 S2: a changed (non-zero) value gives the field focus again and selects it — after a refusal, as tdesktop's fields do.
  refocus?: number
}) {
  const input = useRef<HTMLInputElement & HTMLTextAreaElement>(null)
  useEffect(() => {
    if (!autoFocus) return
    const element = input.current
    element?.focus()
    if (element) element.setSelectionRange(element.value.length, element.value.length)
  }, [autoFocus])
  useEffect(() => { if (refocus) { input.current?.focus(); input.current?.select() } }, [refocus])
  const keydown = (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>): void => {
    if (!onSubmit || event.key !== 'Enter' || composingKey(event.nativeEvent) || (multiline && !(event.metaKey || event.ctrlKey))) return
    event.preventDefault(); onSubmit()
  }
  const common = { ref: input, value, maxLength, placeholder, disabled, 'aria-label': label ?? placeholder, onKeyDown: keydown }
  return <label className={`field${invalid ? ' invalid' : ''}`}>
    {label && <span>{label}</span>}
    {multiline ? <textarea {...common} rows={rows ?? 4} onChange={event => onChange(event.target.value)} />
      : <input {...common} type={type} spellCheck={false} onChange={event => onChange(event.target.value)} />}
    {/* Counted as the limit is: the field's maxLength and every length check behind it are UTF-16 units, as Telegram's
        InputField counts a QString — counting characters said «120 / 128» of a title that would take no more. */}
    {counter && maxLength !== undefined && <small className="counter">{value.length} / {maxLength}</small>}
  </label>
}

export function ListButton({ icon, label, detail, danger, onClick, disabled, trailing }: { icon?: ReactNode; label: string; detail?: string; danger?: boolean; onClick?(): void; disabled?: boolean; trailing?: ReactNode }) {
  return <button type="button" className={`list-button${danger ? ' danger' : ''}`} disabled={disabled} onClick={onClick}>
    {icon && <span className="list-button-icon">{icon}</span>}
    <span className="list-button-text"><span className="ellipsis">{label}</span>{detail && <small className="ellipsis">{detail}</small>}</span>
    {trailing}
  </button>
}
