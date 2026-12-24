import { fileWords } from '../platform/foreign-error'
import { ownText } from '../../shared/own-words'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, extname, join } from 'node:path'
import type { FileState, MediaRequest } from '../../shared/media'
import { fileWarning, type FileWarning } from './file-types'
import type { ReadCredentials } from '../network/firestore-rpc'
import { safeFileName, type MediaResource } from './media-document'
import { restoreFile } from './compression'
import { writeOnce } from './shared-downloads'
import { MediaFailure } from './download-media'
import { downloadToEnd } from './download-to-end'
import { mediaCacheFor } from '../accounts/media-cache'
import { tr } from '../../shared/i18n'
import { markDownloaded } from '../platform/zone-mark'

// tdesktop HistoryView::Document (history_view_document.cpp:1455-1463): a file's bubble is pressed to fetch it when it is
// not here (_savel), pressed again to stop while it comes (_cancell), and pressed to open once it is here (_openl) —
// Data::ResolveDocument hands it to the system (data_document_resolver.cpp:232-305, LaunchWithWarning :78). Several
// files come at once, each in its own bubble, and one keeps coming after its room is left.
//
// The bytes come into the account's sealed cache as any attachment does. Only a file pressed to be opened is written
// out as itself, in the account's own folder, because the program that opens it reads it from the disk (tdesktop keeps
// every downloaded file so); sign-out and «캐시 지우기» take that folder away. A one-time attachment is never written.
interface Loading { abort: AbortController; loaded: number; total: number | null }
export type OpenOutcome = 'opened' | 'shown' | 'cancelled'
export interface OpenedFileSystem {
  // The system's own program for the file; a message when there is none.
  open(path: string): Promise<string>
  show(path: string): void
  confirm(warning: FileWarning, extension: string): Promise<boolean>
  // Where a file the person changed goes before its place here is cleared.
  keepIn?(): string
}
// #587: beside each file written out, how it was then. A file that is no longer so was changed by the person (Word saves into
// this folder), and is theirs: tdesktop leaves every opened file in the downloads folder, which no clean-up touches.
const stampName = '.morse-written.json'
interface Stamp { name: string; size: number; at: number }

export class OpenedFiles {
  private readonly loading = new Map<string, Loading>()
  private closed = false

  constructor(private readonly credentials: ReadCredentials,
    private readonly resolve: (chatId: string, request: MediaRequest) => MediaResource | null,
    private readonly directory: string,
    private readonly changed: (chatId: string, messageId: string, index: number, state: FileState) => void,
    private readonly system: OpenedFileSystem,
    // Decide-86 F1 (iOS file.protectedNotOpened): a protected chat's file is not written out nor shown in its folder.
    private readonly openable: (chatId: string) => boolean = () => true) {}

  private requireOpenable(chatId: string): void {
    if (!this.openable(chatId)) throw new MediaFailure(tr('이 대화에서는 이 형식의 파일을 열 수 없어요'))
  }
  private resource(chatId: string, request: MediaRequest, kinds: readonly string[] = ['file']): MediaResource {
    const resource = this.resolve(chatId, request)
    if (this.closed || !resource?.path || !resource.summary.available || !kinds.includes(resource.summary.kind) || resource.summary.blind)
      throw new MediaFailure(tr('현재 메시지에서 열 수 있는 첨부를 확인하지 못했습니다.'))
    return resource
  }
  private place(resource: MediaResource): { folder: string; file: string } {
    const folder = join(this.directory, createHash('sha256').update(resource.path!).digest('hex').slice(0, 32))
    return { folder, file: join(folder, safeFileName(resource.summary.name)) }
  }
  private async written(resource: MediaResource): Promise<string | null> {
    const { file } = this.place(resource)
    try { return (await stat(file)).isFile() ? file : null } catch { return null }
  }

