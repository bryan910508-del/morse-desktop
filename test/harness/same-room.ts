import type { ChatMessage } from '../../src/shared/model'

// ?same=1a|1b|1c|3|5: the conversation the three apps draw alike to be compared (handoff/same-room-1227.md, 2026-12-27): made-up names and pictures only.
const me = 'harness-me', people: Record<string, [string, string]> = { 나: [me, '나래'], 가람: ['harness-peer', '가람'], 다온: ['member-1', '다온'] }
const picture = (width: number, height: number): string => { const side = Math.min(width, height)
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="rgb(51,82,140)"/><stop offset="1" stop-color="rgb(242,179,115)"/></linearGradient></defs><rect width="${width}" height="${height}" fill="url(#g)"/><circle cx="${width / 2}" cy="${height / 2}" r="${side / 10}" fill="#fff"/></svg>`)}` }
type Line = Partial<Omit<ChatMessage, 'position' | 'reply'>> & { at: string; from: string; day?: number; answers?: number; unread?: true }
const words = (at: string, from: string, text: string, more: Partial<Line> = {}): Line => ({ at, from, text, ...more })
const shown = (kind: 'image' | 'video', ...sizes: [number, number][]): Partial<Line> => ({ kind, text: '', attachments: sizes.map((_, index) => ({ index, kind, name: '', available: true, blind: false })),
  mediaMetadata: kind === 'video' ? { videoWidthPx: sizes[0]![0], videoHeightPx: sizes[0]![1], videoDuration: 12 } : sizes.length > 1 ? { imageWidthsPx: sizes.map(size => size[0]), imageHeightsPx: sizes.map(size => size[1]) } : { mediaWidthPx: sizes[0]![0], mediaHeightPx: sizes[0]![1] } })
