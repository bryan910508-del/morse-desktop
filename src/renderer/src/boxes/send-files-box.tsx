import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { BellOff, Check, File as FileIcon, Film, Image as ImageIcon, Pencil, Scissors } from 'lucide-react'
import { overviewChosen, overviewTitle, sendGroups, sendSteps, type AttachmentDraft, type AttachmentPickMode, type VideoFacts } from '../../../shared/uploads'
import type { ReplyBinding } from '../../../shared/reply-draft'
import { controller } from '../app/ui'
import { bytes, duration as formatDuration, errorText } from '../app/format'
import { readVideoFacts } from '../media/video-facts'
import { heldWords, trackWrite } from '../app/drafts'
import { Box } from '../ui/layers'
import { Spinner } from '../ui/controls'
import { desktop, useDesktop } from '../app/store'
import { effectivePowerSaving } from '../app/power-saving'
import { photoSendHdInitial, photoSendHdRemembered, photoSendMode, photoSendSpec, reencodedPhotoType, videoSendPreset, type PhotoSendChoice } from '../../../shared/photo-quality'
import { Toggle } from '../settings/settings-box'
import { prepareChatPhoto } from '../photos/prepare-chat-photo'
import { showPhotoEditor, type PhotoEdit } from '../media/photo-editor'
import { showVideoEditor, type VideoEditValue } from '../media/video-editor'
import { tr } from '../../../shared/i18n'
import { popupMenu, pointFor } from '../ui/popup-menu'
import { canSendSilently } from '../../../shared/silent-send'
import { sendsOnEnter } from '../../../shared/shortcuts'
import { giveBackFieldText, takeComposerText, takeFieldText, type TakenText } from '../history/composer-text'
import type { DeferredWhen } from '../../../shared/deferred-send'
import { attachmentSendRows, queuedToast } from '../history/deferred-send'

function Preview({ item, url, video }: { item: AttachmentDraft['items'][number]; url?: string; video: VideoFacts | null }) {
  const [failed, setFailed] = useState(false)
  if (item.kind === 'image' && url && !failed) return <img src={url} alt={item.name} onError={() => setFailed(true)} />
  // Telegram's send box shows a video by its frame and length.
  if (item.kind === 'video' && video) return <>
    {video.thumb ? <img src={`data:image/jpeg;base64,${video.thumb}`} alt={item.name} /> : <span className="send-files-icon"><Film size={28} /></span>}
    <span className="send-files-duration">{formatDuration(Math.round(video.duration))}</span>
  </>
  return <span className="send-files-icon">{item.kind === 'file' ? <FileIcon size={28} /> : item.kind === 'video' ? <Film size={28} /> : <ImageIcon size={28} />}</span>
}

// What the box sends through: a chat's outbox, or an inquiry room's own send.
// send: one message — a mixed selection (B518) calls it once for each of its messages, in order, `first` for the first.
// editImage: Editor::PhotoEditor's result replaces the staged picture (a chat's send box only), and answers the address the
// edited picture is read at; restoreImage puts the picture as picked back («원래대로»).
// editVideo: Editor::VideoEditor's part and quality, cut again from the picked file by the Mac helper.
// B365: `highQuality` — this sender re-encodes photos at the box's «고화질» pick (a chat's); a 1:1 inquiry's has its own size.
// Review 11:4x S3 · 12:3x: `silent` — this sender can send «무음 전송» (a chat's, and a 1:1 inquiry's).
// caption · giveBack (P2 gaps 11-27 #4): the words the box starts from, taken from the chat's field, and how they go back
// to it when the box closes unsent (tdesktop SendFilesBox setCancelledCallback, history_widget.cpp:8022-8033).
// Contract attach-schedule: `chat` — a chat's box, whose send menu is the field's (attachmentSendRows); `later` goes to its queue.
export interface AttachmentSender { caption?: string; giveBack?(back?: string): Promise<void>; send(caption: string, itemIds: string[], video: VideoFacts | null, options?: { hd: boolean; first?: boolean; more?: boolean; silent?: true; later?: DeferredWhen }): Promise<void>; discard(): void; sendWords?(text: string, options: { silent?: true; later?: DeferredWhen }): Promise<void>; highQuality?: true; silent?: true;
  chat?: { accountUid: string; chatId: string };
  editImage?(itemId: string, bytes: Uint8Array): Promise<string>; restoreImage?(itemId: string): Promise<string>; editVideo?(itemId: string, value: VideoEditValue, overlay: Uint8Array | null): Promise<string> }

