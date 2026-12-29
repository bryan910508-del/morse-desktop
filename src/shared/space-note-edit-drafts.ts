import { backgroundPhotoId } from './chat-background'
import { identifier, object } from './validation'
import { tr } from './i18n'
export interface NoteEditDraftTarget { noteId: string }
// base: the note as the window showed it at `version`, for words typed while the list was away or had moved on (#743).
export interface NoteEditDraftStart extends NoteEditDraftTarget { requestId: string; version: string; base?: { title: string; body: string } }
export interface NoteEditDraft { baseVersion: string; baseTitle: string; baseBody: string; title: string; body: string }
// What is written on over the words a new note was made of, before that note is among the notes: its version is not known here yet.
export interface NoteEditDraftCarry extends NoteEditDraftTarget { base: { title: string; body: string }; words: { title: string; body: string } }
export const unknownNoteVersion = '0:0'
export interface NoteEditDraftRecord extends NoteEditDraftTarget { revision: string | null; draft: NoteEditDraft | null }
export interface NoteEditDraftRow extends NoteEditDraftTarget { title: string; preview: string; revision: string }
export interface NoteEditDraftWrite extends NoteEditDraftTarget { expected: string; revision: string; draft: NoteEditDraft | null }
const version = (raw: unknown): string => { if (typeof raw !== 'string' || !/^\d{1,12}:\d{1,9}$/.test(raw)) throw new Error(tr('노트를 다시 열어 주세요.')); return raw }
export function noteEditDraftTarget(raw: unknown): NoteEditDraftTarget {
  const v = object(raw)
  if (Object.keys(v).some(k => k !== 'noteId')) throw new Error(tr('편집 초안을 다시 선택해 주세요.'))
  return { noteId: identifier(v.noteId) }
}
export function noteEditDraftStart(raw: unknown): NoteEditDraftStart {
  const v = object(raw)
  if (Object.keys(v).some(k => !['noteId', 'requestId', 'version', 'base'].includes(k))) throw new Error(tr('현재 노트에서 편집을 시작해 주세요.'))
  const base = v.base === undefined ? undefined : noteEditDraft({ baseVersion: v.version, baseTitle: object(v.base).title, baseBody: object(v.base).body, title: object(v.base).title, body: object(v.base).body })
  return { noteId: identifier(v.noteId), requestId: identifier(v.requestId), version: version(v.version), ...(base ? { base: { title: base.title, body: base.body } } : {}) }
}
export function noteEditDraft(raw: unknown): NoteEditDraft {
  const v = object(raw)
  if (Object.keys(v).some(k => !['baseVersion', 'baseTitle', 'baseBody', 'title', 'body'].includes(k)) || [v.baseTitle, v.title].some(value => typeof value !== 'string' || value.length > 200) || [v.baseBody, v.body].some(value => typeof value !== 'string' || value.length > 120000)) throw new Error(tr('노트를 저장하지 못했어요. 제목은 200자, 내용은 12만 자까지예요.'))
  return { baseVersion: version(v.baseVersion), baseTitle: v.baseTitle as string, baseBody: v.baseBody as string, title: v.title as string, body: v.body as string }
}
export function noteEditDraftCarry(raw: unknown): NoteEditDraftCarry {
  const v = object(raw), base = object(v.base), words = object(v.words)
  if (Object.keys(v).some(k => !['noteId', 'base', 'words'].includes(k))) throw new Error(tr('편집 초안을 다시 선택해 주세요.'))
  const draft = noteEditDraft({ baseVersion: unknownNoteVersion, baseTitle: base.title, baseBody: base.body, title: words.title, body: words.body })
  return { noteId: identifier(v.noteId), base: { title: draft.baseTitle, body: draft.baseBody }, words: { title: draft.title, body: draft.body } }
}
export function noteEditDraftWrite(raw: unknown): NoteEditDraftWrite {
  const v = object(raw)
  if (Object.keys(v).some(k => !['noteId', 'expected', 'revision', 'draft'].includes(k))) throw new Error(tr('현재 편집 초안의 저장 버전을 확인해 주세요.'))
  const expected = backgroundPhotoId(v.expected), revision = backgroundPhotoId(v.revision)
  if (expected === revision) throw new Error(tr('새 저장 버전이 필요합니다.'))
  return { noteId: identifier(v.noteId), expected, revision, draft: v.draft === null ? null : noteEditDraft(v.draft) }
}
