import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createElement } from 'react'
import './b384-dom-stub'
import { mounted, settle, type Drawn, type Mounted } from './mounted'
import { desktop } from '../../src/renderer/src/app/store'
import { controller } from '../../src/renderer/src/app/ui'
import { MainWindow } from '../../src/renderer/src/window/main-window'
import { ContactProfile, InfoPanel } from '../../src/renderer/src/info/info-panel'
import { SharedMedia } from '../../src/renderer/src/info/shared-media'
import { MediaTile } from '../../src/renderer/src/history/message'

// #1195 (the user, 12-28: «채팅방에서 정보 켜고 앱 늘렸다 켜면 계속 사진 로딩되는데 왜그래?»): the info column was made in one of two places by the window's width, so
// passing the line between them threw away all it had read; and one closed and opened again began from the turning circle.
const me = 'me', ann = 'ann', calls: { name: string; args: unknown[] }[] = [], answers: Record<string, (...args: unknown[]) => unknown> = {}
const listeners = new Map<string, Set<() => void>>()
Object.assign(globalThis.window, { innerWidth: 1400, innerHeight: 860, devicePixelRatio: 1,
  addEventListener: (name: string, run: () => void) => { listeners.set(name, (listeners.get(name) ?? new Set()).add(run)) }, removeEventListener: (name: string, run: () => void) => { listeners.get(name)?.delete(run) },
  morse: new Proxy({}, { get: (_t, name: string) => name === 'onEvent' ? () => () => {} : (...args: unknown[]) => { calls.push({ name, args }); return Promise.resolve(answers[name]?.(...args) ?? null) } }) })
const asked = (name: string): number => calls.filter(each => each.name === name).length
const dialog = (more: object = {}) => ({ id: 'c-ann', version: '1:0', kind: 'direct', title: '안나', participantUids: [me, ann], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, outboxRead: null, readSync: { status: 'idle' }, pinned: false, ...more })
const profile = (requestId: string, status = 'ready') => ({ requestId, uid: ann, status, contact: true, displayName: status === 'ready' ? '안나' : '', originalName: '안나', contactVersion: '1:0', local: { status: 'ready', name: '', note: '' },
  personalPhoto: { status: 'ready', version: '1', photoId: null }, visibility: 'visible', photoShown: true, userId: 'anna', bio: '소개 글', personalChannelId: '', message: '', photo: { url: 'morse://app/__contact-photo/one', status: 'ready', message: '' } })
let revision = 0
const loads = { on: true, sources: { user: true, group: true, channel: true }, limit: 1e8 }
const world = (more: { profile?: object | null; participants?: object | null; dialogs?: object[]; locked?: boolean } = {}): void => desktop.replace({ revision: ++revision, activeAccountUid: me, dialogStatus: 'ready', dialogs: more.dialogs ?? [dialog()], openDialogs: [],
  pendingDirects: [], preferences: { autoDownload: { photo: loads, video: loads, file: loads } }, channelOperations: [], accounts: [{ uid: me, displayName: '나' }], participants: more.participants ?? null, appLock: { locked: more.locked ?? false }, contacts: { status: 'ready', items: [{ uid: ann, displayName: '안나' }], profile: more.profile ?? null, blocked: [] } } as never)
// Where a component stands: what React keeps it by — each step's place among its brothers, its kind and its key.
const standing = (node: unknown, name: string, path = ''): string | null => {
  if (Array.isArray(node)) { for (const [index, each] of node.entries()) { const found = standing(each, name, `${path}/${index}`); if (found) return found } return null }
  if (!node || typeof node !== 'object' || !('props' in node)) return null
  const each = node as Drawn & { key: string | null }, kind = typeof each.type === 'function' ? each.type.name : typeof each.type === 'string' ? each.type : 'context', here = `${path}<${kind}:${each.key ?? ''}>`
  return kind === name ? here : standing(each.props.children, name, here)
}
const windowed = (): { window: Mounted; root: Mounted; at(width: number): void; end(): void } => {
  const root = mounted(createElement(MainWindow)), session = root.all.find(each => (each.type as { name?: string })?.name === 'SessionWindow'); assert.ok(session)
  const window = mounted(session)
  return { window, root, at: width => { Object.assign(globalThis.window, { innerWidth: width }); for (const run of [...listeners.get('resize') ?? []]) run(); window.redraw() }, end: () => { window.end(); root.end() } }
}