const mark = (emoji: string, who: string) => ({ emoji, count: 1, selected: who === '나', users: [{ uid: people[who]![0], name: people[who]![1] }] })
const poll = (at: string, from: string, more: object): Line => words(at, from, '', { kind: 'poll', poll: { question: '어디로 갈까요?', options: ['강가', '숲길', '책방'], anonymous: false, multipleAnswers: false, quiz: false, correctOption: null, canRevote: true, shuffleOptions: false, voteCounts: [2, 1, 0], totalVoters: 3, mine: [0], closed: false, ...more } as never })
const file = (at: string, from: string, name: string, more: Partial<Line> = {}): Line => words(at, from, name, { kind: 'file', mediaMetadata: {}, attachments: [{ index: 0, kind: 'file', name, size: 482304, available: true, blind: false }], ...more })
const rooms: Record<string, { title: string; lines: Line[]; group?: true; read?: string; waiting?: [string, string, string][] }> = {
  '1a': { title: '가람', read: '09:12', lines: [words('20:00', '가람', '토요일 아침 9시, 강가 입구에서 만나요', { day: 26 }), words('21:10', '가람', '내일 산책 갈까요?', { day: 26 }), words('21:12', '나', '좋아요', { day: 26 }),
    words('09:01', '가람', '안녕하세요'), words('09:01', '가람', '오늘은 강을 따라 천천히 걷고, 다리 밑 그늘에서 쉬었다가 돌아오는 길에 작은 책방에도 들러 볼까 해요. 시간은 두 시간쯤이면 될 것 같아요.'), words('09:05', '나', '두 시간이면 딱 좋아요'),
    words('09:06', '가람', '책방은 열두 시에 문을 열어요', { answers: 5 }), words('09:07', '나', '그럼 책방부터 가요', { answers: 6 }), words('09:10', '가람', '강가 길은 오늘 바람이 조금 불어요', { forward: { fromUid: 'member-1', fromName: '다온', date: null, hidden: false } }),
    words('09:12', '나', '겉옷 챙길게요', { edited: true }), words('09:20', '나', '물도 가져갈까요?')], waiting: [['09:21', '하나 더 물어볼게요', 'queued'], ['09:22', '몇 시에 나와요?', 'failed']] },
  '1b': { title: '가람', read: '09:59', lines: [words('09:30', '가람', '', shown('image', [1600, 900])), words('09:31', '나', '', { ...shown('image', [1600, 900], [900, 1200], [1200, 1200], [1600, 900]), caption: '어제 걸은 길' }),
    words('09:33', '가람', '', shown('video', [900, 1600])), words('09:35', '나', '', { kind: 'voice', attachments: [{ index: 0, kind: 'voice', name: '', available: true, blind: false }], mediaMetadata: { voiceDuration: 12, voiceWaveform: Array.from({ length: 48 }, (_, at) => .25 + .6 * Math.abs(Math.sin(at * 1.7))) } }),
    words('09:36', '가람', '산책 지도.pdf', { kind: 'file', mediaMetadata: {}, attachments: [{ index: 0, kind: 'file', name: '산책 지도.pdf', size: 482304, available: true, blind: false }] })] },
  '1c': { title: '가람', read: '09:59', lines: [words('09:40', '가람', 'https://example.com/walk'), words('09:42', '나', '📅 강가 산책\n2026. 12. 28. 오전 9:00', { event: { title: '강가 산책', at: new Date(2026, 11, 28, 9).getTime() } as never }),
    words('09:44', '가람', '', { kind: 'poll', poll: { question: '어디로 갈까요?', options: ['강가', '숲길', '책방'], anonymous: false, multipleAnswers: false, quiz: false, correctOption: null, canRevote: true, shuffleOptions: false, voteCounts: [2, 1, 0], totalVoters: 3, mine: [0], closed: false } as never }),
    words('09:46', '나', '', { kind: 'sticker', attachments: [{ index: 0, kind: 'sticker' as never, name: '', available: true, blind: false }] }), words('09:47', '가람', '강가로 정해졌네요', { reactions: [mark('❤️', '나')] }),
    words('09:48', '나', '내일 봐요', { reactions: [mark('❤️', '가람'), mark('👍', '가람'), mark('😂', '나')] }), words('09:55', '가람', '우산도 챙기세요', { unread: true })] },
  // Beyond the shared conversation: polls not answered, of several answers, a quiz answered wrong, one's own; files with an edited, a pinned and a reacted time.
  '1d': { title: '가람', read: '09:59', lines: [poll('09:40', '가람', { mine: null }), poll('09:41', '가람', { mine: null, multipleAnswers: true, anonymous: true }), poll('09:42', '가람', { quiz: true, correctOption: 1 }), poll('09:43', '나', {}),
    file('09:44', '나', '산책 지도.pdf', { edited: true }), file('09:45', '가람', '아주 긴 이름의 산책 지도와 준비물 목록과 시간표 모음 최종본.pdf'), file('09:46', '가람', '사진.zip', { reactions: [mark('❤️', '나')] }),
    words('09:47', '나', '강가 길', { forward: { fromUid: 'member-1', fromName: '다온', date: null, hidden: false } }), words('09:48', '가람', '소식', { forward: { fromName: '동네 산책', fromChannelId: 'ch-walk', date: null, hidden: false } })] },
  '3': { title: '가을 산책', group: true, lines: [words('09:01', '가람', '안녕하세요'), words('09:01', '가람', '내일 아침에 걸을까요?'), words('09:03', '다온', '저도 갈게요'), words('09:05', '나', '좋아요')] }
}
const seconds = (at: string, day = 27): number => { const [hour, minute] = at.split(':').map(Number); return new Date(2026, 11, day, hour, minute).getTime() / 1000 }

