import type { FieldDraft } from '../../../shared/field-drafts'
import { draftFlushers, trackWrite } from './drafts'

// #713 · #714: a field's words written down as they are typed (300 ms after the last key, as a chat's draft), at once when the
// field goes, and before the app quits.
export class FieldDraftKeeper {
  private timer: ReturnType<typeof setTimeout> | undefined
  private dirty = false
  private value: FieldDraft | null = null
  private moved = false
  constructor(private readonly save: (draft: FieldDraft | null) => Promise<unknown>, private readonly delay = 300) {}
  // Typed in since the field opened: what is read back late does not go over it.
  get touched(): boolean { return this.moved }
  change(draft: FieldDraft | null): void {
    this.moved = true
    if (draft?.text === this.value?.text && draft?.messageId === this.value?.messageId) return
    this.value = draft; this.dirty = true
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.flush().catch(() => {}) }, this.delay)
  }
  // Read back: what the store holds already.
  loaded(draft: FieldDraft): void { this.value = draft }
  readonly flush = async (): Promise<void> => {
    clearTimeout(this.timer)
    if (!this.dirty) return
    this.dirty = false
    const value = this.value
    try { await trackWrite(this.save(value)) }
    catch (error) { if (this.value === value) this.dirty = true; throw error }
  }
  // While the field is on screen.
  hold(): () => void {
    draftFlushers.add(this.flush)
    return () => { draftFlushers.delete(this.flush); void this.flush().catch(() => {}) }
  }
}