test('the panel stands in one place however wide the window is: ten times over the line, and it is never made anew', () => {
  world(); controller.openChat('c-ann')
  for (const [right, name] of [['info', 'InfoPanel'], ['search', 'ChatSearchPanel']] as const) {
    controller.setRight(right)
    const { window, at, end } = windowed(), places = new Set<string>(), looks = new Set<string>()
    for (let turn = 0; turn < 10; turn++) for (const width of [900, 1400]) {
      at(width)
      const place = window.all.map(each => standing(each, name)).find(Boolean); assert.ok(place, `${name} at ${width}`)
      places.add(place); looks.add(window.all.some(each => each.props.className === 'column-third') ? 'beside' : 'over')
    }
    assert.deepEqual([...looks].sort(), ['beside', 'over'], 'both looks were seen')
    assert.equal(places.size, 1, [...places].join('\n'))
    end()
  }
  controller.setRight(null)
})

test('laid over the room by the width alone it does not slide in; opened there it does', () => {
  world(); controller.openChat('c-ann'); controller.setRight(null); Object.assign(globalThis.window, { innerWidth: 900 })
  const { window, at, end } = windowed(), over = () => window.all.find(each => String(each.props.className).startsWith('third-layer') && each.type === 'div')
  controller.setRight('info'); window.redraw(); assert.ok(over()); assert.equal(over()!.props['data-moved'], undefined)
  at(1400); assert.equal(over(), undefined)
  at(900); assert.equal(over()!.props['data-moved'], true)
  controller.setRight(null); window.redraw(); controller.setRight('info'); window.redraw(); assert.equal(over()!.props['data-moved'], undefined, 'opened over the room')
  end(); controller.setRight(null)
  assert.match(readFileSync('src/renderer/src/styles/window.css', 'utf8'), /\.third-layer\[data-moved\], \.third-layer\[data-moved\] > \.third-layer-panel \{ animation: none \}/)
})

const spins = (drawn: Mounted): boolean => drawn.all.some(each => (each.type as { name?: string })?.name === 'Spinner')
const person = (): Mounted => mounted(createElement(ContactProfile, { accountUid: me, uid: ann, fromChat: true, room: dialog() as never, hint: '안나' }))
const lastAsked = (name: string, at: number): string => String(calls.filter(each => each.name === name).at(-1)!.args[at])

test('a person opened again is drawn at once, without the turning circle, and read again behind it', () => {
  world(); const first = person()
  assert.ok(spins(first), 'never read: it waits')
  world({ profile: profile(lastAsked('openContactProfile', 2)) }); first.redraw(); assert.ok(!spins(first)); assert.ok(first.text.includes('안나')); first.end()
  world(); const again = person(); assert.ok(!spins(again)); assert.ok(again.text.includes('안나'))
  const cover = (drawn: Mounted) => drawn.all.find(each => (each.type as { name?: string })?.name === 'Avatar')!.props.url
  assert.equal(cover(again), 'morse://app/__contact-photo/one', 'and the picture')
  const id = lastAsked('openContactProfile', 2)
  world({ profile: { ...profile(id), photo: { url: null, status: 'loading', message: '' } } }); again.redraw(); assert.equal(cover(again), 'morse://app/__contact-photo/one', 'until it is read again')
  world({ profile: { ...profile(id), photoShown: false, photo: { url: null, status: 'none', message: '' } } }); again.redraw(); assert.notEqual(cover(again), 'morse://app/__contact-photo/one', 'one hidden now goes'); again.end()
  // Not to be read any more: nothing of them is kept.
  const third = person(); world({ profile: profile(lastAsked('openContactProfile', 2), 'unavailable') }); third.redraw(); third.end()
  world(); const after = person(); assert.ok(spins(after)); after.end()
})

