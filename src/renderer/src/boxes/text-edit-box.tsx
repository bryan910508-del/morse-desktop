import { useState } from 'react'
import { controller } from '../app/ui'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Spinner, TextField } from '../ui/controls'
import { Box } from '../ui/layers'
import { tr } from '../../../shared/i18n'

export interface TextEditResult { outcome: 'saved' | 'rejected' | 'uncertain'; message: string }

// Ui::InputField box used for names, bios and descriptions.
export function TextEditBox({ title, label, initial, maxLength, multiline, allowEmpty = multiline, lead, note, clamp, cancel, problem, close, save }: {
  title: string; label: string; initial: string; maxLength: number; multiline?: boolean; allowEmpty?: boolean; note?: string
  // Words above the field, where the box explains why it asks (iOS MorseNameReminderSheet's body).
  lead?: string
  // The left button's word («취소» unless said), and what keeps the value from being saved, in the field's own words.
  cancel?: string; problem?: (value: string) => string | null
  // What the field keeps of what is typed or pasted (a title never ends in half a character).
  clamp?: (value: string) => string
  close(): void; save(value: string): Promise<TextEditResult>
}) {
  const [value, setValue] = useState(initial), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const refused = problem?.(value) ?? null
  async function submit(): Promise<void> {
    if (busy || (!allowEmpty && !value.trim()) || refused) return
    if (value.trim() === initial.trim()) { close(); return }
    setBusy(true); setError('')
    try {
      const result = await trackWrite(save(value))
      if (result.outcome === 'rejected') { setError(result.message); setBusy(false) }
      else { if (result.outcome === 'uncertain') controller.toast(result.message); close() }
    } catch (reason) { setError(errorText(reason, tr('저장하지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={title} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{cancel ?? tr('취소')}</button>
    <button className="button flat" disabled={busy || (!allowEmpty && !value.trim()) || refused !== null} onClick={() => { void submit() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    {lead && <p className="box-text">{lead}</p>}
    <TextField label={label} value={value} onChange={next => setValue(clamp ? clamp(next) : next)} maxLength={maxLength} multiline={multiline} rows={multiline ? 6 : undefined} counter autoFocus disabled={busy} onSubmit={() => { void submit() }} />
    {note && <p className="box-note">{note}</p>}
    {(refused || error) && <p className="box-error" role="alert">{refused || error}</p>}
  </Box>
}

export function showTextEditBox(options: Omit<Parameters<typeof TextEditBox>[0], 'close'>): void {
  controller.showLayer(close => <TextEditBox {...options} close={close} />)
}
