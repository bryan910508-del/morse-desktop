import { useState } from 'react'
import { controller } from '../app/ui'
import { showWordsBox, useBoxWords, type BoxWords, type KeptWords } from '../ui/words-box'
import { errorText } from '../app/format'
import { trackWrite } from '../app/drafts'
import { Spinner, TextField } from '../ui/controls'
import { Box } from '../ui/layers'
import { tr } from '../../../shared/i18n'

export interface TextEditResult { outcome: 'saved' | 'rejected' | 'uncertain'; message: string }

// Ui::InputField box used for names, bios and descriptions.
export function TextEditBox({ title, label, initial, maxLength, multiline, allowEmpty = multiline, lead, note, clamp, cancel, problem, words, kept, close, save }: {
  title: string; label: string; initial: string; maxLength: number; multiline?: boolean; allowEmpty?: boolean; note?: string
  // Words above the field, where the box explains why it asks (iOS MorseNameReminderSheet's body).
  lead?: string
  // The left button's word («취소» unless said), and what keeps the value from being saved, in the field's own words.
  cancel?: string; problem?: (value: string) => string | null
  // What the field keeps of what is typed or pasted (a title never ends in half a character).
  clamp?: (value: string) => string
  // #1145 (words-box.ts): how the box is left with changed words in it, and an edit whose words this device keeps.
  words?: BoxWords; kept?: KeptWords
  close(): void; save(value: string): Promise<TextEditResult>
}) {
  const [value, setValue] = useState(kept?.text ?? initial), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const refused = problem?.(value) ?? null, box = useBoxWords(words, value, initial, busy, kept)
  const change = (next: string): void => { setValue(next); box.typed(next) }
  const end = (): void => { box.end(); close() }
  async function submit(): Promise<void> {
    if (busy || (!allowEmpty && !value.trim()) || refused) return
    if (value.trim() === initial.trim()) { end(); return }
    setBusy(true); setError('')
    try {
      const result = await trackWrite(save(value))
      if (result.outcome === 'rejected') { setError(result.message); setBusy(false) }
      else { if (result.outcome === 'uncertain') controller.toast(result.message); end() }
    } catch (reason) { setError(errorText(reason, tr('저장하지 못했습니다.'))); setBusy(false) }
  }
  return <Box title={title} width={400} buttons={<>
    <button className="button flat" disabled={busy} onClick={end}>{cancel ?? tr('취소')}</button>
    <button className="button flat" disabled={busy || (!allowEmpty && !value.trim()) || refused !== null} onClick={() => { void submit() }}>{busy && <Spinner size={14} />}{tr('저장')}</button>
  </>}>
    {lead && <p className="box-text">{lead}</p>}
    <TextField label={label} value={value} onChange={next => change(clamp ? clamp(next) : next)} maxLength={maxLength} multiline={multiline} rows={multiline ? 6 : undefined} counter autoFocus disabled={busy} onSubmit={() => { void submit() }} />
    {note && <p className="box-note">{note}</p>}
    {(refused || error) && <p className="box-error" role="alert">{refused || error}</p>}
  </Box>
}

export function showTextEditBox(options: Omit<Parameters<typeof TextEditBox>[0], 'close' | 'words'>): void {
  showWordsBox((close, words) => <TextEditBox {...options} words={words} close={close} />)
}
