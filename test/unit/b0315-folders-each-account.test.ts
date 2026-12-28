import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ChatFolder } from '../../src/shared/chat-folders'
import { mounted, settle } from './mounted'

const put = (name: string, value: unknown): void => { Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }) }
const page = new EventTarget() as EventTarget & Record<string, unknown>
put('window', page); put('document', Object.assign(new EventTarget(), { documentElement: { style: {}, dataset: {} }, hidden: false, hasFocus: () => true, querySelector: () => null, activeElement: null })); put('navigator', { language: 'ko', platform: 'MacIntel', userAgent: '' })
put('localStorage', { getItem: () => null, setItem() {}, removeItem() {} }); put('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} })); page.matchMedia = globalThis.matchMedia
put('CSS', { escape: (text: string) => text })

test('folders: a change that was not saved does not stay on screen without a line; another account sees its own all the while', async () => {
  const folder = (id: string, chatIds: string[], order = 0): ChatFolder => ({ id, name: id, emoji: '', order, chatIds, pinnedChatIds: [], excludeChatIds: [] }) as unknown as ChatFolder
  const store = await import('../../src/renderer/src/app/chat-folders'), { controller } = await import('../../src/renderer/src/app/ui'), toast = controller.toast
  const said: string[] = []; controller.toast = ((text: string) => { said.push(text) }) as typeof toast
  let line = true, held: Promise<void> | null = null
  const server: Record<string, ChatFolder[]> = { me: [folder('일', ['a', 'b'])], other: [folder('가족', ['z'])] }
  page.morse = { language: 'ko', onEvent: () => () => {}, chatFolders: async (uid: string) => { if (!line) throw new Error('no line'); return server[uid]! },
    saveChatFolder: async (uid: string, next: ChatFolder) => { await held; if (!line) throw new Error('no line'); server[uid] = server[uid]!.map(item => item.id === next.id ? next : item); return 'done' } }
  const seen = (uid: string): string => { const its = mounted({ type: () => ({ type: 'p', props: { children: store.useChatFolders(uid).map(item => `${item.id}:${item.chatIds.join('')}`).join(' ') } }), props: {} }); const text = its.text; its.end(); return text }
  try {
    await store.loadChatFolders('me'); assert.equal(seen('me'), '일:ab')
    line = false; const refused = store.saveChatFolder('me', folder('일', ['a']), false)
    assert.equal(seen('me'), '일:a', 'at once'); assert.equal(await refused, false); await settle(); assert.equal(seen('me'), '일:ab', 'as the server has it'); assert.equal(said.length, 1)
    line = true; let go!: () => void; held = new Promise(resolve => { go = resolve })
    const slow = store.saveChatFolder('me', folder('일', ['a', 'b', 'c']), false); await store.loadChatFolders('other'); assert.equal(seen('other'), '가족:z', 'not kept waiting')
    go(); assert.equal(await slow, true); await settle(); assert.equal(seen('other'), '가족:z'); assert.equal(seen('me'), '일:abc')
  } finally { controller.toast = toast }
})