// B518: what the box's edits were — kept for a box opened again, so each item opens again with its own.
interface SendFilesEdits { urls: Record<string, string>; photos: Record<string, PhotoEdit>; videos: Record<string, VideoEditValue> }
// What a box opened again after its send failed starts from: the same text, the items not yet sent, and why it failed.
// silent: the send was «무음 전송» (self-review silent F2) — the box opened again goes on as it was chosen.
// later: self-review #2 — a scheduled send refused partway opens again still scheduled, as `silent` stays silent.
// offset: review 11-21 11:0x — the reopened box's first group is the selection's group of that number, so its +ms stays after
// those already queued (no two at one time; a group that did go in is the same press when pressed again).
export interface SendFilesRetry { caption: string; itemIds: string[]; error: string; hd?: boolean; edits?: SendFilesEdits; silent?: true; later?: DeferredWhen; offset?: number }

function SendFilesBox({ draft, sender, close, sent, retry, onCaption }: { draft: AttachmentDraft; sender: AttachmentSender; close(): void; sent(): void; retry?: SendFilesRetry; onCaption?(value: string): void }) {
  const items = retry ? draft.items.filter(item => retry.itemIds.includes(item.id)) : draft.items
  // B518 (iOS MediaPreviewView, Telegram's picker grid): with more than one item, each tile is opened for editing by a
  // click, and the round mark at its top right chooses whether it goes; a single item keeps its edit button.
  const grid = items.length > 1
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(items.map(item => item.id)))
  const going = items.filter(item => chosen.has(item.id))
  const [caption, setCaption] = useState(retry?.caption ?? sender.caption ?? '')
  // The caption as it stands is what goes back if the box closes unsent (send_files_box.cpp:2544-2553).
  useEffect(() => { onCaption?.(caption) }, [caption, onCaption])
  // P2 gaps-69 B3 (:2074-2075 setSubmitSettings(sendSubmitWay)): Enter in the caption follows «Enter로 보내기».
  const platform = useDesktop(snapshot => snapshot?.platform ?? 'unsupported'), enterToSend = useDesktop(snapshot => snapshot?.preferences.enterToSend ?? true)
  // B365: «고화질», from the last pick or the setting's default; settings «압축» or power saving's compression sends small.
  const choice = photoChoice()
  const [hd, setHd] = useState(retry?.hd ?? photoSendHdInitial(choice))
  const compressing = choice.photoSendQuality === 'compressed' || effectivePowerSaving('compressMediaUploads')
  const hdOffered = sender.highQuality === true && going.some(item => item.kind === 'image' && !/\.gif$/i.test(item.name))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(retry?.error ?? '')
  // B323: a picture edited here is shown from the staged file that replaced it (its address after the edit) — the page's
  // policy refuses blob: copies. B518: each edit is kept as what it was, and the editor opens it again over the item as
  // picked (originalUrl), as tdesktop's does with an item's modifications.
  const [urls, setUrls] = useState<Record<string, string>>(retry?.edits?.urls ?? {})
  const [photoEdits, setPhotoEdits] = useState<Record<string, PhotoEdit>>(retry?.edits?.photos ?? {})
  const [videoEdits, setVideoEdits] = useState<Record<string, VideoEditValue>>(retry?.edits?.videos ?? {})
  // Each video is read once at each address it has; sending waits for it, and sends without it if it cannot be read.
  // B323-c: after an edit the video is read at the address the edit gave it, past the media cache.
  const [facts, setFacts] = useState<Record<string, VideoFacts | null>>({})
  const reading = useRef<Record<string, { url: string; facts: Promise<VideoFacts | null> }>>({})
  const mounted = useRef(true)
  useEffect(() => () => { mounted.current = false }, [])
  useEffect(() => {
    for (const item of draft.items) {
      const url = item.kind === 'video' ? urls[item.id] ?? item.previewUrl : undefined
      if (!url || reading.current[item.id]?.url === url) continue
      const read = readVideoFacts(url)
      reading.current[item.id] = { url, facts: read }
      setFacts(current => ({ ...current, [item.id]: null }))
      void read.then(value => { if (mounted.current && reading.current[item.id]?.url === url) setFacts(current => ({ ...current, [item.id]: value })) })
    }
  }, [draft, urls])
  // P2 gaps-41 F2 (send_files_box.cpp:2404-2418): several files are titled with how many.
  const title = draft.kind === 'file' ? items.length > 1 ? tr('파일 {0}개', [items.length]) : tr('파일 보내기') : grid ? overviewTitle(items) : items[0]?.kind === 'video' ? tr('동영상 보내기') : tr('사진 보내기')

  const photoEditable = (item: AttachmentDraft['items'][number]): boolean => item.kind === 'image' && Boolean(sender.editImage) && Boolean(item.originalUrl ?? item.previewUrl) && !/\.gif$/i.test(item.name)
  // Windows has no video helper (index.ts sets the compressor on a Mac only): a video there has no original to cut from.
  const videoEditable = (item: AttachmentDraft['items'][number]): boolean => item.kind === 'video' && Boolean(sender.editVideo) && Boolean(item.originalUrl)
  function edit(item: AttachmentDraft['items'][number]): void {
    if (busy) return
    if (photoEditable(item)) {
      showPhotoEditor(item.originalUrl ?? urls[item.id] ?? item.previewUrl!, photoEdits[item.id] ?? null, async result => {
        const url = result ? await sender.editImage!(item.id, result.bytes) : sender.restoreImage ? await sender.restoreImage(item.id) : null
        if (url) setUrls(current => ({ ...current, [item.id]: url }))
        setPhotoEdits(current => { const next = { ...current }; if (result) next[item.id] = result.edit; else delete next[item.id]; return next })
      })
    } else if (videoEditable(item)) {
      showVideoEditor(item.originalUrl!, videoEdits[item.id] ?? null, videoSendPreset(desktop.value?.preferences.videoSendQuality ?? 'auto', effectivePowerSaving('compressMediaUploads')), async (value, overlay) => {
        const url = await sender.editVideo!(item.id, value, overlay)
        setVideoEdits(current => ({ ...current, [item.id]: value })); setUrls(current => ({ ...current, [item.id]: url }))
      }, { quality: !grid })
    }
  }
  const editedItem = (item: AttachmentDraft['items'][number]): boolean => item.kind === 'image' ? Boolean(photoEdits[item.id]) : videoEdits[item.id]?.edited === true
  function toggle(itemId: string): void {
    setChosen(current => { const next = new Set(current); if (next.has(itemId)) next.delete(itemId); else next.add(itemId); return next })
  }

  // B295: tdesktop's box hands the send over and closes at once (SendFilesBox::send → _confirmedCallback, then closeBox,
  // send_files_box.cpp:2704-2706). From the press the send is the account's: the box closes, the send runs as a tracked
  // write (quitting waits for it, drafts.ts), and a send refused before it is queued opens the box again as it was, with why.
  // B518: a mixed selection goes as several messages in its order (sendGroups) — photos that follow one another as one
  // album, each video on its own — the words with the first that can carry them, or before the files (sendSteps, #653). One that is
  // refused stops the rest: the box opens again with the items not yet sent, and the words only if they did not go.
  // Review 11:4x S3: «무음 전송» from the send button's menu (send_files_box.cpp:1059-1067) sends every message silently.
  // Contract attach-schedule 2 단계 (review 10:2x): any selection — an album is one queued message, a mixed one a queued
  // message per group (sendGroups), the same time and each group a millisecond after the one before.
  const offset = retry?.offset ?? 0
  function send(silent = retry?.silent === true, later = retry?.later): void {
    if (busy || !going.length) return
    setBusy(true)
    const text = caption, pick = hd, groups = draft.kind === 'media' || draft.kind === 'file' ? sendGroups(going) : [going.map(item => item.id)]
    const edits: SendFilesEdits = { urls, photos: photoEdits, videos: videoEdits }
    const steps = sendSteps(groups, draft.items, text)
    sent(); close()
    let at = 0
    void trackWrite((async () => {
      for (; at < steps.length; at++) {
        const { group, caption: words } = steps[at]!, how = { ...(silent ? { silent: true as const } : {}),
          ...(later ? { later: { kind: later.kind, scheduledAt: later.scheduledAt === null ? null : later.scheduledAt + offset + at } } : {}) }
        if (!group) {
          if (!sender.sendWords) throw new Error(tr('첨부를 보내지 못했습니다.'))
          await sender.sendWords(words, how); continue
        }
        const first = draft.items.find(item => item.id === group[0])
        const video = first?.kind === 'video' ? await (reading.current[first.id]?.facts ?? Promise.resolve(null)) : null
        await sender.send(words, group, video, { hd: pick, first: at === 0, more: at < groups.length - 1, ...how })
      }
      if (later) queuedToast(later)
    })()).catch(reason => { const left = steps.slice(at); showAttachmentBox(draft, sender, { caption: left.map(step => step.caption).join(''), itemIds: left.flatMap(step => step.group ?? []), hd: pick, edits, ...(silent ? { silent: true as const } : {}), ...(later ? { later, offset: offset + at } : {}),
      error: errorText(reason, tr('첨부를 보내지 못했습니다.')) }) })
  }
  return <Box title={title} width={420} onClose={busy ? undefined : close} buttons={<>
    <button className="button flat" disabled={busy} onClick={close}>{tr('취소')}</button>
    <button className="button flat" data-autofocus={draft.kind === 'file' ? true : undefined} disabled={busy || !going.length} onClick={() => send()}
      onContextMenu={event => { event.preventDefault(); if (busy || !going.length) return
        if (sender.chat) popupMenu.open(pointFor(event, event.currentTarget), attachmentSendRows(sender.chat.accountUid, sender.chat.chatId, true, (quiet, later) => send(quiet, later)))
        else if (sender.silent) popupMenu.open(pointFor(event, event.currentTarget), [{ label: tr('무음 전송'), icon: <BellOff size={18} />, onSelect: () => send(true) }]) }}>{busy ? <Spinner size={14} /> : null}{tr('보내기')}</button>
  </>}>
    <div className={`send-files-grid${draft.kind === 'file' ? ' files' : ''}`}>
      {items.map(item => {
        const editable = photoEditable(item) || videoEditable(item), on = chosen.has(item.id)
        return <div key={item.id} className={`send-files-item${grid && editable ? ' editable' : ''}${grid && !on ? ' left-out' : ''}`}
          {...(grid && editable ? { role: 'button', tabIndex: 0, 'aria-label': tr('{0} 편집', [item.name]),
            onClick: () => edit(item), onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); edit(item) } } } : {})}>
          <Preview key={urls[item.id] ?? 'staged'} item={item} url={urls[item.id] ?? item.previewUrl} video={facts[item.id] ?? null} />
          {grid ? <>
            <button type="button" className={`send-files-check${on ? ' on' : ''}`} role="checkbox" aria-checked={on} aria-label={tr('{0} 선택', [item.name])} disabled={busy}
              onClick={event => { event.stopPropagation(); toggle(item.id) }} onKeyDown={event => event.stopPropagation()}>{on && <Check size={14} />}</button>
            {editedItem(item) && <span className="send-files-edited" title={tr('편집함')} aria-label={tr('편집함')}><Pencil size={11} /></span>}
          </> : editable && <button className="send-files-edit" aria-label={tr('{0} 편집', [item.name])} disabled={busy} onClick={() => edit(item)}>
            {item.kind === 'video' ? <Scissors size={13} /> : <Pencil size={13} />}</button>}
          {(draft.kind === 'file' || item.kind === 'file') && <span className="send-files-name"><strong className="ellipsis">{item.name}</strong><small>{bytes(item.size)}</small></span>}
        </div>
      })}
    </div>
    {grid && draft.kind !== 'file' && <p className="send-files-chosen">{overviewChosen(items, going.length)}</p>}
    {draft.kind !== 'file' && <label className="field"><span>{tr('설명')}</span><textarea rows={2} maxLength={3000} value={caption} disabled={busy} placeholder={tr('설명 추가')} data-autofocus onChange={event => setCaption(event.target.value)}
      onKeyDown={event => { if (sendsOnEnter(event.nativeEvent, platform, enterToSend)) { event.preventDefault(); send() } }} /></label>}
    {hdOffered && <Toggle label={tr('고화질')} detail={compressing ? tr('절전·압축 중에는 작게 보내요') : tr('긴 변 2560px까지')}
      checked={hd && !compressing} disabled={busy || compressing} onChange={setHd} />}
    {error && <p className="box-error" role="alert">{error}</p>}
  </Box>
}

