import { createHash } from 'node:crypto'
import type { SendWire } from '../../shared/model'
import { tr } from '../../shared/i18n'
import { noteFields, noteWire } from '../../shared/note-message'
import { bannedNotice, rejectionCode, rejectionUntil, restrictedNotice } from '../../shared/sanctions'

// The Railway server's canonical() (morse-message-authority.js) in its exact field order: the payloadDigest it
// stores must equal this, or a send whose answer was lost is taken for a conflict when it is looked up.
// IDs and transport flags are excluded.
const stringFields = ['stickerId', 'stickerKind', 'stickerSetId', 'encryptedMediaMetadata', 'fileName', 'mediaUrl', 'thumbnailUrl', 'thumbData', 'videoCaption', 'imageCaption', 'categoryId', 'replyToId',
  'replyStoryOwnerName', 'replyStoryThumbData', 'replyStoryOwnerType', 'replyStoryId', 'replyStoryOwnerId', 'replyStoryThumbnailUrl', 'replyStoryMediaType',
  'replyStoryText', 'replyStoryChannelId', 'iv', 'contactShareId', 'pollQuestion', 'locationName', 'eventTitle'] as const
const numberFields = ['replyStoryExpiresAt', 'fileSize', 'videoDuration', 'videoWidthPx', 'videoHeightPx', 'mediaWidthPx', 'mediaHeightPx', 'voiceDuration', 'eventDate'] as const
const arrayFields = ['mediaKeys', 'imageWidthsPx', 'imageHeightsPx', 'voiceWaveform'] as const

