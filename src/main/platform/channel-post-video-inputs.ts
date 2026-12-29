import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { leaveOutVideoMetadata } from '../media/capture-metadata'
import { rangedFileResponse } from '../media/channel-media-response'
import { indexFirst } from '../media/index-first'
import { postVideoAsPicked } from '../media/post-video-size'
import { maxPostPhotos, maxPostVideoBytes, type OriginalPostVideo } from '../../shared/channel-post-photo'
import { tr } from '../../shared/i18n'

// #545 S2: videos picked for a channel post. Each stays where it is on disk (a phone's minute can be far larger than
// the 720p minute that goes up) and is played by the write line through the app's own address, a range at a time, to
// make what is sent. A picked video belongs to the account that picked it, for half an hour or until it is let go.
export interface PostVideoOwner { key: string; validate(): void }
export interface PickedPostVideo { id: string; name: string; size: number; expiresAt: number }
interface Input extends PickedPostVideo { owner: PostVideoOwner; path: string; mtimeMs: number; token: string | null; timer: NodeJS.Timeout }
const lifetime = 30 * 60 * 1000
const types: Record<string, string> = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime' }

export class ChannelPostVideoInputs {
  private readonly inputs = new Map<string, Input>()
  async add(owner: PostVideoOwner, path: string): Promise<PickedPostVideo> {
    owner.validate()
    if (!types[extname(path).toLowerCase()]) throw new Error(tr('MP4 또는 MOV 영상을 선택해 주세요.'))
    const info = await stat(path)
    owner.validate()
    if (!info.isFile() || info.size < 32) throw new Error(tr('이 영상을 읽지 못했습니다. 다른 영상을 선택해 주세요.'))
    if ([...this.inputs.values()].filter(input => input.owner.key === owner.key).length >= maxPostPhotos) throw new Error(tr('사진은 최대 10장까지 고를 수 있습니다.'))
    const id = randomUUID(), expiresAt = Date.now() + lifetime
    const timer = setTimeout(() => this.inputs.delete(id), lifetime); timer.unref?.()
    this.inputs.set(id, { id, name: basename(path), size: info.size, expiresAt, owner, path, mtimeMs: info.mtimeMs, token: null, timer })
    return { id, name: basename(path), size: info.size, expiresAt }
  }
  private require(owner: PostVideoOwner, id: string): Input {
    owner.validate()
    const input = this.inputs.get(id)
    if (!input || input.owner.key !== owner.key || input.expiresAt <= Date.now()) throw new Error(tr('영상을 다시 선택해 주세요.'))
    return input
  }
  // The address the write line plays it by; a new one each time, the earlier one no longer answering.
  preview(owner: PostVideoOwner, id: string): string {
    const input = this.require(owner, id)
    input.token = randomUUID()
    return `morse://app/__channel-post-video/${input.token}`
  }
  async response(token: string, request: Request): Promise<Response> {
    const input = token ? [...this.inputs.values()].find(each => each.token === token) : undefined
    if (!input) return new Response(null, { status: 404 })
    const validate = (): void => {
      input.owner.validate()
      if (this.inputs.get(input.id) !== input || input.token !== token || input.expiresAt <= Date.now()) throw new Error(tr('영상 미리보기가 만료되었습니다.'))
    }
    try {
      validate()
      // The file changed or went since it was picked: it is not served as the one picked.
      const info = await stat(input.path)
      if (!info.isFile() || info.size !== input.size || info.mtimeMs !== input.mtimeMs) return new Response(null, { status: 410 })
      return await rangedFileResponse(input.path, types[extname(input.path).toLowerCase()]!, request, validate)
    } catch { return new Response(null, { status: 403 }) }
  }
  // #612: the file itself, when it can go up as it was picked; null when it has to be made anew. The person's own file is only read.
  async original(owner: PostVideoOwner, id: string): Promise<OriginalPostVideo | null> {
    const input = this.require(owner, id)
    if (input.size > maxPostVideoBytes || types[extname(input.path).toLowerCase()] !== 'video/mp4') return null
    const bytes = await readFile(input.path), info = await stat(input.path)
    if (this.require(owner, id) !== input || bytes.length !== input.size || info.size !== input.size || info.mtimeMs !== input.mtimeMs) throw new Error(tr('영상을 다시 선택해 주세요.'))
    const shape = postVideoAsPicked(bytes)
    if (!shape) return null
    if (!leaveOutVideoMetadata(bytes)) { bytes.fill(0); return null } // #563, #1253: what cannot be told apart is made anew
    const video = indexFirst(bytes) // #628
    if (video !== bytes) bytes.fill(0)
    return { video, ...shape }
  }
  release(owner: PostVideoOwner, id: string): void {
    const input = this.inputs.get(id)
    if (!input || input.owner.key !== owner.key) return
    clearTimeout(input.timer); this.inputs.delete(id)
  }
  // The account left or the window closed: everything it picked goes.
  releaseAll(key?: string): void {
    for (const input of [...this.inputs.values()]) if (key === undefined || input.owner.key === key) { clearTimeout(input.timer); this.inputs.delete(input.id) }
  }
}
