import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as React from 'react'
import './b384-dom-stub'
import { desktop } from '../../src/renderer/src/app/store'
import { loadBlockedUsers } from '../../src/renderer/src/app/blocked-users'
import { controller, ui } from '../../src/renderer/src/app/ui'
import { popupMenu, type MenuAction, type MenuEntry } from '../../src/renderer/src/ui/popup-menu'
import { InfoPanel } from '../../src/renderer/src/info/info-panel'
import { PersonPanel } from '../../src/renderer/src/info/person-panel'

// #810 (the user, 12-24: «응 권장대로해줘 그리고 자동대화삭제는 더보기에 안으로 넣어줘»): a person's and a group's buttons stand under the name — chat,
// notifications, search, more — and what was a long list of rows is behind «더보기». The panels run here as React would run them, over the real store.
type Element = { type: unknown; props: Record<string, unknown> }
const flat = (node: unknown): Element[] => Array.isArray(node) ? node.flatMap(flat) : node && typeof node === 'object' && 'props' in node ? [node as Element, ...flat((node as Element).props.children)] : []
const wrote = (node: unknown): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(wrote).join('') : node && typeof node === 'object' && 'props' in node ? wrote((node as Element).props.children) : ''
const internals = (React as unknown as Record<string, { H: unknown }>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE!
type Drawn = { all: Element[]; text: string; end(): void }
// One component drawn as React would, and the panel's own pieces below it drawn in their places.
const pieces = new Set(['ContactProfile', 'GroupInfo', 'ProfileActions', 'ActionButton', 'ActionRow', 'InfoRow'])
function draw(component: (props: never) => unknown, props: object): Drawn {
  const slots: { value?: unknown; end?: (() => void) | void; ran?: boolean }[] = []; let at = 0
  const slot = () => slots[at] ? slots[at++]! : (slots.push({}), slots[at++]!), waiting: (() => void)[] = []
  const effect = (run: () => (() => void) | void): void => { const mine = slot(); if (!mine.ran) { mine.ran = true; waiting.push(() => { mine.end = run() }) } }
  const hooks = { useState: (init: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = typeof init === 'function' ? (init as () => unknown)() : init; return [mine.value, (next: unknown) => { mine.value = next }] },
    useRef: (value: unknown) => { const mine = slot(); if (!('value' in mine)) mine.value = { current: value }; return mine.value }, useEffect: effect, useLayoutEffect: effect, useMemo: (make: () => unknown) => make(), useCallback: (f: unknown) => f,
    useReducer: (_r: unknown, init: unknown) => [init, () => {}], useSyncExternalStore: (_s: unknown, get: () => unknown) => get(), useContext: (context: { _currentValue?: unknown }) => context._currentValue, useId: () => 'id' }
  const before = internals.H; internals.H = hooks
  let tree: unknown; try { tree = component(props as never) } finally { internals.H = before }
  for (const run of waiting) run()
  const own = flat(tree), below = own.filter(each => typeof each.type === 'function' && pieces.has(each.type.name)).map(each => [each, draw(each.type as never, each.props)] as const)
  return { all: own.flatMap(each => { const mine = below.find(([piece]) => piece === each); return mine ? [each, ...mine[1].all] : [each] }),
    text: wrote(tree) + below.map(([, piece]) => piece.text).join(''), end: () => { for (const [, piece] of below) piece.end(); for (const each of slots) each.end?.() } }
}

globalThis.crypto.randomUUID = () => '00000000-0000-4000-8000-000000000001'
const me = 'me', ann = 'ann', calls: string[] = []
Object.assign(globalThis.window, { innerWidth: 1200, innerHeight: 800, morse: new Proxy({}, { get: (_t, name: string) => name === 'onEvent' ? () => () => {} : (...args: unknown[]) => { calls.push([name, ...args.filter(each => typeof each !== 'object').slice(1)].join(' ')); return Promise.resolve(name === 'startContactChat' ? 'c-ann' : name === 'blockedUsers' ? blocked.map(uid => ({ uid, name: '' })) : null) } }) })
const uuid = globalThis.crypto.randomUUID()
const dialog = (more: object) => ({ id: 'c-ann', version: '1:0', kind: 'direct', title: '안나', participantUids: [me, ann], preview: '', unreadCount: 0, markedUnread: false, readPositions: {}, outboxRead: null, readSync: { status: 'idle' }, pinned: false, pinVersion: '', muted: false, archived: false, ...more })
const profile = (more: object = {}) => ({ requestId: uuid, uid: ann, status: 'ready', contact: true, displayName: '안나', originalName: '안나', contactVersion: '1:0', local: { status: 'ready', name: '', note: '메모 글' }, personalPhoto: { status: 'ready', photoId: null },
  visibility: 'visible', photoShown: true, userId: 'anna', bio: '소개 글', personalChannelId: '', message: '', photo: { status: 'none' }, ...more })
const people = (self: boolean) => [{ uid: me, displayName: '나', self: true, owner: self, withdrawn: false, canAddContact: false }, { uid: ann, displayName: '안나', self: false, owner: !self, withdrawn: false, canAddContact: false }, { uid: 'bob', displayName: '밥', self: false, owner: false, withdrawn: false, canAddContact: true }]
const room = (more: object = {}, own = false) => ({ requestId: uuid, chatId: 'g', version: '1:0', status: 'ready', discussion: false, groupName: own ? '모임' : null, groupPhoto: { hasPhoto: false, canClear: false, status: 'none' }, groupAnnouncement: '', canEditGroupAnnouncement: own, canChangeGroupName: own, memberRights: null, members: people(own), message: '', ...more })
let revision = 0, blocked: string[] = []
const world = async (more: { dialogs?: object[]; profile?: object | null; contacts?: boolean; participants?: object; pendingDirects?: object[]; blocked?: string[] }): Promise<void> => {
  desktop.replace({ revision: ++revision, activeAccountUid: me, dialogs: more.dialogs ?? [], openDialogs: [], pendingDirects: more.pendingDirects ?? [], preferences: {}, channelOperations: [], participants: more.participants ?? null,
    contacts: { status: 'ready', items: more.contacts === false ? [] : [{ uid: ann, displayName: '안나' }], profile: more.profile === undefined ? profile() : more.profile, blocked: more.blocked ?? [] } } as never); blocked = more.blocked ?? []; await loadBlockedUsers(me); calls.length = 0
}
const panel = (chatId = 'c-ann'): Drawn => draw(InfoPanel as never, { accountUid: me, chatId })
const buttons = (drawn: Drawn) => drawn.all.filter(each => each.type === 'button' && String(each.props.className).startsWith('profile-action'))
const names = (drawn: Drawn): string[] => buttons(drawn).map(each => wrote(each) + (each.props.disabled ? ' (흐림)' : ''))
const element = { getBoundingClientRect: () => ({ left: 200, right: 280, top: 100, bottom: 152, width: 80, height: 52 }) }
let menu: { point: { x: number; y: number }; entries: MenuEntry[]; button?: boolean } | null = null
const open = popupMenu.open.bind(popupMenu)
popupMenu.open = (point, entries, options = {}) => { menu = { point, entries, button: options.button }; open(point, entries, options) }
const press = (drawn: Drawn, name: string, right = false): void => { const button = buttons(drawn).find(each => wrote(each) === name); assert.ok(button, `${name}: ${names(drawn)}`); if (!right) (button.props.onPointerDown as (() => void) | undefined)?.()
  ;(button.props[right ? 'onContextMenu' : 'onClick'] as (event: unknown) => void)({ currentTarget: element, clientX: 0, clientY: 0, preventDefault() {} }) }
const items = (): string[] => (menu?.entries ?? []).filter((each): each is MenuAction => Boolean(each) && each !== 'separator').map(each => each.label + (each.detail ? ` · ${each.detail}` : '') + (each.disabled ? ' (흐림)' : ''))
const more = (drawn: Drawn): string[] => { menu = null; press(drawn, '더보기'); const list = items(); popupMenu.close(); return list }
const rows = (drawn: Drawn): string[] => drawn.all.filter(each => typeof each.type === 'function' && ['ActionRow', 'InfoRow'].includes(each.type.name)).map(each => String(each.props.label))

test('#810 a contact, from the chat and from the contacts: four buttons under the name, the rest behind «더보기»', async () => {
  await world({ dialogs: [dialog({ autoDeleteSeconds: 604800 })] })
  for (const [place, drawn] of [['chat', panel()], ['contacts', draw(PersonPanel as never, { accountUid: me, person: { uid: ann, hint: '', back: null } })]] as const) {
    assert.deepEqual(names(drawn), ['채팅', '알림', '검색', '더보기'], place)
    assert.deepEqual(more(drawn), ['연락처 편집', '개인 사진 설정', '자동 삭제 · 1주일', '사용자 차단', '사용자 신고', '연락처 삭제'], place); assert.equal(menu!.button, true); assert.deepEqual(menu!.point, { x: 280, y: 160 })
    const left = rows(drawn); for (const gone of ['연락처 편집', '개인 사진 설정', '사용자 차단', '사용자 신고', '연락처 삭제', '대화 종류', '자동 삭제']) assert.ok(!left.some(row => row.startsWith(gone)), `${place}: ${gone}`)
    assert.ok(left.some(row => row.startsWith('Morse ID')) && left.includes('소개') && left.includes('메모'), String(left)); assert.equal(left.includes('공유된 미디어 · 파일 · 링크'), place === 'chat', 'the media of the chat that is open'); assert.ok(!drawn.text.includes('메시지 보내기')); assert.ok(!drawn.all.some(each => typeof each.type === 'function' && each.type.name === 'Switch'), place); drawn.end()
  }
  await world({ dialogs: [dialog({})], profile: profile({ personalPhoto: { status: 'ready', photoId: 'p' } }), blocked: [ann] })
  assert.deepEqual(more(panel()), ['연락처 편집', '개인 사진 바꾸기', '개인 사진 삭제', '자동 삭제 · 꺼짐', '차단 해제', '사용자 신고', '연락처 삭제'])
  await world({ dialogs: [dialog({})], contacts: false }); const stranger = panel()
  assert.deepEqual(more(stranger), ['자동 삭제 · 꺼짐', '사용자 차단', '사용자 신고']); assert.ok(rows(stranger).includes('연락처에 추가')); stranger.end()
})

test('#810 before the first message there is nothing to mute or to search, nor to delete by itself', async () => {
  await world({ pendingDirects: [{ chatId: 'c-ann', peerUid: ann, displayName: '안나' }] })
  assert.deepEqual(names(panel()), ['채팅', '알림 (흐림)', '검색 (흐림)', '더보기']); assert.ok(!more(panel()).some(item => item.startsWith('자동 삭제')))
  await world({}); const person = draw(PersonPanel as never, { accountUid: me, person: { uid: ann, hint: '', back: null } }); assert.deepEqual(names(person), ['채팅', '알림 (흐림)', '검색 (흐림)', '더보기']); person.end()
})

test('#810 each button does its one thing', async () => {
  await world({ dialogs: [dialog({})] }); controller.openChat('c-ann'); controller.setRight('info')
  const focus = ui().composerFocus; press(panel(), '채팅'); assert.equal(ui().right, null); assert.equal(ui().composerFocus, focus + 1, 'to the message field'); assert.ok(!calls.some(call => call.startsWith('startContactChat')))
  press(panel(), '검색'); assert.equal(ui().right, 'search'); assert.equal(ui().composerFocus, focus + 1, 'the chat beside it is not opened again')
  controller.openChat('other'); controller.openPersonInfo(ann); const person = draw(PersonPanel as never, { accountUid: me, person: { uid: ann, hint: '', back: null } })
  press(person, '검색'); assert.deepEqual([ui().chatId, ui().right, ui().composerFocus], ['c-ann', 'search', 0], 'the caret stays with the search')
  controller.openChat('other'); controller.openPersonInfo(ann); press(person, '채팅'); await new Promise(resolve => setImmediate(resolve)); assert.deepEqual([ui().chatId, ui().right], ['c-ann', null]); person.end()
  // backlog #190: a blocked person's chat opens too — its field is «차단 해제», so nothing is said here.
  const said: string[] = [], toast = controller.toast; Object.assign(controller, { toast: (text: string) => { said.push(text) } })
  await world({ dialogs: [dialog({})], blocked: [ann] }); controller.setRight('info'); press(panel(), '채팅'); assert.deepEqual([said, ui().right], [[], null]); Object.assign(controller, { toast })
})

test('#810 «알림» turns off and on at a press, says so, and the right button opens the periods', async () => {
  await world({ dialogs: [dialog({})] }); menu = null; press(panel(), '알림'); assert.ok(calls.some(call => call.startsWith('setChatFlag')), String(calls)); assert.equal(menu, null, 'no menu on a press')
  await world({ dialogs: [dialog({ muted: true })] }); const muted = panel(); assert.deepEqual(names(muted), ['채팅', '알림 꺼짐', '검색', '더보기'])
  press(muted, '알림 꺼짐', true); assert.equal(items()[0], '알림 소리 끄기'); assert.equal(items().at(-1), '알림 켜기', 'P2 gaps-12 ★2: the sound and the periods for a muted chat too'); popupMenu.close()
  await world({ dialogs: [dialog({})] }); press(panel(), '알림', true); const periods = items(); popupMenu.close(); assert.equal(periods[0], '알림 소리 끄기'); assert.ok(periods.includes('1시간 동안') && periods.at(-1) === '영구', String(periods))
})

test('#810 a group: notifications, search, invite while there is room, and more by what one may do', async () => {
  const group = (extra: object = {}) => dialog({ id: 'g', kind: 'group', title: '모임', participantUids: [me, ann, 'bob'], createdBy: ann, autoDeleteSeconds: 86400, ...extra })
  await world({ dialogs: [group()], participants: room() }); const member = panel('g')
  assert.deepEqual(names(member), ['알림', '검색', '초대', '더보기'])
  assert.deepEqual(more(member), ['자동 삭제 · 1일 (흐림)', '그룹 신고', '그룹 나가기'], 'who may not change the period reads it'); assert.ok(rows(member).includes('멤버 추가'), 'the row by the members stays')
  await world({ dialogs: [group({ createdBy: me })], participants: room({}, true) })
  assert.deepEqual(more(panel('g')), ['그룹 이름 변경', '그룹 소개 편집', '그룹 사진 변경', '카테고리', '자동 삭제 · 1일', '그룹 나가기'], 'the owner does not report the group')
  // #100: where only some may, who may not change the name is not offered it.
  await world({ dialogs: [group({ createdBy: me })], participants: room({ canChangeGroupName: false }, true) }); assert.ok(!more(panel('g')).includes('그룹 이름 변경'))
  await world({ dialogs: [group({ participantUids: Array.from({ length: 1000 }, (_, i) => i ? `u${i}` : me) })], participants: room() }); assert.ok(!names(panel('g')).includes('초대'), 'a full group invites nobody')
})

test('#810 no button where the panel has not got what it does', async () => {
  await world({ dialogs: [dialog({ id: 'g', kind: 'group', title: '토론', discussion: true, channelId: 'ch', participantUids: [me, ann, 'bob'], createdBy: ann })], participants: room({ discussion: true, groupAnnouncement: null }) })
  const discussion = panel('g'); assert.deepEqual(names(discussion), ['알림', '검색', '더보기']); assert.deepEqual(more(discussion), ['자동 삭제 · 꺼짐 (흐림)']); assert.ok(rows(discussion).includes('채널 보기')); discussion.end()
  await world({ dialogs: [dialog({ id: 'n', service: true, title: 'Morse', official: 'system' })] }); assert.deepEqual(names(panel('n')), ['알림', '검색'], 'the notice chat')
  await world({ dialogs: [dialog({ id: 's', kind: 'secret', title: '비밀' })] }); assert.deepEqual(names(panel('s')), [], 'a secret chat')
  await world({ dialogs: [dialog({ id: `memo_${me}`, participantUids: [me] })] }); assert.deepEqual(names(panel(`memo_${me}`)), [], 'saved messages')
  await world({ dialogs: [dialog({ peerDeleted: true })], contacts: false, profile: profile({ status: 'unavailable', message: '탈퇴' }) }); const gone = panel()
  assert.deepEqual(names(gone), ['알림', '검색', '더보기'], 'a withdrawn account'); assert.deepEqual(more(gone), ['자동 삭제 · 꺼짐']); gone.end()
  // An official account is a person's chat as before: its own rows are the ones that moved.
  await world({ dialogs: [dialog({ official: 'support' })], contacts: false }); assert.deepEqual(more(panel()), ['자동 삭제 · 꺼짐', '사용자 차단', '사용자 신고'])
})

test('#810 the menu goes with its panel and closes at a second press; it is reached and left by the keyboard', async () => {
  await world({ dialogs: [dialog({})] }); const drawn = panel(), button = () => buttons(drawn).find(each => wrote(each) === '더보기')!
  assert.equal(button().props['aria-haspopup'], 'menu'); assert.equal(button().type, 'button')
  ;(button().props.onClick as (event: unknown) => void)({ currentTarget: element }); assert.equal(popupMenu.isOpen, true, 'Enter, without a pointer')
  ;(button().props.onPointerDown as () => void)(); popupMenu.close(); (button().props.onClick as (event: unknown) => void)({ currentTarget: element }); assert.equal(popupMenu.isOpen, false, 'the second press leaves it closed')
  press(drawn, '더보기'); assert.equal(popupMenu.isOpen, true); drawn.end(); assert.equal(popupMenu.isOpen, false, 'another account, another chat, or the panel closed')
  // The periods open, «더보기» takes their place at one press.
  const both = panel(); press(both, '알림', true); const pressed = buttons(both).find(each => wrote(each) === '더보기')!; (pressed.props.onPointerDown as () => void)(); popupMenu.close(); menu = null; (pressed.props.onClick as (event: unknown) => void)({ currentTarget: element }); assert.ok(items().includes('사용자 차단')); both.end(); assert.equal(popupMenu.isOpen, false)
  // A menu that is not the panel's is left alone.
  const other = panel(); popupMenu.open({ x: 0, y: 0 }, [{ label: 'x', onSelect() {} }]); other.end(); assert.equal(popupMenu.isOpen, true); popupMenu.close()
  // Items that change under an open menu do not close it.
  let closed = 0; popupMenu.open({ x: 0, y: 0 }, [{ label: 'x', disabled: true, onSelect() {} }], { onClose: () => { closed++ } }); popupMenu.renew([{ label: 'x', onSelect() {} }]); assert.deepEqual([popupMenu.isOpen, closed], [true, 0]); popupMenu.close(); assert.equal(closed, 1)
  popupMenu.renew([{ label: 'x', onSelect() {} }]); assert.equal(popupMenu.isOpen, false, 'none is opened by it')
})

test('#810 the size is tdesktop\'s, and five buttons still fit the narrowest panel', () => {
  const css = readFileSync('src/renderer/src/styles/info.css', 'utf8'), rule = /\.profile-action \{([^}]*)\}/.exec(css)![1]!
  assert.match(rule, /flex: 1 1 0/); assert.match(rule, /min-width: 0/); assert.match(rule, /height: 52px/); assert.match(rule, /font-size: 11px/)
  const row = /\.profile-actions \{[^}]*gap: (\d+)px; padding: 0 (\d+)px/.exec(css)!, each = (292 - 2 * Number(row[2]) - 4 * Number(row[1])) / 5; assert.ok(each >= 46, `${each} px each`)
})