  async state(chatId: string, request: MediaRequest): Promise<FileState> {
    const resource = this.resource(chatId, request)
    const loading = this.loading.get(resource.path!)
    if (loading) return { state: 'loading', loaded: loading.loaded, total: loading.total }
    if (await this.written(resource) || await mediaCacheFor(this.credentials)?.has(resource.path!)) return { state: 'ready' }
    return { state: 'remote' }
  }

  // The press on a file not here: it comes into the cache, and its bubble follows by changed().
  fetch(chatId: string, request: MediaRequest): void {
    const resource = this.resource(chatId, request), path = resource.path!
    if (this.loading.has(path)) return
    const loading: Loading = { abort: new AbortController(), loaded: 0, total: null }
    this.loading.set(path, loading)
    const tell = (state: FileState): void => { if (!this.closed) this.changed(chatId, request.messageId, request.index, state) }
    tell({ state: 'loading', loaded: 0, total: null })
    void this.bytes(resource, loading.abort.signal, (loaded, total) => {
      loading.loaded = loaded; loading.total = total
      tell({ state: 'loading', loaded, total })
    }).then(bytes => { bytes.fill(0); tell({ state: 'ready' }) }, error => {
      tell(loading.abort.signal.aborted ? { state: 'remote' }
        : { state: 'remote', error: error instanceof MediaFailure ? error.message : fileWords(error) ?? tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.') })
    }).finally(() => { if (this.loading.get(path) === loading) this.loading.delete(path) })
  }
  cancel(chatId: string, request: MediaRequest): void {
    const resource = this.resolve(chatId, request)
    if (resource?.path) this.loading.get(resource.path)?.abort.abort()
  }

  private async bytes(resource: MediaResource, signal: AbortSignal, progress: (loaded: number, total: number | null) => void): Promise<Buffer> {
    const cache = mediaCacheFor(this.credentials), path = resource.path!
    const stored = await cache?.read(path)
    if (stored) { progress(stored.length, stored.length); return stored }
    const bytes = await downloadToEnd(this.credentials, resource, signal, () => {
      if (this.closed) throw new MediaFailure(tr('다운로드가 취소되었습니다.'))
    }, progress)
    writeOnce(cache, path, bytes)
    return bytes
  }

  // The press on a file that is here. A name tdesktop asks about first (Core::DetectNameType — a program, a kind it does
  // not know, or one that reveals the address: LauncherWouldWarn) is asked about; one with no extension opens its folder,
  // as tdesktop forces «Open With» for it (data_document_resolver.cpp:95-106); one the system has no program for is
  // shown in its folder.
  async open(chatId: string, request: MediaRequest): Promise<OpenOutcome> {
    this.requireOpenable(chatId)
    const file = await this.write(this.resource(chatId, request))
    const extension = extname(file).slice(1).toLowerCase()
    if (!extension) { this.system.show(file); return 'shown' }
    const warning = fileWarning(extension)
    if (warning && !await this.system.confirm(warning, extension)) return 'cancelled'
    if (this.closed) throw new MediaFailure(tr('다운로드가 취소되었습니다.'))
    if (!await this.system.open(file)) return 'opened'
    this.system.show(file)
    return 'shown'
  }
  // «폴더에서 보기» (lng_context_show_in_folder).
  async show(chatId: string, request: MediaRequest): Promise<void> {
    this.requireOpenable(chatId)
    // #509: a video too (viewer-menu.ts offers it, tdesktop shows any document on the disk); it carries no name of its own.
    const resource = this.resource(chatId, request, ['file', 'video'])
    this.system.show(await this.write(resource.summary.kind === 'video' ? { ...resource, summary: { ...resource.summary, name: `${resource.summary.name}.mp4` } } : resource))
  }

  private async write(resource: MediaResource): Promise<string> {
    const existing = await this.written(resource)
    if (existing) return existing
    const signal = this.credentials.signal
    let bytes = await this.bytes(resource, signal, () => {})
    try {
      const restored = await restoreFile(bytes, signal)
      if (restored !== bytes) { bytes.fill(0); bytes = restored }
    } catch (error) { bytes.fill(0); throw new MediaFailure(ownText(error) ?? tr('압축 파일을 복원하지 못했습니다.')) }
    const { folder, file } = this.place(resource)
    let temporary: string | null = join(folder, `.morse-open-${randomUUID()}.part`)
    try {
      if (this.closed) throw new MediaFailure(tr('다운로드가 취소되었습니다.'))
      await mkdir(folder, { recursive: true, mode: 0o700 })
      const handle = await open(temporary, 'wx', 0o600)
      try { await handle.writeFile(bytes); await handle.sync() } finally { await handle.close() }
      await rename(temporary, file)
      temporary = null
      // B377: the plain copy the system opens is marked as from the Internet, so Windows and Office protect it.
      await markDownloaded(file)
      const written = await stat(file)
      await writeFile(join(folder, stampName), JSON.stringify({ name: safeFileName(resource.summary.name), size: written.size, at: written.mtimeMs } satisfies Stamp), { mode: 0o600 }).catch(() => {})
      return file
    } catch (error) {
      throw error instanceof MediaFailure ? error : new MediaFailure(tr('파일을 저장하지 못했습니다. 저장 위치와 여유 공간을 확인해 주세요.'))
    } finally {
      bytes.fill(0)
      if (temporary) await unlink(temporary).catch(() => {})
    }
  }

  // «캐시 지우기»; sign-out takes it with the account's other stores (close(true)).
  // How many files the person had changed, put in the downloads folder first.
  async clear(): Promise<number> {
    for (const loading of this.loading.values()) loading.abort.abort()
    return this.empty()
  }
  private async empty(): Promise<number> {
    let kept = 0, left = false
    for (const entry of await readdir(this.directory).catch(() => [] as string[])) {
      const folder = join(this.directory, entry)
      let stays = false
      for (const file of await this.changedIn(folder)) { if (await this.keep(file).catch(() => false)) kept++; else stays = true }
      // Nowhere to put it: it is not thrown away.
      if (stays) left = true; else await rm(folder, { recursive: true, force: true }).catch(() => {})
    }
    if (!left) await rm(this.directory, { recursive: true, force: true }).catch(() => {})
    return kept
  }
  // The files of one folder that are not as they were written: the opened one changed, and any the person saved beside it. What an
  // office program keeps there while a file is open (~$…, .…) is not one. One an earlier version wrote has no stamp: it counts as
  // changed when it was written again a minute or more after it was made.
  private async changedIn(folder: string): Promise<string[]> {
    const names = await readdir(folder).catch(() => [] as string[]), changed: string[] = []
    let stamp: Stamp | null = null
    try { stamp = JSON.parse(await readFile(join(folder, stampName), 'utf8')) as Stamp } catch { /* written by an earlier version */ }
    for (const name of names) {
      if (name.startsWith('.') || name.startsWith('~$')) continue
      const info = await stat(join(folder, name)).catch(() => null)
      if (!info?.isFile()) continue
      const asWritten = stamp ? stamp.name.normalize('NFC') === name.normalize('NFC') && stamp.size === info.size && stamp.at === info.mtimeMs : info.mtimeMs - info.birthtimeMs < 60000
      if (!asWritten) changed.push(join(folder, name))
    }
    return changed
  }
  private async keep(file: string): Promise<boolean> {
    const to = this.system.keepIn?.()
    if (!to) return false
    await mkdir(to, { recursive: true })
    const name = basename(file), extension = extname(name), stem = name.slice(0, name.length - extension.length)
    for (let number = 1; number < 1000; number++) {
      try { await copyFile(file, join(to, number === 1 ? name : `${stem} (${number})${extension}`), constants.COPYFILE_EXCL); return true }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    }
    return false
  }
  async close(purge: boolean): Promise<void> {
    this.closed = true
    for (const loading of this.loading.values()) loading.abort.abort()
    this.loading.clear()
    if (purge) await this.empty()
  }
}