export function showAttachmentBox(draft: AttachmentDraft, sender: AttachmentSender, retry?: SendFilesRetry): void {
  // Closing the box lets the selection go only if «보내기» was not pressed: a pressed one belongs to its send.
  let delivered = false, given = false, latest: string | undefined
  const onCaption = (value: string): void => { latest = value }
  const giveBack = async (): Promise<void> => sender.giveBack?.(latest ?? (retry ? retry.caption : undefined))
  // P2 gaps-69 B2 (send_files_box.cpp:890 setCloseByOutsideClick(false)): a click outside does not throw the files away.
  const layer = controller.showLayer(close => <SendFilesBox draft={draft} sender={sender} close={close} sent={() => { delivered = true }} retry={retry} onCaption={onCaption} />, {
    onClose: () => { heldWords.delete(leave); if (!delivered) { sender.discard(); if (!given) void giveBack().catch(() => {}) } }, keepOnOutsideClick: true
  })
  // Quitting or restarting for an update with the box open closes it, as the lock does: its words are the chat's draft again. They are given back
  // first: words that could not be written stay in the box, to be copied, and the quit stops (#442 D1).
  const leave = async (): Promise<void> => { if (!delivered && !given) { await giveBack(); given = true } controller.closeLayer(layer) }
  heldWords.add(leave)
}

