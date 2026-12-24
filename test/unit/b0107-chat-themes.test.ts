import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../../src/main/platform/settings'
import { preferencePatch } from '../../src/shared/validation'
import { chatThemeIds, chatThemePalettes, defaultChatTheme } from '../../src/shared/chat-themes'
import { groupNameColorIndex, groupNameColors } from '../../src/shared/group-name-colors'

// User 12-06 21:4x «권장대로» (review 21:4x/21:5x, contracts/chat-themes-decisions.md): chat themes — a light and a dark
// picture with one set of colours to match, the mode followed. Nine picture themes and «클래식» (the look as it is).
// (a) one who used the app before keeps «클래식»; only a new install starts on «구름». The three apps decide it the same
// way, once, when the theme version first runs: the theme key is there, or an account/saved session is there, or the
// settings file is there from before → «클래식»; none → «구름»; the decision is written at once (review 21:4x 덧 —
// Desktop writes every preference on any write, so a file with no theme key is not a new install).
// Values: reports/marketing/screenshots-2026-12/out/cloud-themes/tokens.json (tools/cloud-themes.mjs, 12-06 21:4x).

async function userData(files: Record<string, string> = {}, dirs: string[] = []) {
  const directory = await mkdtemp(join(tmpdir(), 'morse-themes-'))
  for (const dir of dirs) await mkdir(join(directory, dir), { recursive: true })
  for (const [path, contents] of Object.entries(files)) { await mkdir(join(directory, path, '..'), { recursive: true }); await writeFile(join(directory, path), contents) }
  return { directory, prefs: join(directory, 'preferences.json'), done: () => rm(directory, { recursive: true, force: true }) }
}
const fileTheme = async (path: string) => JSON.parse(await readFile(path, 'utf8')).preferences?.chatTheme

test('CT-1 a new install starts on «구름» and the decision is written at once', async () => {
  const fresh = await userData()
  try {
    assert.equal(defaultChatTheme, 'cloud')
    const store = new SettingsStore(fresh.directory); await store.load()
    assert.equal(store.preferences.chatTheme, 'cloud')
    assert.equal(await fileTheme(fresh.prefs), 'cloud', 'written at once, not decided again on the next start')
  } finally { await fresh.done() }
})

test('CT-2 one who used the app before keeps «클래식»: a settings file from before, or an account kept on this device', async () => {
  const before = await userData({ 'preferences.json': JSON.stringify({ version: 1, preferences: { theme: 'system', laterSetting: 7 } }) })
  const account = await userData({ 'credentials/accounts.json': '{}' })
  const legacy = await userData({ 'credentials/desktop-credential.bin': 'x' })
  const local = await userData({}, ['accounts/someone'])
  try {
    for (const place of [before, account, legacy, local]) {
      const store = new SettingsStore(place.directory); await store.load()
      assert.equal(store.preferences.chatTheme, 'classic', place.directory)
      assert.equal(await fileTheme(place.prefs), 'classic', 'written at once')
    }
    assert.ok((await readFile(before.prefs, 'utf8')).includes('laterSetting'), 'a later version\'s setting in the file is kept as it was')
  } finally { for (const place of [before, account, legacy, local]) await place.done() }
})

test('CT-3 a theme once decided is read as it is and not decided again; one this version does not know does not refuse the file', async () => {
  const chosen = await userData({ 'preferences.json': JSON.stringify({ version: 1, preferences: { chatTheme: 'dawn' } }) })
  const later = await userData({ 'preferences.json': JSON.stringify({ version: 1, preferences: { chatTheme: 'neon' } }) })
  try {
    const written = (await stat(chosen.prefs)).mtimeMs
    const store = new SettingsStore(chosen.directory); await store.load()
    assert.equal(store.preferences.chatTheme, 'dawn')
    assert.equal((await stat(chosen.prefs)).mtimeMs, written, 'not written again')
    const next = new SettingsStore(later.directory); await next.load()
    assert.equal(next.preferences.chatTheme, defaultChatTheme, 'a theme a later version added reads as the default here')
    assert.throws(() => preferencePatch({ chatTheme: 'neon' }), 'the window may not set one that is not there')
    for (const id of chatThemeIds) assert.deepEqual(preferencePatch({ chatTheme: id }), { chatTheme: id })
  } finally { await chosen.done(); await later.done() }
})

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return Math.round((x + 0.05) / (y + 0.05) * 100) / 100 }

test('CT-4 every picture theme in both modes keeps words readable: text, time, links on both bubbles 4.5, an icon on the accent 4.5', () => {
  assert.deepEqual([...chatThemeIds], ['classic', 'cloud', 'dawn', 'dusk', 'aurora', 'aura', 'olive', 'stripes', 'swirl', 'drift'])
  for (const id of chatThemeIds.filter(id => id !== 'classic')) {
    for (const mode of ['light', 'dark'] as const) {
      const p = chatThemePalettes[id as Exclude<typeof id, 'classic'>][mode], at = `${id} ${mode}`
      for (const bubble of [p.in, p.out]) {
        assert.ok(contrast(p.text, bubble) >= 4.5, `${at} text`)
        assert.ok(contrast(p.weak, bubble) >= 4.5, `${at} time`)
        assert.ok(contrast(p.accentText, bubble) >= 4.5, `${at} link`)
      }
      assert.ok(contrast(p.onAccent, p.accent) >= 4.5, `${at} icon on the accent`)
      for (const name of groupNameColors[mode]) assert.ok(contrast(name, p.in) >= 4.5, `${at} group name ${name}`)
    }
  }
  assert.deepEqual(chatThemePalettes.cloud.light, { out: '#FFDFCB', in: '#FFFCFA', text: '#382A23', weak: '#766358', accent: '#DC4C15', accentText: '#C02F00',
    onAccent: '#111214', bar: 'rgba(255,246,241,.74)', barText: '#382A23', chip: 'rgba(64,46,37,.68)' }, 'the contract\'s values, the default theme to the letter (#263 12-07 15:3x: tokens.json chip .68)')
})

test('CT-5 a group sender\'s name takes one of twenty colours by the same rule as iOS and Android (Java string hash, floorMod 20)', () => {
  assert.equal(groupNameColors.light.length, 20); assert.equal(groupNameColors.dark.length, 20)
  assert.equal(groupNameColors.light[0], '#2D6ED6', 'the light table of contract §6')
  assert.equal(groupNameColors.dark[0], '#6FA8FF', 'the dark table as iOS (MorseChatBubbleLayoutMetrics.swift groupSenderNameColor)')
  for (const name of groupNameColors.light) { assert.ok(contrast(name, '#FFFFFF') >= 4.5, name); assert.ok(contrast(name, '#F5F6F8') >= 4.5, name) }
  assert.deepEqual(['abc', 'polygenelubricants', 'u1Kx9QpZ', '전영찬', 'a😀'].map(groupNameColorIndex), [14, 12, 11, 11, 16])
  const message = readFileSync('src/renderer/src/history/message.tsx', 'utf8'), tokens = readFileSync('src/renderer/src/styles/tokens.css', 'utf8')
  assert.match(message, /className="bubble-name ellipsis"[^>]*style=\{nameStyle\}/, 'both name lines carry the sender\'s colour')
  assert.match(message, /const nameStyle = \{ color: `var\(--name-\$\{groupNameColorIndex\(message\.senderId\)\}\)` \}/)
  for (const mode of ['light', 'dark', 'black']) assert.match(tokens, new RegExp(`data-theme=${mode}\\][^}]*--name-19:`), `${mode} has the twenty`)
})
