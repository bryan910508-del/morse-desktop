import assert from 'node:assert/strict'
import { test } from 'node:test'
import { postCardFrom, postCardRatio, postCardText } from '../../src/shared/post-card'
import { messageCopyText } from '../../src/shared/message-copy'
import { menuTranslatable, translationText } from '../../src/shared/translation'
import { decodeMessage } from '../../src/main/network/firestore-values'
import { incomingMessage } from '../../src/main/network/contracts'
import { textDigest } from '../../src/main/messaging/text-identity'
import type { TextSendWire } from '../../src/shared/model'

// #993 (contracts/993-share-channel-post.md ㉡): a post for subscribers only, shared into a chat, is an ordinary text message with `postCard`. The
// card is drawn from what the server wrote; an unknown version or a shape that does not fit is the text it always was.
const blur = '/9j/4AAQSkZJRgABAQAASABIAAD/wAARCAASABgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9sAQwAMDAwMDAwUDAwUHRQUFB0nHR0dHScxJycnJycxOzExMTExMTs7Ozs7Ozs7R0dHR0dHU1NTU1NdXV1dXV1dXV1d/9sAQwEODw8YFhgoFhYoYUI2QmFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFh/90ABAAC/9oADAMBAAIRAxEAPwC0tz71L9o965Vb5v7v61OL1j/D+tT7KPU6I4mKW50DXHvTPtHvWJ9pZu1L5zVahS7mcsQrn//Q5ZanWoFqdaJHMWFp9MWn1iwP/9k='
const card = { v: 1, channelId: 'ch1', postId: 'p1', channelName: '새벽 사진관', channelPhoto: 'gs://talky-a38c3.firebasestorage.app/channel_photos/ch1/a.jpg', isPublic: false, kind: 'video', blur }
const text = '새벽 사진관\nhttps://talky-a38c3.web.app/channel/ch1/post/p1'

test('a card as the server writes it', () => {
  assert.deepEqual(postCardFrom(card), { channelId: 'ch1', postId: 'p1', channelName: '새벽 사진관', photo: card.channelPhoto, isPublic: false, kind: 'video', blur })
  for (const kind of ['image', 'video', 'audio', 'text']) assert.equal(postCardFrom({ ...card, kind })?.kind, kind)
  assert.equal(postCardFrom({ ...card, channelPhoto: '', blur: '' })?.blur, '', 'a post with no picture')
})

test('what is not such a card is no card: the message stays the text it carries', () => {
  for (const odd of [null, undefined, 'x', [], {}, { ...card, v: 2 }, { ...card, v: '1' }, { ...card, v: undefined }, { ...card, channelId: '' }, { ...card, channelId: 'a/b' }, { ...card, postId: 7 },
    { ...card, channelName: '  ' }, { ...card, channelName: 3 }, { ...card, isPublic: 'false' }, { ...card, isPublic: undefined }, { ...card, kind: 'poll' }, { ...card, kind: undefined }, { ...card, channelName: 'x'.repeat(600) }])
    assert.equal(postCardFrom(odd), null, JSON.stringify(odd)?.slice(0, 60))
})

test('a picture or a photo that is not one is left out, and the card stays', () => {
  for (const odd of ['not base64!', 'iVBORw0KGgo=', 'x'.repeat(5000), 7, undefined]) assert.equal(postCardFrom({ ...card, blur: odd })?.blur, '')
  for (const odd of [7, undefined, 'x'.repeat(3000)]) assert.equal(postCardFrom({ ...card, channelPhoto: odd })?.photo, '')
})

test('its place has the shape of the blurred picture, before the picture is drawn; none, a square', () => {
  assert.equal(postCardRatio(blur), 24 / 18)
  assert.equal(postCardRatio(''), null)
  assert.equal(postCardRatio('/9j/AAAA'), null)
})

