// The boxes no press leads to with the made-up account (#983): what each is given, what main answers it, and what the account has beside it.
// `everyScreenOpen('dark', ['box:ForwardOptionsBox'], [380, 480])` shows one by itself (every-screen.ts).
const me = 'harness-me', chat = 'harness-chat', hour = 3600000, day = 24 * hour
const picture = (hue: number, width = 800, height = 600): string => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="hsl(${hue} 55% 60%)"/><circle cx="50%" cy="40%" r="18%" fill="hsl(${hue} 60% 78%)"/></svg>`)}`
const longName = '이름이 아주 길어서 한 줄에 다 들어가지 않는 것을 보려고 길게 적은 이름', none = (): void => {}, later = (): Promise<void> => new Promise(() => {})
const channel = { id: 'ch-mine', name: '내 채널', restricted: false, version: '1:0', publicSharing: null, hasAvatar: false, hasCover: false, avatar: null, cover: null, status: 'ready', owned: true, tags: [], description: '', discussion: null, subscriptionListed: true,
  access: { joinPolicy: { value: 'open', origin: 'stored' }, chatMode: { value: 'broadcast', origin: 'stored' }, historyVisible: { value: true, origin: 'stored' }, category: 'it', publicFlag: true, visibilityConflict: false },
  editableAccess: { type: 'public', joinPolicy: 'open', chatMode: 'broadcast', historyVisible: true, category: 'it' }, subscriberCount: 1234 }