// #822: over a dark panel the menu had the panel's own colour (--card both) and no edge to be seen by.
test('#822 a dark menu has a faint edge that takes no room, and a light one stays as it was', () => {
  const css = readFileSync('src/renderer/src/styles/ui.css', 'utf8')
  const edge = [...css.matchAll(/^([^\n{]*\.popup-menu) \{([^}]*)\}/gm)].map(match => [match[1]!, match[2]!.trim()] as const), dark = edge.filter(([selector]) => selector.includes('data-theme'))
  assert.deepEqual(dark, [[':root:is([data-theme=dark], [data-theme=black]) .popup-menu', 'outline: 1px solid var(--glass-border); outline-offset: -1px']])
  for (const [selector, rule] of edge) if (!selector.includes('data-theme')) assert.doesNotMatch(rule, /(^|[;\s])(border|outline)\s*:/, selector)
})

// #361: a person who left Morse has the screen the phones draw — the grey picture and «탈퇴한 계정» where the name is — and what is the chat's own, not one sentence
// in the middle of the panel. Nothing about the person: no presence, ID, note or groups in common (Android ContactProfileView.kt:365-431).
test('#361 one who left: the grey picture and «탈퇴한 계정», with what is the chat\'s own', async () => {
  const gone = profile({ status: 'unavailable', gone: true, displayName: '', originalName: '', visibility: 'unknown', photoShown: false, userId: '', bio: '', local: { status: 'loading', name: '', note: '' }, message: '탈퇴했거나 현재 프로필을 확인할 수 없는 사용자입니다.' })
  await world({ dialogs: [dialog({})], profile: gone })
  for (const drawn of [panel(), draw(PersonPanel as never, { accountUid: me, person: { uid: ann, hint: '', back: null } })]) {
    const cover = drawn.all.find(each => each.props.className === 'info-cover'); assert.ok(cover, drawn.text)
    assert.equal(wrote(drawn.all.find(each => each.type === 'h2')), '탈퇴한 계정'); assert.equal(flat(cover.props.children).find(each => typeof each.type === 'function' && each.type.name === 'Avatar')!.props.kind, 'deleted')
    assert.ok(!drawn.text.includes('탈퇴했거나')); assert.deepEqual(names(drawn), ['알림', '검색', '더보기']); assert.ok(!rows(drawn).some(row => row.startsWith('Morse ID') || row === '메모' || row === '연락처에 추가')); drawn.end()
  }
  await world({ profile: gone }); const alone = draw(PersonPanel as never, { accountUid: me, person: { uid: ann, hint: '', back: null } })
  assert.equal(wrote(alone.all.find(each => each.type === 'h2')), '탈퇴한 계정'); assert.deepEqual(names(alone), []); alone.end()
  // One that cannot be read says so, as before.
  await world({ dialogs: [dialog({})], profile: profile({ status: 'unavailable', message: '이 사용자를 확인할 수 없습니다.' }) }); const unread = panel(); assert.ok(unread.text.includes('이 사용자를 확인할 수 없습니다.'), unread.text)
  assert.match(readFileSync('src/main/accounts/contacts.ts', 'utf8'), /if \(doc && boolField\(doc\.fields, 'accountDeleted'\)\) \{[\s\S]{0,700}contact, gone: true \}/)
})