test('a group opened again is drawn at once, out of reach until it is read again', () => {
  const group = dialog({ id: 'g', kind: 'group', title: '모임', participantUids: [me, ann] })
  const people = (requestId: string, status = 'ready') => ({ requestId, chatId: 'g', version: '1:0', status, discussion: false, groupName: '모임', groupPhoto: { hasPhoto: true, canClear: false, status: 'ready', url: 'morse://app/__group-photo/one' }, groupAnnouncement: '', canEditGroupAnnouncement: false,
    canChangeGroupName: false, memberRights: null, message: '', members: [{ uid: me, displayName: '나', self: true, owner: true, withdrawn: false, canAddContact: false }, { uid: ann, displayName: '안나', self: false, owner: false, withdrawn: false, canAddContact: false }] })
  const open = (): Mounted => { const panel = mounted(createElement(InfoPanel, { accountUid: me, chatId: 'g' })), info = panel.all.find(each => (each.type as { name?: string })?.name === 'GroupInfo'); assert.ok(info); panel.end(); return mounted(info) }
  const listed = (drawn: Mounted): boolean => drawn.all.some(each => each.props.name === '안나')
  const box = (drawn: Mounted) => drawn.all.find(each => each.props.className === 'info-kept')
  world({ dialogs: [group] }); const first = open(); assert.ok(spins(first))
  world({ dialogs: [group], participants: people(lastAsked('openParticipants', 2)) }); first.redraw(); assert.ok(listed(first)); assert.equal(box(first)?.props.inert, false); first.end()
  world({ dialogs: [group] }); const again = open(); assert.ok(!spins(again)); assert.ok(listed(again)); assert.equal(box(again)?.props.inert, true)
  world({ dialogs: [group], participants: people(lastAsked('openParticipants', 2)) }); again.redraw(); assert.equal(box(again)?.props.inert, false); again.end()
})

const photo = { id: 'm1', version: '1:0', senderId: ann, senderName: '안나', kind: 'image', text: '', position: { id: 'm1', seconds: 1, nanoseconds: 0 }, attachments: [{ index: 0, kind: 'image', available: true, blind: false, name: '사진' }] }
const page = (id: unknown, query: unknown, status = 'ready') => ({ id, query, revision: 1, status, scanned: 1, hasMore: false, limited: false, message: '', hits: status === 'ready' ? [{ id: 'm1', position: photo.position, kind: 'image', sender: '안나', snippet: '', message: photo }] : [] })
const list = (): Mounted => mounted(createElement(SharedMedia, { accountUid: me, chatId: 'c-ann' }))
const tiles = (drawn: Mounted) => drawn.all.filter(each => each.type === MediaTile)

test('shared media opened again draws its rows at once, and a picture drawn before is not asked for again', async () => {
  world(); answers.sharedMedia = (_uid, _chat, id, filter) => page(id, filter); answers.photoPreview = () => 'morse://app/__photo-preview/one'
  const first = list(); assert.equal(tiles(first).length, 0); await settle(); first.redraw(); assert.equal(tiles(first).length, 1)
  const cell = mounted(tiles(first)[0]); await settle(); assert.equal(asked('photoPreview'), 1); cell.redraw(); cell.end(); first.end()
  answers.sharedMedia = (_uid, _chat, id, filter) => page(id, filter, 'loading')
  const again = list(); assert.ok(!spins(again)); assert.equal(tiles(again).length, 1); await settle(); again.redraw(); assert.equal(tiles(again).length, 1, 'main is still reading: what was drawn stays')
  const cellAgain = mounted(tiles(again)[0]); await settle(); assert.equal(asked('photoPreview'), 1, 'drawn from what is here')
  assert.ok(cellAgain.all.some(each => each.type === 'img' && each.props.src === 'morse://app/__photo-preview/one')); cellAgain.end()
  // Changed since: asked for again.
  const changed = mounted(createElement(MediaTile, { ...tiles(again)[0]!.props, message: { ...photo, version: '2:0' } } as never)); await settle(); assert.equal(asked('photoPreview'), 2); changed.end(); again.end()
})

test('a room whose messages delete themselves, or whose history was cleared, shows nothing from before', async () => {
  answers.sharedMedia = (_uid, _chat, id, filter) => page(id, filter); world(); const first = list(); await settle(); first.redraw(); first.end()
  for (const more of [{ autoDeleteSeconds: 86400 }, { topCleared: true }, { restricted: true }]) { world({ dialogs: [dialog(more)] }); const drawn = list(); assert.equal(tiles(drawn).length, 0, JSON.stringify(more)); drawn.end() }
})

test('the lock forgets all of it', async () => {
  answers.sharedMedia = (_uid, _chat, id, filter) => page(id, filter); world(); const first = list(); await settle(); first.redraw(); first.end()
  const kept = list(); assert.equal(tiles(kept).length, 1); kept.end()
  const root = mounted(createElement(MainWindow)); world({ locked: true }); root.redraw(); world(); root.redraw(); root.end()
  const after = list(); assert.equal(tiles(after).length, 0); after.end()
  const p = person(); assert.ok(spins(p)); p.end()
})