const text = (index: number, own: boolean, body: string, more: object = {}): object => ({ id: `p-${index}`, senderId: own ? me : 'harness-peer', senderName: own ? '나' : '상대', kind: 'text', text: body, version: '1:0', position: { seconds: 1750000000 + index * 60, nanoseconds: 0, id: `p-${index}` }, reactions: {}, own, ...more })
const session = (id: string, current: boolean, name: string, platform: string): object => ({ id, deviceModel: name, appName: 'Morse', appVersion: '0.241.65', systemVersion: platform === 'ios' ? 'iOS 26.2' : 'macOS 26.1', platform, lastSeenAt: Date.now() - 5 * 60000, createdAt: Date.now() - 12 * day, current, qr: null, ip: '' })
const stickers = Array.from({ length: 23 }, (_, index) => ({ id: `s-${index}`, kind: 'image', path: `x/${index}`, emoji: '😀', bytes: 9000 }))
const pack = { id: 'pack-1', ownerUid: 'someone', title: '고양이의 하루', items: stickers }
const link = (token: string, title: string, more: object = {}): object => ({ token, url: `https://morse.example/g/${token}`, title, createdAt: Date.now() - day, expiresAt: null, usageLimit: 0, usedCount: 3, revoked: false, ...more })
const lock = { appLock: { enabled: true, locked: false, autoLock: 300, systemUnlock: 'touch-id', systemUnlockEnabled: false, systemUnlockAllowed: true } }
// Four seconds drawn by the page itself; a recording does not say how long it is, so showBox does.
async function film(width: number, height: number): Promise<string> {
  const canvas = document.createElement('canvas'), paint = canvas.getContext('2d')!; canvas.width = width; canvas.height = height
  const parts: Blob[] = [], recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm;codecs=vp8' }); recorder.ondataavailable = event => { parts.push(event.data) }
  const draw = setInterval(() => { const at = performance.now() / 10; paint.fillStyle = `hsl(${at % 360} 50% 55%)`; paint.fillRect(0, 0, width, height); paint.fillStyle = '#fff'; paint.fillRect(at % width, height / 2 - 20, 40, 40) }, 50)
  recorder.start(); await new Promise(resolve => setTimeout(resolve, 4000)); await new Promise(resolve => { recorder.onstop = resolve; recorder.stop() }); clearInterval(draw)
  return URL.createObjectURL(new Blob(parts, { type: 'video/webm' }))
}
let drawn: Promise<string> | null = null
const many = Array.from({ length: 30 }, (_, at) => ({ uid: `reader-${at}`, name: `읽은 사람 ${at + 1}`, readAt: Date.now() - at * 60000 }))
type Page = Window & typeof globalThis
type Held = { calls: { method: string; args: unknown[] }[]; extra: Record<string, unknown>; answers: Record<string, unknown>; refresh(): void }
const held = (page: Page): Held => (page as unknown as { __harness: Held }).__harness, soon = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
// A picture as a file has it: PNG, for what reads its bytes.
function drawing(width: number, height: number, hue = 200): HTMLCanvasElement {
  const canvas = document.createElement('canvas'), paint = canvas.getContext('2d')!; canvas.width = width; canvas.height = height
  paint.fillStyle = `hsl(${hue} 55% 60%)`; paint.fillRect(0, 0, width, height); paint.fillStyle = `hsl(${hue} 60% 78%)`; paint.beginPath(); paint.arc(width / 2, height * .4, Math.min(width, height) * .2, 0, 7); paint.fill()
  return canvas
}
// A made-up microphone and camera: a quiet tone kept inside the page and a drawn picture. The real ones are never asked for.
function devices(page: Page): void {
  Object.defineProperty(page.navigator, 'mediaDevices', { configurable: true, value: {
    enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'a', label: 'a', groupId: '' }, { kind: 'videoinput', deviceId: 'v', label: 'v', groupId: '' }], addEventListener: none, removeEventListener: none,
    getUserMedia: async (asked: MediaStreamConstraints) => {
      const context = new page.AudioContext(), out = context.createMediaStreamDestination(), tone = context.createOscillator(), gain = context.createGain()
      gain.gain.value = .3; tone.connect(gain).connect(out); tone.start(); if (!asked.video) return out.stream
      const canvas = page.document.createElement('canvas'), paint = canvas.getContext('2d')!; canvas.width = 1280; canvas.height = 720
      const draw = (): void => { const at = page.performance.now() / 10; paint.fillStyle = `hsl(${at % 360} 50% 55%)`; paint.fillRect(0, 0, 1280, 720); paint.fillStyle = '#fff'; paint.fillRect(400 + at % 400, 300, 90, 90) }
      draw(); page.setInterval(draw, 40)
      return new page.MediaStream([...canvas.captureStream(25).getVideoTracks(), ...out.stream.getAudioTracks()])
    } } })
}
// The room with «상대», and its record button pressed from the keyboard: recording from the start, locked (#899).
async function record(page: Page): Promise<string | null> {
  const row = [...page.document.querySelectorAll<HTMLElement>('.dialog-row')].find(each => each.textContent?.startsWith('상')); row?.click()
  for (let turn = 0; turn < 60 && !page.document.querySelector('.compose-mic'); turn++) await soon(50)
  await soon(300); const button = page.document.querySelector('.compose-mic'); if (!button) return 'no record button'
  button.dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); await soon(1600)
  return page.document.querySelector('.compose-mic') ? 'it does not record' : null
}
const stopped = async (page: Page): Promise<string | null> => {
  const said = await record(page); if (said) return said
  const stop = page.document.querySelectorAll<HTMLButtonElement>('.voice-record-bar .icon-button')[1]; if (!stop) return 'no stop'
  stop.click(); await soon(1500); return null
}
const files = (kind: string, items: object[]): object => ({ accountUid: me, close: none, sent: none, draft: { id: 'draft', chatId: chat, name: '사진.jpg', kind, size: 812345, items },
  sender: { caption: '', chat: { accountUid: me, chatId: chat }, highQuality: true, silent: true, send: later, giveBack: async () => {}, editImage: later, restoreImage: later, editVideo: later } })
