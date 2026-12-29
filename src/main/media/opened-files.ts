import { fileWords } from '../platform/foreign-error'
import { ownText } from '../../shared/own-words'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises'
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
import { keptBytes } from './ranged-video'
import { type ForgottenRoom, MediaCache, mediaCacheFor } from '../accounts/media-cache'
import { roomOfPlace } from './storage-place'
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
interface Loading { abort: AbortController; loaded: number; total: number | null; automatic?: boolean }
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
const keptUnknownMs = 30 * 24 * 60 * 60 * 1000
interface Stamp { name: string; size: number; at: number; room?: string }

export class OpenedFiles {
  private readonly loading = new Map<string, Loading>()
  private closed = false

  constructor(private readonly credentials: ReadCredentials,
    private readonly resolve: (chatId: string, request: MediaRequest) => MediaResource | null,
    private readonly directory: string,
    private readonly changed: (chatId: string, messageId: string, index: number, state: FileState) => void,
    private readonly system: OpenedFileSystem,
    // Decide-86 F1 (iOS file.protectedNotOpened): a protected chat's file is not written out nor shown in its folder.
    private readonly openable: (chatId: string) => boolean = () => true,
    // #163 (contracts/auto-download.md §7): the bytes the person's automatic download setting lets this file bring without
    // a press — files on, this kind of room among theirs, its size known and within the limit — or null.
    private readonly automatic: (chatId: string, resource: MediaResource) => number | null = () => null) {}
  // A file whose automatic load the person stopped is left for their press (tdesktop keeps a cancelled document
  // cancelled — DocumentData::cancel marks it so automaticLoad does not start it again).
  private readonly declined = new Set<string>()
  // Day security pass 12-02 (P3): one whose automatic load failed is left for the press too — tdesktop does not start a
  // failed document again by itself — and at most two come at once, the rest waiting in turn (24 at most).
  private readonly failed = new Set<string>()
  private readonly automaticQueue: { chatId: string; request: MediaRequest; maxBytes: number }[] = []
  private automaticRunning = 0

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
    // #163: asked for its state as its bubble is drawn, a file the setting allows starts coming (tdesktop
    // DocumentData::automaticLoad as the item is shown); a failure there says nothing — the bubble waits for a press.
    // Day security pass 12-02 (P2): the download stops at the person's limit whatever size the sender wrote.
    const limit = this.declined.has(resource.path!) || this.failed.has(resource.path!) ? null : this.automatic(chatId, resource)
    if (limit !== null && limit > 0) {
      this.automatically(chatId, request, limit + 1)
      if (this.loading.has(resource.path!)) return { state: 'loading', loaded: 0, total: null }
    }
    return { state: 'remote' }
  }
  private automatically(chatId: string, request: MediaRequest, maxBytes: number): void {
    if (this.automaticQueue.length >= 24 || this.automaticQueue.some(item => item.chatId === chatId && item.request.messageId === request.messageId && item.request.index === request.index)) return
    this.automaticQueue.push({ chatId, request, maxBytes })
    this.nextAutomatic()
  }
  private nextAutomatic(): void {
    while (!this.closed && this.automaticRunning < 2) {
      const item = this.automaticQueue.shift()
      if (!item) return
      let path: string, resource: MediaResource
      try { resource = this.resource(item.chatId, item.request); path = resource.path! } catch { continue }
      // Bundle 0315 security pass P3: asked again as it starts — the setting may have changed, and it says no while locked.
      if (this.automatic(item.chatId, resource) === null) continue
      if (this.loading.has(path) || this.declined.has(path) || this.failed.has(path)) continue
      this.automaticRunning++
      this.fetch(item.chatId, item.request, { maxBytes: item.maxBytes, done: () => { this.automaticRunning--; this.nextAutomatic() } })
    }
  }

  // The press on a file not here: it comes into the cache, and its bubble follows by changed().
  fetch(chatId: string, request: MediaRequest, automatic?: { maxBytes: number; done(): void }): void {
    const resource = this.resource(chatId, request), path = resource.path!
    if (!automatic) { this.declined.delete(path); this.failed.delete(path) }
    if (this.loading.has(path)) { automatic?.done(); return }
    const loading: Loading = { abort: new AbortController(), loaded: 0, total: null, ...(automatic ? { automatic: true } : {}) }
    this.loading.set(path, loading)
    const tell = (state: FileState): void => { if (!this.closed) this.changed(chatId, request.messageId, request.index, state) }
    tell({ state: 'loading', loaded: 0, total: null })
    void this.bytes(resource, loading.abort.signal, (loaded, total) => {
      loading.loaded = loaded; loading.total = total
      tell({ state: 'loading', loaded, total })
    }, automatic?.maxBytes).then(bytes => { bytes.fill(0); tell({ state: 'ready' }) }, error => {
      if (automatic && !loading.abort.signal.aborted && !resource.settling) this.failed.add(path)
      tell(loading.abort.signal.aborted || automatic ? { state: 'remote' }
        : { state: 'remote', error: error instanceof MediaFailure ? error.message : fileWords(error) ?? tr('첨부를 불러오지 못했습니다. 다시 시도해 주세요.') })
    }).finally(() => { if (this.loading.get(path) === loading) this.loading.delete(path); automatic?.done() })
  }
  // Bundle 0315 security pass P3: the screen lock stops every automatic download — the waiting ones and those under way
  // (each goes back to «remote», not marked failed, so it may come again when the bubble is drawn after the unlock).
  stopAutomatic(): void {
    this.automaticQueue.length = 0
    for (const loading of this.loading.values()) if (loading.automatic) loading.abort.abort()
  }
  cancel(chatId: string, request: MediaRequest): void {
    const resource = this.resolve(chatId, request)
    if (resource?.path) { this.declined.add(resource.path); this.loading.get(resource.path)?.abort.abort() }
  }

  private async bytes(resource: MediaResource, signal: AbortSignal, progress: (loaded: number, total: number | null) => void, maxBytes?: number): Promise<Buffer> {
    const cache = mediaCacheFor(this.credentials), path = resource.path!
    const stored = await cache?.read(path)
    if (stored) { progress(stored.length, stored.length); return stored }
    // #1211: a large video is kept in its slices (ranged-video.ts).
    const pieces = cache && resource.summary.kind === 'video' ? await keptBytes(cache, path) : null
    if (pieces) { progress(pieces.length, pieces.length); return pieces }
    const bytes = await downloadToEnd(this.credentials, resource, signal, () => {
      if (this.closed) throw new MediaFailure(tr('다운로드가 취소되었습니다.'))
    }, progress, undefined, undefined, maxBytes)
    writeOnce(cache, path, bytes, 'file')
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
    // Opened again: forgetOld counts from now.
    if (existing) { const now = new Date(); await utimes(this.place(resource).folder, now, now).catch(() => {}); return existing }
    const signal = this.credentials.signal
    let bytes = await this.bytes(resource, signal, () => {})
    try {
      const restored = await restoreFile(bytes, signal)
      if (restored !== bytes) { bytes.fill(0); bytes = restored }
    } catch (error) { bytes.fill(0); throw new MediaFailure(ownText(error) ?? tr('파일을 불러올 수 없어요.')) }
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
      const written = await stat(file), room = roomOfPlace(resource.path!)
      await writeFile(join(folder, stampName), JSON.stringify({ name: safeFileName(resource.summary.name), size: written.size, at: written.mtimeMs, ...(room ? { room: MediaCache.room(room) } : {}) } satisfies Stamp), { mode: 0o600 }).catch(() => {})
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
  // #1182: a chat's history went: so do its files written out to be opened. One the person changed is theirs, as in «캐시 지우기».
  async forgetRooms(rooms: readonly ForgottenRoom[]): Promise<void> {
    const gone = new Map(rooms.map(({ chatId, before }) => [MediaCache.room(chatId), before ?? Infinity]))
    await this.empty(async folder => {
      try { const { room, at } = JSON.parse(await readFile(join(folder, stampName), 'utf8')) as Stamp; return at <= (gone.get(room ?? '') ?? -1) } catch { return false }
    })
  }
  // Once a run (review 12-28 11:24 ③): one whose chat is not known — a forward's copy, or written out before a file said its chat — cannot go with its history,
  // so it goes a month after it was last opened. One the person changed stays where it is.
  async forgetOld(now = Date.now()): Promise<void> {
    await this.empty(async folder => {
      try {
        if (now - (await stat(folder)).mtimeMs < keptUnknownMs) return false
        const stamp = await readFile(join(folder, stampName), 'utf8').then(text => JSON.parse(text) as Stamp, () => null)
        return !stamp?.room && !(await this.changedIn(folder)).length
      } catch { return false }
    })
  }
  private async empty(only?: (folder: string) => Promise<boolean>): Promise<number> {
    let kept = 0, left = false
    for (const entry of await readdir(this.directory).catch(() => [] as string[])) {
      const folder = join(this.directory, entry)
      if (only && !await only(folder)) { left = true; continue }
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