export function sameRoom(name: string, chatId: string): { messages: ChatMessage[]; extra(now: Record<string, unknown>): Record<string, unknown>; answers: Record<string, unknown> } {
  const room = rooms[name] ?? { title: '가람', lines: [words('09:01', '가람', '안녕하세요')] } as (typeof rooms)[string]
  const place = (at: number): { seconds: number; nanoseconds: number; id: string } => ({ seconds: seconds(room.lines[at]!.at, room.lines[at]!.day) + at / 100 | 0, nanoseconds: at * 1000, id: `s-${at}` })
  const messages = room.lines.map(({ at: _at, from, day: _day, answers, unread: _unread, ...line }, index) => ({ kind: 'text', text: '', serverConfirmed: line.state !== 'pending' && line.state !== 'failed', encrypted: false, readEligible: true, state: 'sent', edited: false, system: false, reactions: [],
    id: `s-${index}`, chatId, senderId: people[from]![0], senderName: people[from]![1], position: place(index), version: `${index + 1}:0`, ...line,
    ...(answers === undefined ? {} : { replyToId: `s-${answers}`, reply: { state: 'ready', senderName: people[room.lines[answers]!.from]![1], kind: 'text', text: room.lines[answers]!.text } }) }) as unknown as ChatMessage)
  // A video's small picture, as its message carries it.
  for (const film of messages.filter(message => message.kind === 'video')) { const image = new Image(); image.src = picture(180, 320); void image.decode().then(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 180, height: 320 }); canvas.getContext('2d')!.drawImage(image, 0, 0); film.mediaMetadata!.thumbData = canvas.toDataURL('image/jpeg', .8).split(',')[1]! }) }
  const last = messages.at(-1)!, history = { revision: 1, messages, before: null, hasMore: false, status: 'ready', message: '', newerAvailable: false }
  const cursor = (at: string) => ({ at: seconds(at) * 1000 + 59_000, id: '' }), own = messages.findIndex((_, at) => room.lines[at]!.unread)
  const reads = room.group ? { 'harness-peer': cursor('09:59') } : room.read ? { 'harness-peer': cursor(room.read) } : {}
  const ago = (minutes: number, id: string) => ({ seconds: Math.floor(Date.now() / 1000) - minutes * 60, nanoseconds: 0, id })
  const channel = { id: 'ch-walk', name: '동네 산책', description: '', subscriberCount: 1234, avatar: null, listed: true, owned: false }
  const post = (id: string, minutes: number, text: string, likeCount: number, commentCount: number, sizes: [number, number][] = [], video = false): unknown => {
    const pages = sizes.map(([width, height]) => ({ status: 'ready', url: picture(width, height), width, height, video, blur: '' }))
    return { channelId: channel.id, id, text, position: ago(minutes, id), mediaCount: pages.length, image: pages[0] ?? null, pages: pages.length > 1 ? pages : undefined, own: false, revision: 'a'.repeat(64), likeCount, commentCount, liked: false, visibility: 'public', promoted: false,
      media: pages.map((page, index) => ({ index, kind: video ? 'video' : 'image', available: true, videoAvailable: false, blur: '', width: page.width, height: page.height, ...(video ? { duration: 12 } : {}) })) }
  }
  return {
    messages, answers: { history, latestHistory: history, photoPreview: picture(1600, 900), photoThumb: null, stickerPreview: { url: picture(512, 512), video: false },
      outgoing: { revision: 2, canCompose: true, canDiscard: true, message: '', items: (room.waiting ?? []).map(([at, text, state], index) => ({ id: `w-${index}`, chatId, sequence: index + 1, text, createdAt: seconds(at) * 1000, state, reason: '', busy: state !== 'failed' })) } },
    extra: now => {
      const kept = (now.dialogs as Record<string, unknown>[])[0]!
      return { accounts: [{ uid: me, userId: 'narae', displayName: '나래' }], inquiryRows: [], channelInquiries: null, deferredMessages: { chatId, items: [] }, chatFolders: [],
        dialogs: [{ ...kept, kind: room.group ? 'group' : 'direct', title: room.title, participantUids: room.group ? [me, 'harness-peer', 'member-1'] : [me, 'harness-peer'], preview: last.text, top: last.position, draft: '', forum: undefined, forumSelected: undefined, unseenReaction: undefined,
          pinnedForAll: name === '1a' ? ['s-0'] : [], unreadCount: own < 0 ? 0 : 1, readPositions: { ...reads, ...(own < 0 ? {} : { [me]: cursor('09:50') }) }, outboxRead: Object.values(reads)[0] ?? null }],
        pinnedMessages: { chatId, limit: 10, items: name === '1a' ? [{ id: 's-0', forMe: false, forAll: true, status: 'ready', preview: messages[0]!.text, position: messages[0]!.position }] : [] },
        channelHome: { status: 'ready', more: 'end', message: '', mine: null, subscribed: [channel], channels: [channel], category: null, discover: { status: 'ready', trending: [], newest: [], promoted: [] },
          posts: [post('w1', 10, '오늘은 하천을 따라 걸었습니다. 물이 맑고 바람이 조금 불었어요.', 3, 2), post('w2', 40, '다리 위에서', 12, 0, [[1600, 900]]), post('w3', 960, '어제 걸은 길 세 곳', 1200, 34, [[1600, 900], [900, 1200], [1200, 1200]]), post('w4', 1320, '', 0, 0, [[900, 1600]], true)] },
        channelStories: {} }
    }
  }
}