const shot = (id: string, hue: number, name = '사진.jpg'): object => ({ id, name, kind: 'image', size: 812345, previewUrl: picture(hue), originalUrl: picture(hue) })
const memberRows = [['m-1', '민지'], ['m-2', longName], ['m-3', null]].map(([uid, name]) => ({ uid, version: '1:0', name, handle: name ? 'morse_id' : null, subscribed: { seconds: 1750000000, nanoseconds: 0, id: uid }, requested: { seconds: 1750000000, nanoseconds: 0, id: uid }, photo: null }))
// The list the box asked for by its own number, as main puts it in the snapshot.
const listed = (method: string, key: string, rows: object) => async (page: Page): Promise<null> => {
  const its = held(page), asked = its.calls.filter(call => call.method === method).at(-1)?.args[1] as object
  its.extra = { ...its.extra, channels: { status: 'ready', items: [channel], message: '', [key]: { ...asked, status: 'ready', message: '', ...rows } } }; its.refresh(); await soon(200); return null
}
// name '': no part of its own, the window itself with what the account has beside it. before · after: what is done to the page around it; words back = what went wrong.
export interface OneBox { props?: object | (() => Promise<object>); answers?: Record<string, unknown>; extra?: Record<string, unknown>; name?: string; before?(page: Page): void; after?(page: Page): Promise<string | null> }
export const boxes: Record<string, OneBox> = {
  DiscussionBansBox: { props: { accountUid: me, channelId: 'ch-mine' }, answers: { discussionBans: [{ uid: 'out-1', name: '민지' }, { uid: 'out-2', name: longName }, { uid: 'out-3', name: '' }, ...many.slice(0, 9).map((one, at) => ({ uid: `out-${at + 4}`, name: one.name }))] } },
  InquiryBansBox: { props: { accountUid: me, channelId: 'ch-mine' }, answers: { inquiryBans: [{ uid: 'out-1', name: '민지' }, { uid: 'out-2', name: longName }, { uid: 'out-3', name: '' }] } },
  NamePromptBox: { props: { accountUid: me, profile: { status: 'ready', name: '', bio: '', userId: '', version: '1:0', photo: null } } },
  InquiryAutoDeleteBox: { props: { accountUid: me, request: { requestId: 'r', inquiryId: 'ch-a_harness-me' }, initial: { seconds: 0 } } },
  BackupCodeBox: { props: { code: 'ABCD-EFGH-JKLM-NPQR', userId: 'morse_user', notice: null } },
  ChannelForwardBox: { props: { accountUid: me, share: { channelId: 'ch-a', post: { id: 'cpost-2', revision: 'a' } } }, answers: { channelForwardTargets: [{ chatId: `memo_${me}`, title: '나와의 채팅', kind: 'direct', preview: '' }, { chatId: chat, title: longName, kind: 'direct', preview: '메시지 149' }, { chatId: 'g', title: '시험 그룹', kind: 'group', preview: '사진', memberCount: 12 }] } },
  ForwardOptionsBox: { props: { accountUid: me, draft: { chatId: chat, sourceChatId: 'g', revision: 1, count: 3, senders: 2, captions: 1, drop: null, from: '상대', text: '전달할 글' } },
    answers: { forwardDraftPreview: [text(1, false, '첫 줄입니다'), text(2, false, `조금 더 긴 글입니다. ${'한 줄에 다 들어가지 않는 글입니다. '.repeat(3)}`), text(3, true, 'https://example.com')] } },
  GroupInviteLinkBox: { props: { accountUid: me, chatId: chat, owner: true, people: ['harness-peer', 'harness-friend'] } },
  NewMemberHistoryBox: { props: { accountUid: me, chatId: chat, gone: none } },
  GroupInviteLinksBox: { props: { accountUid: me, chatId: chat }, answers: { listGroupInvites: [link('abcdefgh', ''), link('two', '회사 사람들에게 보낸 아주 긴 이름의 초대 링크', { expiresAt: Date.now() + day, usageLimit: 10 }), link('old', '지난 모임', { expiresAt: Date.now() - day }), link('gone', '', { revoked: true })] } },
  GroupInviteJoinBox: { props: { accountUid: me, token: 'abcdefgh' }, answers: { checkGroupInvite: { name: longName, photoURL: null, memberCount: 128, alreadyMember: false, chatId: null } } },
  CropBox: { props: { source: { bytes: new Uint8Array(1), preview: picture(200, 1200, 800), width: 1200, height: 800 }, shape: 'square', title: '사진 자르기', done: none } },
  LinkQrBox: { props: { name: longName, url: 'https://morse.example/g/abcdefgh', photo: null, kind: 'group' } },
  ChannelAccessBox: { props: { accountUid: me, channel }, extra: { channelAccess: { status: 'ready', busy: false, pending: null, message: '' }, channels: { status: 'ready', items: [channel], message: '' } } },
  EditMessageBox: { props: { initial: '고칠 글입니다', save: later } },
  PermissionsBox: { props: { title: '관리자 지정', label: longName, initial: {}, submitLabel: '지정', submit: later } },
  PostMediaStep: { props: { start: 0, source: (() => { const state = { items: [{ id: '1', url: picture(20) }, { id: '2', url: picture(140, 600, 1000), video: { progress: null, width: 600, height: 1000, window: { duration: 143, start: 12, chosen: false } } }, { id: '3', url: picture(260), video: { progress: .4 } }], picking: false, max: 10 }; return { get: () => state, subscribe: () => none, remove: none, add: none, windowStart: none, useWindow: none } })() } },
  ChannelStoryComposer: { props: { accountUid: me, channel: { id: 'ch-mine', name: '내 채널', avatar: null } } },
  ScheduleBox: { props: { title: '예약 전송', onPick: none } },
  DeferredListBox: { props: { actions: { drop: later, retry: later }, useItems: () => [{ id: '1', kind: 'scheduled', text: '내일 아침에 보낼 글입니다. '.repeat(4), scheduledAt: Date.now() + 9 * hour, status: 'waiting', retry: false }, { id: '2', kind: 'online', text: '접속하면 보낼 글', scheduledAt: null, status: 'checking', retry: false, silent: true },
    { id: '3', kind: 'scheduled', text: '', scheduledAt: Date.now() + day, status: 'waiting', retry: false, media: { kind: 'image', count: 3 } }, { id: '4', kind: 'online', text: '못 간 글', scheduledAt: null, status: 'failed', retry: true, refusal: 'recipientHidden' }, { id: '5', kind: 'scheduled', text: '', scheduledAt: Date.now() + day, status: 'late', retry: false, media: { kind: 'file', name: '아주 긴 이름의 파일 이름이 한 줄에 다 들어가지 않는 보고서 마지막.pdf' } }] } },
  ReadersBox: { props: { accountUid: me, chatId: chat, messageId: 'm', people: true }, answers: { messageReaders: [{ uid: 'harness-peer', name: longName, readAt: Date.now() - hour }, { uid: 'harness-friend', name: '친구 둘', readAt: null }] } },
  PeerBlockBox: { props: { accountUid: me, dialog: { id: chat, title: longName, participantUids: [me, 'harness-peer'] }, peerUid: 'harness-peer' } },
  PinTypeBox: { props: { accountUid: me, chatId: chat, messageId: 'm', canPinAll: true } },
  PinLimitBox: { props: { limit: 100 } },
  DestinationBox: { props: { accountUid: me, choose: none }, answers: { ownedStickerPacks: [{ ...pack, ownerUid: me }, { ...pack, id: 'pack-2', title: longName, items: stickers.slice(0, 4) }] } },
  StickerPackSheet: { props: { accountUid: me, target: { kind: 'chat', chatId: chat } }, extra: { stickerPack: { status: 'ready', pack, highlighted: 's-2', installed: false, busy: false, message: '' } } },
  ForumBox: { props: { accountUid: me, chatId: chat, owner: true } },
  ContactDetailsBox: { props: { accountUid: me, requestId: 'r', profile: { requestId: 'r', uid: 'harness-peer', status: 'ready', contact: true, displayName: '상대', originalName: '상대의 이름', contactVersion: '1:0', local: { status: 'ready', nickname: '', note: '모임에서 만남', version: 'v' }, personalPhoto: { status: 'ready', version: 'v', photoId: null }, visibility: 'visible', photoShown: true, userId: 'peer_id', bio: '', personalChannelId: '', message: '' } } },
  MemberRightsBox: { props: { accountUid: me, request: { requestId: 'r', chatId: chat, version: '1:0' }, initial: { pinMessages: true, changeInfo: false } } },
  PersonalChannelBox: { props: { accountUid: me, ownedRequestId: 'o', linkedId: 'ch-mine', pick: none }, extra: { personalChannels: { cards: [], owned: { requestId: 'o', status: 'ready', channels: [{ id: 'ch-mine', name: '내 채널', subscriberCount: 1234, avatar: null }, { id: 'ch-2', name: longName, subscriberCount: 0, avatar: null }] } } } },
  AutoLockBox: { props: {}, extra: lock },
  PasscodeManageBox: { props: {}, extra: lock },
  ProblemReportBox: { props: { accountUid: me }, answers: { problemReportPreview: { token: 't', name: 'morse-problem.txt', text: '2026-12-26 04:00:00 connection ready\n'.repeat(30), count: 30, leftOut: 2, hasMorseId: true, sentToday: 0, perDay: 3 } } },
  MessagePrivacyBox: { props: { accountUid: me }, answers: { messagePrivacy: 'everybody', messagePrivacyOn: true } },
  SessionInfoBox: { props: { session: session('s1', false, `iPhone 17 Pro Max — ${longName}`, 'ios'), terminate: none } },
  SessionTtlBox: { props: { accountUid: me, days: 180, saved: none } },
  BackupCodeChangeBox: { props: { accountUid: me, refused: false }, answers: { backupCodeIdentities: { kinds: ['apple', 'google'], needsProof: true, refused: false } } },
  DeletionPasswordBox: { props: { accountUid: me, hint: '어릴 때 살던 곳', note: '회원 탈퇴를 하려면 2단계 인증 비밀번호를 입력해 주세요.', done: none } },
  TwoStepBox: { props: { accountUid: me }, answers: { twoStepSettings: { available: true, enabled: true, hint: '어릴 때 살던 곳', resetAt: null } } },
  HiddenAudienceBox: { props: { accountUid: me, initial: { requestId: 'r', row: { id: 'story-0', version: '1:0', privacy: 'contacts' } }, refresh: later }, answers: { readStoryHiddenAudience: { outcome: 'ready', current: { hiddenFrom: ['harness-friend'] }, message: '' } } },
  VideoEditor: { props: async () => ({ source: await (drawn ??= film(360, 640)), initial: null, preferred: '1280x720', quality: true, apply: later }) },
  ManyReaders: { name: 'ReadersBox', props: { accountUid: me, chatId: chat, messageId: 'm', people: true }, answers: { messageReaders: many } },
  AccountsLimitBox: { props: { max: 3 } },
  // The large ones the sweep of 0.241.65 did not reach (the review, 12-27): they need a file, a microphone, a camera or a sign-in on its way.
  SendPhoto: { name: 'SendFilesBox', props: files('image', [shot('1', 20)]) },
  SendAlbum: { name: 'SendFilesBox', props: async () => files('media', [...Array.from({ length: 6 }, (_, at) => shot(`${at}`, at * 50)), { id: 'film', name: 'clip.mp4', kind: 'video', size: 5812345, previewUrl: await (drawn ??= film(360, 640)), originalUrl: await drawn }]) },
  SendVideo: { name: 'SendFilesBox', props: async () => files('video', [{ id: 'film', name: 'clip.mp4', kind: 'video', size: 5812345, previewUrl: await (drawn ??= film(360, 640)), originalUrl: await drawn }]) },
  SendDocuments: { name: 'SendFilesBox', props: files('file', [{ id: '1', name: '견적서.pdf', kind: 'file', size: 48213 }, { id: '2', name: `${longName}.xlsx`, kind: 'file', size: 9948213 }]) },
  EventBox: { props: { accountUid: me, chatId: chat } },
  StickerEditor: { props: { accountUid: me, done: none }, answers: { holdLocalPreview: drawing(1200, 800).toDataURL('image/png') }, after: async page => {
    const input = page.document.querySelector<HTMLInputElement>('.box input[type=file]'); if (!input) return 'no file field'
    const png = await new Promise<Blob | null>(resolve => drawing(1200, 800).toBlob(resolve, 'image/png')), move = new page.DataTransfer(); move.items.add(new page.File([await png!.arrayBuffer()], 'a.png', { type: 'image/png' }))
    input.files = move.files; input.dispatchEvent(new page.Event('change', { bubbles: true })); await soon(500); return page.document.querySelector('.crop-zoom') ? null : 'the picture did not come' } },
  PhotoEditor: { props: { source: drawing(1200, 800).toDataURL('image/png'), initial: null, apply: later } },
  VoiceRecordBar: { name: '', before: devices, answers: { beginVoiceCapture: undefined, activateVoiceCapture: undefined }, after: record },
  VoiceHeardBar: { name: '', before: devices, answers: { beginVoiceCapture: undefined, activateVoiceCapture: undefined }, after: stopped },
  VoiceDraftBar: { name: '', answers: { readVoiceDraft: { chatId: chat, revision: 'r', voice: { id: 'v', bytes: 48213, duration: 7.4, sha256: 'a'.repeat(64) } } }, after: async page => { await record(page); return page.document.querySelector('.compose-mic') ? 'no kept voice' : null } },
  RoundVideoRecorder: { name: '', before: page => { devices(page); void (page as unknown as { morse: { updatePreferences(value: object): Promise<unknown> } }).morse.updatePreferences({ recordVideoMessages: true }).then(() => held(page).refresh()) },
    answers: { beginRoundVideo: undefined, activateVoiceCapture: undefined, restRoundVideo: undefined }, after: record },
  PasswordStepPanel: { name: '', extra: { addingAccount: true, authentication: { available: true, phase: 'password', account: null, message: '', password: { hint: '어릴 때 살던 곳', resetAt: null, busy: false, error: '' } } } },
  PasswordRefused: { name: '', extra: { addingAccount: true, authentication: { available: true, phase: 'password', account: null, message: '', password: { hint: longName, resetAt: Date.now() + 6 * day, busy: false, error: '비밀번호가 맞지 않습니다.' } } } },
  InviteBox: { props: { accountUid: me } },
  InviteMade: { name: 'InviteBox', props: { accountUid: me, initialLink: 'https://morse.example/i/abcdefgh12345678' }, answers: { createInviteLink: { token: 'abcdefgh12345678', url: 'https://morse.example/i/abcdefgh12345678', expiresAt: Date.now() + day }, checkInviteLink: { uid: 'x', userId: 'morse_id', displayName: longName, bio: '소개 글입니다' } },
    after: async page => { page.document.querySelector<HTMLButtonElement>('.invite-box .button.secondary.block')?.click(); await soon(200); return page.document.querySelector('.invite-link-card') ? null : 'no link' } },
  InstallingUpdate: {},
  TextEditBox: { props: { title: '이름 바꾸기', label: '이름', initial: longName, maxLength: 64, save: later } },
  ProfileShareBox: { props: { name: longName, userId: 'morse_user', photo: null, own: true } },
  AddContactBox: { props: { accountUid: me, initial: 'morse_id' } },
  TranslateTargetBox: { props: { accountUid: me, room: chat } },
  CategoryEditBox: { props: { accountUid: me, chatId: chat, category: { id: 'c', name: '공지', icon: '📢', color: 0 } } },
  Subscribers: { name: 'ChannelMembersBox', props: { accountUid: me, channel, kind: 'subscribers' }, answers: { openChannelSubscribers: undefined, openChannelAdmins: undefined, closeChannelSubscribers: undefined, closeChannelAdmins: undefined }, after: listed('openChannelSubscribers', 'subscribers', { rows: memberRows, more: true }) },
  JoinRequests: { name: 'ChannelMembersBox', props: { accountUid: me, channel, kind: 'requests' }, answers: { openChannelJoinRequests: undefined, closeChannelJoinRequests: undefined }, after: listed('openChannelJoinRequests', 'joinRequests', { rows: memberRows }) },
  HideFromBox: { props: { accountUid: me, initial: ['harness-peer'], onChange: none } }
}
export async function showBox(page: Window & typeof globalThis, name: string): Promise<string | null> {
  const box = boxes[name], its = page as unknown as { __harness: { extra: object; answers: object; refresh(): void }; __show?(name: string, props: object): Promise<boolean> }
  if (!box) return `${name}?`
  const length = Object.getOwnPropertyDescriptor(page.HTMLMediaElement.prototype, 'duration')!
  Object.defineProperty(page.HTMLMediaElement.prototype, 'duration', { configurable: true, get(this: HTMLMediaElement) { const said = length.get!.call(this) as number; return said === Infinity ? 4 : said } })
  box.before?.(page); Object.assign(its.__harness.answers, box.answers); its.__harness.extra = { ...its.__harness.extra, ...box.extra }; if (box.extra) its.__harness.refresh()
  await new Promise(resolve => setTimeout(resolve, 80))
  if (box.name !== '' && !await its.__show?.(box.name ?? name, typeof box.props === 'function' ? await box.props() : box.props ?? {})) return `${name} is not loaded`
  await soon(120); const wrong = await box.after?.(page); return wrong ? `${name}: ${wrong}` : null
}
