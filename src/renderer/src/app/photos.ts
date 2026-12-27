import { OwnWords } from '../../../shared/own-words'
import type { ChannelPhotoBinding } from '../../../shared/channel-photo-upload'
import type { GroupPhotoBinding, GroupPhotoUploadSnapshot } from '../../../shared/group-photo-upload'
import { desktop } from './store'
import { controller } from './ui'
import { waitFor } from './contacts'
import { trackWrite } from './drafts'
import { errorText } from './format'
import { cropPhoto } from '../boxes/photo-crop-box'
import { confirmBox } from '../ui/layers'
import { tryKept } from './photo-again'
import { tr } from '../../../shared/i18n'

// Crops the picked photo and hands the result to main's durable record. The picked
// source copy is always released; main keeps its own prepared copy once queued.
async function prepare(picked: { id: string; bytes: Uint8Array }, title: string, shape: 'square' | 'cover', queue: (bytes: Uint8Array) => Promise<void>): Promise<boolean> {
  let bytes: Uint8Array | null = null
  try {
    bytes = await cropPhoto(picked.bytes, shape, title)
    if (!bytes) return false
    await trackWrite(queue(bytes))
    return true
  } finally { bytes?.fill(0); picked.bytes.fill(0); void window.morse.releaseBackgroundPhoto(picked.id).catch(() => {}) }
}

// The photo is up and the message line may be on its way back (#465): it is put on once that is there.
const backAgainMs = 60000
const askAgain = (text: string): Promise<boolean> => confirmBox({ text, confirm: tr('다시 시도') })
// Profile, group and channel photos keep the resumable upload pipeline in main;
// the user makes one choice and upload → apply → cleanup follow without prompts.
export async function changeProfilePhoto(accountUid: string): Promise<void> {
  const state = desktop.value?.selfProfile, profile = state?.status === 'ready' ? state.profile : null
  if (!state || !profile) throw new Error(tr('프로필을 불러온 뒤 다시 시도해 주세요.'))
  const upload = state.photoUpload
  if (upload.busy || upload.status === 'loading') throw new Error(tr('진행 중인 사진 작업을 마친 뒤 다시 시도해 주세요.'))
  if (upload.status === 'error') throw new OwnWords(upload.message || tr('사진 기록을 확인하지 못했습니다. 앱을 다시 열어 주세요.'))
  // #861: main reads from the server what became of it, at most half a minute after the connection is there.
  if (upload.status === 'committing') throw new Error(tr('앞서 바꾼 사진이 아직 적용되지 않았어요. 잠시 후 다시 시도해 주세요.'))
  if (upload.id && (upload.status === 'upload' || upload.status === 'ready')) await window.morse.profilePhotoUploadAction(accountUid, { id: upload.id, action: 'discard', version: profile.version })
  const picked = await window.morse.pickProfilePhoto(accountUid, profile.version)
  if (!picked || !await prepare(picked, tr('프로필 사진'), 'square', bytes => window.morse.queueProfilePhoto(accountUid, profile.version, picked.id, bytes))) return
  controller.toast(tr('프로필 사진을 올리고 있습니다…'))
  const unsent = async (): Promise<'upload' | 'ready' | null> => {
    const now = await waitFor(() => { const value = desktop.value?.selfProfile?.photoUpload; return value && !value.busy ? value : null }, 3000).catch(() => null)
    return now?.id === picked.id && (now.status === 'upload' || now.status === 'ready') ? now.status : null
  }
  const known = (): string => desktop.value?.selfProfile?.profile?.version ?? profile.version
  let checking = false
  const done = await tryKept(async () => {
    if (await unsent() !== 'ready') await trackWrite(window.morse.profilePhotoUploadAction(accountUid, { id: picked.id, action: 'upload', version: known() }))
    const version = await waitFor(() => { const now = desktop.value?.selfProfile; return now?.status === 'ready' ? now.profile?.version : null }, backAgainMs)
    // One whose answer never came is not tried again: main reads what became of it and says it (#861). Only an unsent record is tried again or closed.
    checking = await trackWrite(window.morse.profilePhotoUploadAction(accountUid, { id: picked.id, action: 'apply', version })) === 'checking'
  }, async () => await unsent() !== null, askAgain, async () => { await window.morse.profilePhotoUploadAction(accountUid, { id: picked.id, action: 'discard', version: known() }).catch(() => {}) })
  if (!done) return
  controller.toast(checking ? tr('사진이 바뀌었는지 확인하고 있어요.') : tr('프로필 사진을 바꿨습니다.'))
}

