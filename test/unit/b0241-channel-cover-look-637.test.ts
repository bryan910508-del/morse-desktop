import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import './b384-dom-stub'
import React, { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ChannelSidePanel } from '../../src/renderer/src/channels/channel-info-panel'
import { ChannelSection } from '../../src/renderer/src/channels/channel-section'
import { desktop } from '../../src/renderer/src/app/store'

// #637 (the user, 12-24): a cover is seen whole — over a blurred copy of itself in a wide window, filling the width at its own shape in the narrowest.
const external = React.useSyncExternalStore; Object.assign(React, { useSyncExternalStore: (subscribe: never, get: never) => external(subscribe, get, get) })
const url = 'morse://app/__channel-cover/t', image = (status: string) => ({ status, url: status === 'ready' ? url : null, message: '' })
let revision = 0
function draw(cover: unknown, hasCover = true, panel = false): string {
  const channel = { id: 'ch', status: 'ready', name: '채널', type: 'public', restricted: false, description: '', subscriberCount: 1, postCount: 0, hasCover, hasAvatar: false, avatar: null, cover, tags: null, discussion: null }
  desktop.replace({ revision: ++revision, activeAccountUid: 'me', dialogs: [], contacts: { items: [] }, preferences: {}, channelOperations: [], channels: { status: 'ready', items: [channel], posts: null } } as never)
  return renderToStaticMarkup(panel ? createElement(ChannelSidePanel, { accountUid: 'me', channelId: 'ch', right: 'info' }) : createElement(ChannelSection, { accountUid: 'me', channelId: 'ch', oneColumn: false, leftmost: false }))
}

test('#637 the cover is the whole picture over its blurred copy, on the channel and in its information', () => {
  for (const [html, place] of [[draw(image('ready')), 'profile'], [draw(image('ready'), true, true), 'info']] as const) {
    const cover = html.slice(html.indexOf(`class="channel-cover ${place}"`)); assert.ok(cover.length > 1, place)
    assert.match(cover, /^class="channel-cover \w+"><img class="behind" src="morse:\/\/app\/__channel-cover\/t"[^>]*aria-hidden="true"[^>]*\/><img src="morse:\/\/app\/__channel-cover\/t"/)
  }
})

test('#637 a cover on its way has its place already; none, or one that failed, is the letter as before', () => {
  assert.match(draw(image('loading')), /class="channel-cover profile"><span aria-hidden="true">채<\/span>/); assert.match(draw(null), /class="channel-cover profile"><span/)
  assert.match(draw(null, false), /class="channel-cover none"><span/); assert.match(draw(image('error')), /class="channel-cover none"><span/)
})

test('#637 the place: whole at the smallest window, 340 px in a wide one, no jump between', () => {
  const css = readFileSync('src/renderer/src/styles/channels.css', 'utf8')
  assert.match(css, /\.channel-cover img \{[^}]*object-fit: contain/); assert.match(css, /--full: calc\(100cqw \/ var\(--cover-ratio, \.8\)\)/)
  const rule = /\.channel-cover\.profile \{ height: clamp\(min\((\d+)px, var\(--full\)\), ([\d.]+)px - (\d+)cqw, var\(--full\)\) \}/.exec(css); assert.ok(rule)
  const [least, start, slope] = rule.slice(1).map(Number) as [number, number, number]
  const height = (width: number, ratio = .8): number => { const full = width / ratio; return Math.max(Math.min(least, full), Math.min(start - slope * width / 100, full)) }
  assert.equal(height(374), 374 / .8, 'the smallest window, its scroll bar taken off'); assert.ok(Math.abs(height(380) - 475) < 1); assert.equal(height(900), 340)
  for (let width = 374; width < 1200; width++) assert.ok(Math.abs(height(width + 1) - height(width)) < 1.3 && height(width) <= width / .8, String(width))
  assert.equal(height(374, 8 / 3), 374 * 3 / 8, 'an 8:3 one takes no more than it needs')
})

test('#637 beside the picture only its colours are left: no letter is seen as a patch of light, and no edge of the blur', () => {
  const css = readFileSync('src/renderer/src/styles/channels.css', 'utf8'), rule = /\.channel-cover img\.behind \{([^}]*)\}/.exec(css)?.[1] ?? ''
  const blur = Number(/blur\((\d+)px\)/.exec(rule)?.[1]), light = Number(/brightness\(([\d.]+)\)/.exec(rule)?.[1]), out = -Number(/inset: (-\d+)px/.exec(rule)?.[1])
  assert.ok(blur >= 70 && light <= .5, rule); assert.ok(out >= 2 * blur, 'past the place by as much as the blur reaches')
  assert.ok(rule.includes(`width: calc(100% + ${2 * out}px); height: calc(100% + ${2 * out}px)`), rule)
  assert.match(rule, /object-fit: fill/, 'the whole picture, so that what is beside it is of its own height')
})
