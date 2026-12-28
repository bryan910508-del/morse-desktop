import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore } from '../../src/main/platform/settings'
import { notifyView } from '../../src/shared/notify-view'

// #1091 (the user 12-27 14:03 «응 권장대로», the review's line): only one who installs Morse for the first time sees a notification's name and words from
// the start. A computer in use stays as it is, also where its file does not hold the setting.
async function opened(contents?: string, kept?: string): Promise<{ view: string; again: string; muted: boolean[]; directory: string }> {
  const directory = await mkdtemp(join(tmpdir(), 'morse-first-'))
  if (kept) { await mkdir(join(directory, kept), { recursive: true }) }
  if (contents !== undefined) await writeFile(join(directory, 'preferences.json'), contents)
  const muted: boolean[] = []
  const view = async (): Promise<string> => { const settings = new SettingsStore(directory); await settings.load(); muted.push(settings.preferences.badgeIncludeMuted); return notifyView(settings.preferences) }
  return { view: await view(), again: await view(), muted, directory }
}
const file = (preferences: object): string => JSON.stringify({ version: 1, preferences })

test('#1091 a new install shows the name and the words, and says so in its file at once', async () => {
  const first = await opened(); assert.deepEqual([first.view, first.again], ['preview', 'preview'])
  const written = (JSON.parse(await readFile(join(first.directory, 'preferences.json'), 'utf8')) as { preferences: Record<string, unknown> }).preferences
  assert.deepEqual([written.showNotificationName, written.showNotificationPreview], [true, true])
  const settings = new SettingsStore(first.directory); await settings.load(); await settings.update({ showNotificationName: false, showNotificationPreview: false })
  const later = new SettingsStore(first.directory); await later.load(); assert.equal(notifyView(later.preferences), 'nothing', 'turned off, it stays off')
  assert.equal(notifyView(later.preferences, true), 'nothing'); assert.equal(notifyView({ showNotificationName: true, showNotificationPreview: true }, true), 'nothing', 'locked: nothing, as before')
})
test('#1091 the icon\'s number: a new install leaves muted chats out, a computer in use counts as it did', async () => {
  const first = await opened(); assert.deepEqual(first.muted, [false, false])
  const settings = new SettingsStore(first.directory); await settings.load(); await settings.update({ badgeIncludeMuted: true })
  const later = new SettingsStore(first.directory); await later.load(); assert.equal(later.preferences.badgeIncludeMuted, true, 'the switch still turns it on')
  for (const [what, contents, expected, kept] of [
    ['its file counts them', file({ chatTheme: 'classic', badgeIncludeMuted: true }), true], ['its file leaves them out', file({ chatTheme: 'classic', badgeIncludeMuted: false }), false],
    ['a file that does not hold it', file({ theme: 'dark' }), true], ['only its theme written', file({ chatTheme: 'cloud' }), true], ['a value that cannot be read', file({ badgeIncludeMuted: 'no' }), true],
    ['a damaged file', '{"version":1,"prefer', true], ['no file, but an account is kept here', undefined, true, 'accounts']
  ] as [string, string | undefined, boolean, string?][]) assert.deepEqual((await opened(contents, kept)).muted, [expected, expected], what)
})
test('#1091 a computer in use stays as it was', async () => {
  const cases: [string, string | undefined, string, string?][] = [
    ['its file says hidden', file({ chatTheme: 'classic', showNotificationName: false, showNotificationPreview: false }), 'nothing'],
    ['the name only', file({ chatTheme: 'classic', showNotificationName: true, showNotificationPreview: false }), 'name'],
    ['both', file({ chatTheme: 'classic', showNotificationName: true, showNotificationPreview: true }), 'preview'],
    ['a file from before the name box, hidden', file({ showNotificationPreview: false }), 'nothing'],
    ['a file from before the name box, shown', file({ showNotificationPreview: true }), 'preview'],
    ['a file that does not hold it', file({ theme: 'dark' }), 'nothing'],
    ['a 0.241.6x install that only had its theme written', file({ chatTheme: 'cloud' }), 'nothing'],
    ['no settings in it', JSON.stringify({ version: 1 }), 'nothing'],
    ['a value that cannot be read', file({ showNotificationPreview: 'yes', showNotificationName: 3 }), 'nothing'],
    ['a damaged file', '{"version":1,"prefer', 'nothing'],
    ['no file, but an account is kept here', undefined, 'nothing', 'accounts']
  ]
  for (const [what, contents, expected, kept] of cases) { const at = await opened(contents, kept); assert.deepEqual([at.view, at.again], [expected, expected], what) }
})