const at = { seconds: '1782000000', nanos: 0 }
const str = (value: string) => ({ stringValue: value })
const wire = (fields: Record<string, unknown>) => ({ name: 'projects/talky-a38c3/databases/(default)/documents/chats/c1/messages/m1', createTime: at, updateTime: at,
  fields: { senderId: str('friend'), chatId: str('c1'), type: str('text'), text: str(text), createdAt: { timestampValue: at }, isForwarded: { booleanValue: true },
    forwardInfo: { mapValue: { fields: { fromChannelId: str('ch1'), channelPostId: str('p1'), fromName: str('새벽 사진관'), v: { integerValue: '1' } } } }, ...fields } })
const dialog = { accountUid: 'me', cutoff: null, participantNames: {}, participantUids: ['me', 'friend'], summary: { id: 'c1', kind: 'direct', discussion: false, service: false }, held: null } as never
const inFirestore = { postCard: { mapValue: { fields: { v: { integerValue: '1' }, channelId: str('ch1'), postId: str('p1'), channelName: str('새벽 사진관'), channelPhoto: str(card.channelPhoto), isPublic: { booleanValue: false }, kind: str('video'), blur: str(blur) } } } }

test('read from Firestore and from the socket, the same card', () => {
  const stored = decodeMessage(wire(inFirestore) as never, dialog), live = incomingMessage({ id: 'm1', chatId: 'c1', senderId: 'friend', type: 'text', text, createdAt: 1, postCard: card, forwardInfo: { fromChannelId: 'ch1', channelPostId: 'p1', fromName: '새벽 사진관', v: 1 } })
  assert.deepEqual(stored?.postCard, postCardFrom(card))
  assert.deepEqual(live.postCard, postCardFrom(card))
  assert.equal(stored?.text, text)
  assert.equal(stored?.forward?.fromChannelId, 'ch1', 'the header stays with the message: it is what forbids an edit')
})

test('an older message, a newer card and a card on an encrypted or a system message are drawn as before', () => {
  assert.equal(decodeMessage(wire({}) as never, dialog)?.postCard, undefined)
  assert.equal('postCard' in incomingMessage({ id: 'm1', chatId: 'c1', senderId: 'friend', type: 'text', text, createdAt: 1 }), false)
  const newer = { postCard: { mapValue: { fields: { ...inFirestore.postCard.mapValue.fields, v: { integerValue: '2' } } } } }
  assert.equal(decodeMessage(wire(newer) as never, dialog)?.postCard, undefined)
  assert.equal(decodeMessage(wire({ postCard: str('?') }) as never, dialog)?.postCard, undefined)
  assert.equal(decodeMessage(wire({ ...inFirestore, isEncrypted: { booleanValue: true } }) as never, dialog)?.postCard, undefined)
  assert.equal(incomingMessage({ id: 'm1', chatId: 'c1', senderId: 'friend', type: 'image', text: '', createdAt: 1, postCard: card }).postCard, undefined, 'only a text message is one')
})

test('there is nothing of it to copy or to translate', () => {
  const message = { kind: 'text' as const, text, encrypted: false, system: false, position: { seconds: 1, nanoseconds: 0, id: 'm1' }, postCard: postCardFrom(card)! }
  assert.equal(messageCopyText(message as never), '[ 채널에서 공유한 게시물 ]')
  assert.equal(postCardText(), '채널에서 공유한 게시물')
  assert.equal(translationText(message), '')
  assert.equal(menuTranslatable(message, 'direct'), false)
})

test('the card a send carries on this device changes nothing the server checks', () => {
  const plain: TextSendWire = { id: 'm', chatId: 'c', senderId: 'me', type: 'text', text, isSilent: false, isEncrypted: false, protocolVersion: 3, isForwarded: true, forwardSource: { kind: 'channel', roomId: 'ch1', messageId: 'p1' } }
  assert.equal(textDigest({ ...plain, postCard: postCardFrom(card)! }), textDigest(plain))
})