type Stage = 'upload' | 'ready' | 'committing' | 'confirmed' | 'rejected'
interface UploadSnapshot { status: 'loading' | 'ready' | 'error'; busy: boolean; message: string; pending: { id: string; stage: Stage } | null; current: { version: string } | null }
interface UploadPipeline {
  snapshot(): UploadSnapshot | null
  action(request: { id: string; stage: Stage; action: 'upload' | 'apply' | 'check' | 'discard'; version?: string }): Promise<void>
  pick(): Promise<{ id: string; bytes: Uint8Array } | null>
  queue(id: string, bytes: Uint8Array): Promise<void>
}

// Group and channel photo records share stages: upload → ready → committing → confirmed | rejected. `prepared`: a photo
// already picked and cropped (the new-group step's, gaps-4 #13) — queued as it is, released after.
async function replacePhoto(pipeline: UploadPipeline, label: string, shape: 'square' | 'cover', prepared?: { id: string; bytes: Uint8Array }): Promise<void> {
  const state = pipeline.snapshot()
  if (!state || state.status !== 'ready' || state.busy) throw new OwnWords(state?.message || tr('사진 기록을 확인한 뒤 다시 시도해 주세요.'))
  const previous = state.pending
  if (previous?.stage === 'committing') throw new Error(tr('이전 {0} 적용 결과를 확인해야 합니다. 잠시 후 다시 시도해 주세요.', [label]))
  if (previous) await pipeline.action({ id: previous.id, stage: previous.stage, action: 'discard' })
  const picked = prepared ?? await pipeline.pick()
  if (prepared) {
    try { await trackWrite(pipeline.queue(prepared.id, prepared.bytes)) }
    finally { prepared.bytes.fill(0); void window.morse.releaseBackgroundPhoto(prepared.id).catch(() => {}) }
  } else if (!picked || !await prepare(picked, label, shape, bytes => pipeline.queue(picked.id, bytes))) return
  if (!picked) return
  const settled = () => { const current = pipeline.snapshot(); return current && !current.busy && current.pending?.id === picked.id ? current : null }
  controller.toast(tr('{0}을 올리고 있습니다…', [label]))
  const unsent = async (): Promise<'upload' | 'ready' | null> => {
    const now = (await waitFor(settled, 3000).catch(() => null))?.pending?.stage
    return now === 'upload' || now === 'ready' ? now : null
  }
  const done = await tryKept(async () => {
    if (await unsent() !== 'ready') await trackWrite(pipeline.action({ id: picked.id, stage: 'upload', action: 'upload' }))
    const current = await waitFor(() => { const value = settled(); return value?.pending?.stage === 'ready' && value.current ? value.current : null }, backAgainMs, tr('최신 정보를 확인하지 못했습니다.'))
    await trackWrite(pipeline.action({ id: picked.id, stage: 'ready', action: 'apply', version: current.version }))
  }, async () => await unsent() !== null, askAgain, async () => {
    const now = await unsent()
    if (now) await pipeline.action({ id: picked.id, stage: now, action: 'discard' }).catch(() => {})
  })
  if (!done) return
  const stage = (await waitFor(settled, 5000).catch(() => null))?.pending?.stage
  if (stage === 'confirmed' || stage === 'rejected') await pipeline.action({ id: picked.id, stage, action: 'discard' }).catch(() => {})
  if (stage === 'rejected') throw new Error(tr('{0}을 적용하지 못했습니다. 최신 정보에서 다시 시도해 주세요.', [label]))
  controller.toast(stage === 'confirmed' ? tr('{0}을 바꿨습니다.', [label]) : tr('{0}이 적용되었을 수 있습니다. 잠시 후 확인해 주세요.', [label]))
}

