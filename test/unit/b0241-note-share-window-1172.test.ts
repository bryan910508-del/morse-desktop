import './b384-dom-stub'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { afterEach, test } from 'node:test'
import { mounted, settle, type Mounted } from './mounted'
import { controller } from '../../src/renderer/src/app/ui'
import { desktop } from '../../src/renderer/src/app/store'
import { heldNote, holdNote } from '../../src/renderer/src/history/held-note'
import { shareNote } from '../../src/renderer/src/notes/note-share-box'

// #1172 (contracts/1172-note-to-chat.md §1): with the switch on «공유» is the small window of the user's picture; off, the window of 0.241.69.
const me = 'me', page = { title: '장보기', body: '- [ ] 우유\n- [x] 빵' }, words = '장보기\n☐ 우유\n☑ 빵'
const target = (n: number): object => ({ chatId: `c${n}`, title: `방 ${n}`, kind: 'group', memberCount: 3 }), real = Object.getOwnPropertyDescriptor(desktop, 'value'), layer = controller.showLayer, chat = controller.openChat
afterEach(() => { controller.showLayer = layer; controller.openChat = chat; if (real) Object.defineProperty(desktop, 'value', real); else delete (desktop as { value?: unknown }).value; for (let n = 1; n < 21; n++) holdNote(me, `c${n}`, null) })
async function opened(on: boolean, platform = 'macOS', chats = 20, share = page as typeof page | undefined, text = words): Promise<{ box: Mounted; put: string[]; out: string[]; went: string[] }> {
  const put: string[] = [], out: string[] = [], went: string[] = []
  Object.defineProperty(desktop, 'value', { configurable: true, get: () => ({ platform, activeAccountUid: me, accounts: [{ uid: me, displayName: '나' }], dialogs: [{ id: 'c2', discussion: true }] }) })
  ;(window as unknown as { morse: unknown }).morse = { noteChecklistsOn: async () => on, wordTargets: async () => Array.from({ length: chats }, (_, n) => target(n + 1)), putWords: async (_uid: string, id: string, text: string) => { put.push(`${id} ${text}`) }, shareWords: async (text: string) => { out.push(text) } }
  let element: unknown; controller.showLayer = render => { element = render(() => { went.push('closed') }); return 'x' }; controller.openChat = ((id: string) => { went.push(id) }) as typeof controller.openChat
  shareNote(me, text, share); const box = mounted(element); await settle()
  return { box, put, out, went }
}
const shown = (box: Mounted): string[] => box.all.filter(each => each.type === 'button' && String(each.props.className).startsWith('note-share-chat')).map(each => String(each.props.className))
// The whole list's rows have their names in a piece of their own: found by the chat they open.
const row = (box: Mounted, chatId: string): (() => void) => box.all.find(each => each.type === 'button' && each.props['data-key'] === chatId)!.props.onClick as () => void

test('the small window: the twelve latest chats and «더 보기», which opens the whole list; another app only on a Mac', async () => {
  const mac = await opened(true); assert.equal(shown(mac.box).length, 13); mac.box.press('다른 앱으로 공유'); assert.deepEqual([mac.out, mac.went], [[words], ['closed']])
  const windows = await opened(true, 'Windows'); assert.throws(() => windows.box.find('다른 앱으로 공유')); windows.box.press('더 보기'); assert.equal(shown(windows.box).length, 0); assert.ok(row(windows.box, 'c20'))
  mac.box.end(); windows.box.end()
})

test('a chosen chat opens with the note over its field; a discussion room, or the switch off, with its words in it', async () => {
  const one = await opened(true); one.box.press('방 1'); await settle(); assert.deepEqual([one.put, one.went], [[], ['closed', 'c1']])
  assert.deepEqual([heldNote(me, 'c1')?.words, heldNote(me, 'c1')?.note.title, heldNote(me, 'c1')?.note.lines], [words, '장보기', [0, 1]]); one.box.end()
  const talk = await opened(true); talk.box.press('방 2'); await settle(); assert.deepEqual([talk.put, heldNote(me, 'c2')], [[`c2 ${words}`], null]); talk.box.end()
  const off = await opened(false); assert.equal(shown(off.box).length, 0); row(off.box, 'c3')(); await settle(); assert.deepEqual([off.put, heldNote(me, 'c3')], [[`c3 ${words}`], null]); off.box.end()
})

test('a note longer than one message is said to be, before any chat is opened with it', async () => {
  const over = '가'.repeat(30001), full = '가'.repeat(30000)
  for (const on of [true, false]) {
    const long = await opened(on, 'macOS', 20, page, over); if (on) long.box.press('방 1'); else row(long.box, 'c1')(); await settle()
    assert.deepEqual([long.put, long.went, heldNote(me, 'c1')], [[], [], null]); assert.match(long.box.text, /노트가 너무 길어 보낼 수 없어요\. 30,000자까지 보낼 수 있어요\./); long.box.end()
  }
  const most = await opened(true, 'macOS', 20, page, full); most.box.press('방 1'); await settle(); assert.deepEqual([most.went, heldNote(me, 'c1')?.words.length], [['closed', 'c1'], 30000]); most.box.end()
})

test('a note already sent is not edited from any of the three ways an edit begins', () => {
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.equal(widget.match(/kind === 'text' && !(?:entry\.)?message\.note && !forwardedCopy\(/g)?.length, 3)
})