export function showSendFilesBox(accountUid: string, chatId: string, draft: AttachmentDraft, reply: () => ReplyBinding | null, restore?: TakenText | null): void {
  const taken = restore === undefined ? takeComposerText(accountUid, chatId, draft.kind) : null
  let alone: { text: string; id: string } | null = null
  showAttachmentBox(draft, {
    // P2 gaps 11-27 #4: the field's words are the caption the box starts from, and come back if it closes unsent.
    ...(taken ? { caption: taken.text, giveBack: (back?: string) => taken.giveBack(back) }
      // P2 gaps-6 #5: a long paste's file took the field's words with it; they only come back if the box closes unsent.
      : restore ? { giveBack: () => restore.giveBack() }
      : draft.kind !== 'file' ? { giveBack: async (back?: string) => { if (back !== undefined) await giveBackFieldText(accountUid, chatId, back) } } : {}),
    ...(canSendSilently(accountUid, chatId) ? { silent: true as const } : {}),
    highQuality: true, chat: { accountUid, chatId },
    send: async (caption, itemIds, video, options) => {
      const choice = photoChoice(), hd = options?.hd ?? photoSendHdInitial(choice), first = options?.first !== false
      // B518: the press is the first message's; the rest of a mixed selection stays the send's (outbox.enqueueAttachment).
      if (first) await window.morse.pressAttachment(accountUid, chatId, draft.id)
      const photos = itemIds.filter(itemId => draft.items.find(item => item.id === itemId)?.kind === 'image')
      if (photos.length) await reencodePhotos(accountUid, chatId, draft, photos, photoSendMode(choice, hd))
      // backlog #219 (tdesktop one SendAction for every group, history_widget.cpp:8061 · :8080-8084): the reply goes with every
      // message of the send; the device queue keeps it drafted while more of them follow (`more`) and spends it with the last.
      await trackWrite(window.morse.sendAttachment(accountUid, chatId, draft.id, caption, itemIds, reply(), video, options?.silent === true, options?.later, options?.more === true))
      // B365: the pick is kept for the next box once the photos are on their way (tdesktop saves SendFilesWay on send).
      if (photos.length) {
        const keep = photoSendHdRemembered(choice, hd)
        if (keep !== choice.photoSendHd) void window.morse.updatePreferences({ photoSendHd: keep }).catch(() => {})
      }
    },
    // #653: words no message of the selection can carry, before its files: pressed as the first of them would be, the reply with them. The
    // same words pressed again after an error are the same message.
    sendWords: async (text, options) => {
      await window.morse.pressAttachment(accountUid, chatId, draft.id)
      if (alone?.text !== text) alone = { text, id: crypto.randomUUID().toUpperCase() }
      const { id } = alone, binding = reply()
      if (options.later) await trackWrite(window.morse.sendDeferred(accountUid, { chatId, messageId: id, ...options.later, text, silent: options.silent === true, reply: binding }))
      else await trackWrite(window.morse.sendText(accountUid, chatId, text, id, binding, options.silent === true))
    },
    discard: () => { void window.morse.discardAttachment(accountUid, draft.id).catch(() => {}) },
    editImage: async (itemId, bytes) => addressOf(await window.morse.replaceAttachmentImage(accountUid, chatId, draft.id, itemId, bytes), itemId),
    restoreImage: async itemId => addressOf(await window.morse.restoreAttachmentImage(accountUid, chatId, draft.id, itemId), itemId),
    editVideo: async (itemId, value, overlay) =>
      addressOf(await window.morse.editAttachmentVideo(accountUid, chatId, draft.id, itemId, { start: value.start, end: value.end, preset: value.preset, ...(overlay ? { overlay } : {}), ...(value.crop ? { crop: value.crop.part } : {}) }), itemId)
  })
}
function addressOf(next: AttachmentDraft, itemId: string): string {
  const url = next.items.find(item => item.id === itemId)?.previewUrl
  if (!url) throw new Error(tr('첨부 선택이 해제되었습니다. 파일을 다시 선택해 주세요.'))
  return url
}