export function textDigest(wire: SendWire): string {
  const source = wire as unknown as Record<string, unknown>
  // 서버처럼 payload 에서 종류를 읽는다. 보내는 쪽 타입 합집합이 아직 모르는 종류(연락처·투표)도
  // digest 는 맞게 계산해야 한다 — 서버는 data.type 을 본다.
  const type = typeof source.type === 'string' ? source.type : 'text'
  const canonical: Record<string, unknown> = { type: wire.type, text: wire.text, isSilent: wire.isSilent === true, isEncrypted: source.isEncrypted === true }
  for (const key of stringFields) if (typeof source[key] === 'string') canonical[key] = source[key]
  // 서버는 옛 이름 reply_to 도 아직 받는다. 이 자리에서, 글자열들 뒤에 넣는다.
  if (!canonical.replyToId && typeof source.reply_to === 'string') canonical.replyToId = source.reply_to
  for (const key of numberFields) if (source[key] !== undefined && source[key] !== null) canonical[key] = source[key]
  for (const key of arrayFields) if (Array.isArray(source[key])) canonical[key] = source[key]
  // B310ⓑ: the server puts an album's thumbDatas right after the arrays (morse-message-authority.js canonical, albumThumbs).
  if (Array.isArray(source.thumbDatas)) canonical.thumbDatas = source.thumbDatas
  // F3 (server broad check 10-11): what the server's canonical does next, in its order — a contact share's id is kept
  // only on a contact; the sticker fields only on a sticker, and a sticker sent as a reference has no text and no
  // mediaKeys (stickerReferenceShape).
  if (type !== 'contact') delete canonical.contactShareId
  if (type !== 'sticker' || canonical.stickerId === undefined) { delete canonical.stickerId; delete canonical.stickerKind; delete canonical.stickerSetId }
  else { canonical.text = ''; delete canonical.mediaKeys }
  // 투표. 서버 canonical() 이 이 자리에서 하는 것을 그대로 한다 — 선택지를 다듬어 넣고, 다섯 설정을
  // 서버와 같은 기본값으로 굳히고, 집계를 0 에서 시작시킨다. 키가 들어가는 **차례**까지 같아야 한다:
  // JSON.stringify 는 넣은 순서대로 적고, 그 글자열의 해시가 payloadDigest 다.
  //
  // 방송형 토론방에서 서버가 익명으로 굳히는 것(acceptMessage)은 여기 넣지 않는다. 서버도 digest 를
  // 그보다 먼저, 온 payload 그대로 계산해 저장한다.
  if (type === 'poll') {
    const raw = Array.isArray(source.pollOptions) ? source.pollOptions : []
    const options = raw.map(value => typeof value === 'string' ? value.trim() : '')
    canonical.pollOptions = options
    const quiz = source.pollIsQuiz === true
    canonical.pollIsQuiz = quiz
    canonical.pollIsAnonymous = source.pollIsAnonymous === true
    // 퀴즈는 답이 하나뿐이다. 아니면 기본이 복수 선택이다 — 공식 Telegram 작성기와 같다.
    canonical.pollMultipleAnswers = quiz ? false : source.pollMultipleAnswers !== false
    canonical.pollCanRevote = source.pollCanRevote !== false
    canonical.pollShuffleOptions = source.pollShuffleOptions === true
    // 정답은 퀴즈일 때만 들어간다. 아니면 키 자체가 없다.
    if (quiz && Number.isInteger(source.pollCorrectOption)) canonical.pollCorrectOption = source.pollCorrectOption
    // 보낸 집계는 무시된다. 서버가 0 에서 시작시키므로 digest 도 0 이어야 한다.
    canonical.pollVoteCounts = options.map(() => 0)
    canonical.pollTotalVoters = 0
    canonical.pollIsClosed = false
  } else delete canonical.pollQuestion
  // #1172: a note beside its text, where the server puts it (morse-message-authority.js canonical, noteOf).
  if (type === 'text' && canonical.isEncrypted !== true) Object.assign(canonical, noteWire(noteFields(source.noteTitle, source.noteBody, source.noteLines)))
  if (source.isCircleVideo === true) canonical.isCircleVideo = true
  // B253: kept by the server's canonical only when true, after isCircleVideo (placement to confirm with the server).
  if (source.isForwarded === true) {
    canonical.isForwarded = true
    // B263 §2-1: the original, right after isForwarded, its keys in the server's order (kind, roomId, messageId); a
    // malformed one is dropped whole, as the server's canonical drops it.
    const forward = forwardSourceShape(source.forwardSource)
    if (forward) canonical.forwardSource = forward
  }
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}
const forwardId = /^[A-Za-z0-9_-]{1,160}$/
export function forwardSourceShape(raw: unknown): { kind: string; roomId: string; messageId: string } | null {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
  // B585 (다): a channel post's copy names its channel and post (morse-forward-info.js KINDS, review 11-24 19:1x ①).
  if (!value || (value.kind !== 'chat' && value.kind !== 'inquiry' && value.kind !== 'channel') || typeof value.roomId !== 'string' || !forwardId.test(value.roomId) ||
      typeof value.messageId !== 'string' || !forwardId.test(value.messageId)) return null
  return { kind: value.kind, roomId: value.roomId, messageId: value.messageId }
}
// A wire's forwardSource is either absent or exactly the server's shape, and only beside isForwarded (B263 §2-1).
export function forwardSourceValid(wire: { isForwarded?: unknown; forwardSource?: unknown }): boolean {
  if (wire.forwardSource === undefined) return true
  const shape = forwardSourceShape(wire.forwardSource)
  return wire.isForwarded === true && shape !== null && JSON.stringify(shape) === JSON.stringify(wire.forwardSource)
}
// The digest the server stored for this message: a server older than forwardSource drops it (B263), one older than
// isForwarded drops both before it hashes, so a forwarded copy matches whichever server took it (B253, B263).
export function textDigestMatches(wire: SendWire, stored: string): boolean {
  if (stored === textDigest(wire)) return true
  if (!wire.isForwarded) return false
  const { forwardSource: _source, ...withoutSource } = wire
  if (wire.forwardSource && stored === textDigest(withoutSource as SendWire)) return true
  const { isForwarded: _forwarded, ...plain } = withoutSource
  return stored === textDigest(plain as SendWire)
}
// A10 §4: an operator's restriction ends by itself, so its message can go again then; a ban and a closed room do not. #835: nor do a deleted account
// and a chat that is gone.
export const retryableRejections = new Set(['UNAUTHORIZED', 'SUSPENDED', 'NOT_PARTICIPANT', 'BLOCKED', 'POSTING_RESTRICTED', 'ACCOUNT_RESTRICTED'])
// DIRECT_CHAT_EXISTS: the pair already has a dialog under another id (morse-message-authority.js). The list
// receives that dialog; this room's message was not stored. B88 §28 moves it there and sends it again
// (outbox.ts movedToPairDialog); it stays failed with this notice only when that room cannot be confirmed.
// STICKER_NOT_FOUND and STICKER_REFERENCE_OFF (B195): a sticker reference the server holds no copy of, or one sent while
// the switch is off; the account sends those bytes again under a new id (session.ts stickerReferenceRefused).
export const stickerReferenceRefusals = new Set(['STICKER_NOT_FOUND', 'STICKER_REFERENCE_OFF'])
// F-ST-003: READ_ONLY_CHAT (the notice chat, chat.type 'system') and FORWARD_SOURCE_SECRET (a secret chat's message as
// a forward's original) are answers about the message itself, so it is not sent again (talky-shared
// morse-message-authority.js SEND_ERRORS :448, READ_ONLY_CHAT :324).
// Review 11-27 10:4x ② (server dbfd4943 · talky 651771d): FORWARDS_RESTRICTED — a forward whose original is a private
// channel's post (morse-forward-info.js channelPostHeader) — is one too, as iOS ends it (MorsePendingOutgoingSendQueue.swift
// :822-826 beginTerminalRejectionResolution).
// #173 (contracts/message-privacy.md §3): MESSAGE_PRIVACY — the person takes new 1:1s from their contacts only; the message
// is not sent again by itself (the person's rule decides, not time).
export const definiteRejections = new Set([...retryableRejections, 'CHAT_MISSING', 'PEER_GONE', 'INVALID_PAYLOAD', 'MESSAGE_PRIVACY', 'REPLY_MESSAGE_NOT_FOUND', 'CONFLICT', 'DIRECT_CHAT_EXISTS', 'ACCOUNT_BANNED', 'CHAT_RESTRICTED', 'READ_ONLY_CHAT', 'FORWARD_SOURCE_SECRET', 'FORWARDS_RESTRICTED', ...stickerReferenceRefusals])
// Review 11-30 14:0x (P1, the server's 1-19 review §6): every code the server answers a send with is final — the message
// shows «보내지 못했어요» and its room's later messages go on — but those that say it was not stored and may go again:
// PERSIST_FAILED (the server could not store it, morse-send-fallback.js:79; refusedReply names any error outside SEND_ERRORS
// so, morse-message-authority.js:462), REJECTED (an ok:false with no code, committedSendAck — not an answer about the
// message), FLOOD_WAIT and RATE_LIMITED (a wait; FLOOD_WAIT normally comes as FloodWaited, socket-transport.ts floodWaitDelay).
// Those stay «uncertain», looked up and sent again (outbox.ts drain). tdesktop takes any error answer as the send failed
// (ApiWrap::sendMessageFail → item->sendFailed(), apiwrap.cpp:515-629) and resends only FLOOD_WAIT and code ≥ 500
// (mtproto/mtp_instance.cpp:1584-1640). A code a later server adds (FORWARDS_RESTRICTED from 1-19) no longer waits for ever.
// #427: AFTER_NOT_ACCEPTED — the message it named as the one before was not taken (talky morse-message-authority.js:759); nothing was stored.
export const afterNotAccepted = 'AFTER_NOT_ACCEPTED'
export const transientRejections = new Set(['PERSIST_FAILED', 'REJECTED', 'FLOOD_WAIT', 'RATE_LIMITED', afterNotAccepted])
export function sendRefusalFinal(reason: string): boolean { return definiteRejections.has(reason) || !transientRejections.has(reason) }
// F-ST-003: the server keeps a deleted message's id retired (a tombstone, or acceptedMessages retired after a delete for
// everyone or a cleared history, morse-message-authority.js :288-290, :443) and answers a send of that id with
// MESSAGE_REVOKED: the message was deleted, so the copy waiting here goes as a deleted message does — iOS applies it as a
// remote delete (MorsePendingOutgoingSendQueue.swift:800-806), Telegram destroys a deleted message's item.
export const revokedRejection = 'MESSAGE_REVOKED'
// Review 11-22 22:5x: SUSPENDED — the five minutes after more than 30 messages a minute. The row stays queued and the
// whole queue waits for the end (outbox.ts drain, send-suspension.ts); the inquiry room says the same when refused.
// Also the reason a callable names a suspension with (details.reason, server claude/server-suspended-reason; review
// 11-23 12:2x: upper case, as the socket's error and the function's READ_ONLY_CHAT · ACCOUNT_BANNED).
export const suspendedRejection = 'SUSPENDED'
export const suspendedNotice = (): string => tr('현재 계정의 전송이 제한되어 있습니다.')
export function deliveryReason(reason: string): string {
  if (rejectionCode(reason) === 'ACCOUNT_RESTRICTED') return restrictedNotice(rejectionUntil(reason))
  return ({ ACCOUNT_BANNED: bannedNotice(), CHAT_RESTRICTED: tr('이 대화는 Morse 운영 정책 위반으로 이용할 수 없습니다.'),
    // #906 (the user, 12-24 «차단 당한 사람이 알면 안 된다»): BLOCKED, and an inquiry room's one name for «blocked» and «gone» (PEER_UNAVAILABLE, server 2-02, #574),
    // are not told as such — they read as any failure that has no reason to give.
    BLOCKED: tr('보내지 못했어요'), PEER_UNAVAILABLE: tr('보내지 못했어요'), MESSAGE_PRIVACY: tr('이 사람은 연락처에 있는 사람에게서만 새 메시지를 받아요.'), PEER_GONE: tr('삭제된 계정이라 보내지 못했어요'),
    'upload-network': tr('첨부 업로드가 중단되었습니다. 다시 전송을 누르면 수신 위치를 확인합니다.'),
    // #906: refused with no name (a server before 2-02, or a name not known here) may be a block too, so it says no more than one does; what the server
    // answered is in the log (media-upload-api.ts).
    'upload-permission': tr('보내지 못했어요'),
    // Review 12-04 16:3x ④: the prepare said resource-exhausted with no wait the queue can keep — the server is busy.
    'upload-busy': tr('요청이 많습니다. 잠시 후 다시 시도해 주세요.'),
    'upload-conflict': tr('파일을 보내지 못했어요. 지우고 다시 보내 주세요.'),
    'upload-expired': tr('파일을 보내지 못했어요. 파일을 다시 첨부해 주세요.'),
    'upload-metadata': tr('첨부 완료 정보를 확인하지 못했습니다. 다시 확인해 주세요.'),
    POSTING_RESTRICTED: tr('이 대화에 글을 쓸 권한이 없어요.'), NOT_PARTICIPANT: tr('더 이상 참여하지 않는 대화라 보내지 못했어요.'),
    CHAT_MISSING: tr('더 이상 참여하지 않는 대화라 보내지 못했어요.'), SUSPENDED: suspendedNotice(),
    REPLY_MESSAGE_NOT_FOUND: tr('답장할 메시지가 지워져 보내지 못했어요.'),
    UNAUTHORIZED: tr('로그인 상태를 다시 확인해 주세요.'), INVALID_PAYLOAD: tr('전송할 수 없는 내용입니다.'),
    CONFLICT: tr('보내졌는지 확인하지 못했어요. 대화를 확인해 주세요.'),
    READ_ONLY_CHAT: tr('이 대화에는 메시지를 보낼 수 없습니다.'),
    FORWARD_SOURCE_SECRET: tr('비밀 대화의 메시지는 전달할 수 없습니다.'),
    // A forward whose original is a private channel's post (morse-forward-info.js channelPostHeader; the 1-19 server's
    // discussion copies too, its review §6) — the words 2-04 gives it (review 11-27 10:4x ②).
    FORWARDS_RESTRICTED: tr('비공개 채널의 게시물은 전달할 수 없어요.'),
    // C ⓔ (forward-job-protocol.ts forwardSourceGone): a forward job whose original was deleted stops; its waiting copies say so.
    FORWARD_SOURCE_GONE: tr('원본 메시지가 삭제되어 전달하지 못했어요.'),
    STICKER_NOT_FOUND: tr('서버에 없는 스티커라 보내지 못했습니다.'),
    STICKER_REFERENCE_OFF: tr('서버에 없는 스티커라 보내지 못했습니다.'),
    DIRECT_CHAT_EXISTS: tr('이 상대와의 대화가 이미 있습니다. 대화 목록의 기존 대화에서 다시 보내 주세요.'),
    'ack-pending': tr('전송 결과를 확인하고 있습니다.'),
    'not-found': tr('전송 여부를 확인할 수 없습니다. 대화 기록을 확인해 주세요.'),
    'lookup-failed': tr('보내졌는지 확인하지 못했어요. 대화를 확인해 주세요.') } as Record<string, string>)[reason] ??
    // A server's code these words do not name (sendRefusalFinal) failed all the same.
    (/^[A-Z][A-Z0-9_]*$/.test(rejectionCode(reason)) ? tr('보내지 못했어요') : tr('전송 결과를 확인해야 합니다.'))
}