// Review 11-30 18:0x ③: a group's own record (one per group, as tdesktop's PeerPhoto::upload, api_peer_photo.cpp:331-356) —
// another group's leftover record is neither discarded nor shown here.
function groupPhotoFor(snapshot: GroupPhotoUploadSnapshot | null | undefined, chatId: string): UploadSnapshot | null {
  if (!snapshot) return null
  const group = snapshot.groups[chatId]
  return { status: snapshot.status, busy: snapshot.busy, message: snapshot.message || group?.message || '', pending: group?.pending ?? null, current: group?.current ?? null }
}

export function changeGroupPhoto(accountUid: string, binding: GroupPhotoBinding): Promise<void> {
  return replacePhoto({
    snapshot: () => groupPhotoFor(desktop.value?.groupPhotoUpload, binding.chatId),
    action: request => window.morse.groupPhotoUploadAction(accountUid, request),
    pick: () => window.morse.pickGroupPhoto(accountUid, binding),
    queue: (id, bytes) => window.morse.queueGroupPhoto(accountUid, { id, ...binding }, bytes)
  }, tr('그룹 사진'), 'square')
}

// #669: a group just made changes at once (its first line, its members), and main refuses the photo for the version it had a moment
// ago, or while the line is on its way back: it is asked again with the group as it is then.
export async function queueForNewGroup(chatId: string, send: (binding: GroupPhotoBinding) => Promise<void>, again = 10000): Promise<void> {
  let tried: string | null = null, refused: unknown
  for (let turn = 0; turn < 3; turn++) {
    let down = false
    const group = await waitFor(() => {
      const now = desktop.value, dialog = now?.dialogs.find(item => item.id === chatId)
      if (now?.connection !== 'ready' || now.dialogStatus !== 'ready') { down = true; return null }
      return dialog && (dialog.version !== tried || down) ? dialog : null
    }, again).catch(() => null)
    if (!group) break
    try { await send({ chatId, version: group.version, title: group.title }); return }
    catch (error) { refused = error; tried = group.version }
  }
  throw refused ?? new Error(tr('그룹을 확인하지 못했습니다.'))
}
// gaps-4 #13: the photo chosen in the new-group step goes up once the group is listed, as tdesktop's ChatCreateDone uploads
// it after the create (add_contact_box.cpp:100-104 peerPhoto().upload) — through the group photo queue (upload → apply),
// bound to the new group as it is listed (its version and title). `wait`: how long the group may take to be listed — a create
// answered 'done' (made, not yet listed) uploads too, as ChatCreateDone always does (review 11-30 18:0x ③). Another group's
// photo job finishes first: one job at a time, and its record is its own.
export async function uploadNewGroupPhoto(accountUid: string, chatId: string, photo: { id: string; bytes: Uint8Array }, wait = 5000): Promise<void> {
  try {
    await waitFor(() => desktop.value?.dialogs.find(item => item.id === chatId) ?? null, wait, tr('그룹을 확인하지 못했습니다.'))
    await waitFor(() => { const state = desktop.value?.groupPhotoUpload; return state?.status === 'ready' && !state.busy ? state : null }, 60000, tr('진행 중인 그룹 사진 작업을 마쳐 주세요.'))
    await replacePhoto({
      snapshot: () => groupPhotoFor(desktop.value?.groupPhotoUpload, chatId),
      action: request => window.morse.groupPhotoUploadAction(accountUid, request),
      pick: async () => null,
      queue: (id, bytes) => queueForNewGroup(chatId, binding => window.morse.queueNewGroupPhoto(accountUid, { id, ...binding }, bytes))
    }, tr('그룹 사진'), 'square', photo)
  } catch (reason) {
    photo.bytes.fill(0); void window.morse.releaseBackgroundPhoto(photo.id).catch(() => {})
    controller.toast(errorText(reason, tr('그룹 사진을 올리지 못했습니다.')), 'error')
  }
}

export function changeChannelPhoto(accountUid: string, binding: ChannelPhotoBinding): Promise<void> {
  return replacePhoto({
    snapshot: () => desktop.value?.channelPhotoUpload ?? null,
    action: request => window.morse.channelPhotoUploadAction(accountUid, request),
    pick: () => window.morse.pickChannelPhoto(accountUid, binding),
    queue: (id, bytes) => window.morse.queueChannelPhoto(accountUid, { id, ...binding }, bytes)
  }, binding.kind === 'cover' ? tr('채널 커버') : tr('채널 사진'), binding.kind === 'cover' ? 'cover' : 'square')
}