// HistoryWidget::canSendFiles / confirmSendingFiles: a picture on the clipboard goes through the same box a picked or
// dropped one does. It has no file on disk, so its bytes travel instead of a path.
export async function pasteFiles(accountUid: string, chatId: string, files: File[], reply: () => ReplyBinding | null): Promise<void> {
  try {
    const draft = await window.morse.pasteAttachments(accountUid, chatId, files)
    showSendFilesBox(accountUid, chatId, draft, reply)
  } catch (reason) { controller.toast(errorText(reason, tr('붙여넣은 사진을 첨부하지 못했습니다.')), 'error') }
}
// P2 gaps-6 #5 (tdesktop CheckLargeTextPaste → sendTextAsFile, history_widget.cpp:625-640 · :1611-1627): the field's text with
// the paste in it goes as «message.txt» through the files box; the field is emptied, and given back if the box closes unsent.
export async function pasteTextFile(accountUid: string, chatId: string, text: string, reply: () => ReplyBinding | null): Promise<void> {
  try {
    const draft = await window.morse.pasteTextFile(accountUid, chatId, text)
    if (draft) showSendFilesBox(accountUid, chatId, draft, reply, takeFieldText(accountUid, chatId))
  } catch (reason) { controller.toast(errorText(reason, tr('첨부를 준비하지 못했습니다.')), 'error') }
}
export async function pickFiles(accountUid: string, chatId: string, mode: AttachmentPickMode, reply: () => ReplyBinding | null): Promise<void> {
  try {
    const draft = await window.morse.pickAttachment(accountUid, chatId, mode)
    if (draft) showSendFilesBox(accountUid, chatId, draft, reply)
  } catch (reason) { controller.toast(errorText(reason, tr('첨부를 준비하지 못했습니다.')), 'error') }
}

// iOS PhotoSendQuality: each photo goes out as a JPEG at the chosen size (an animated GIF keeps its bytes).
function photoChoice(): PhotoSendChoice {
  const preferences = desktop.value?.preferences
  return { photoSendQuality: preferences?.photoSendQuality ?? 'auto', photoSendHd: preferences?.photoSendHd ?? null }
}
async function reencodePhotos(accountUid: string, chatId: string, draft: AttachmentDraft, itemIds: string[], mode: PhotoSendChoice['photoSendQuality']): Promise<void> {
  const spec = photoSendSpec(mode, effectivePowerSaving('compressMediaUploads'))
  for (const itemId of itemIds) {
    const item = draft.items.find(value => value.id === itemId)
    if (!item?.previewUrl) continue
    const response = await fetch(item.previewUrl, { cache: 'no-store' })
    if (!response.ok || !reencodedPhotoType(response.headers.get('Content-Type') ?? '')) continue
    const prepared = await prepareChatPhoto(new Uint8Array(await response.arrayBuffer()), spec)
    try { await window.morse.replaceAttachmentImage(accountUid, chatId, draft.id, itemId, prepared) } finally { prepared.fill(0) }
  }
}
