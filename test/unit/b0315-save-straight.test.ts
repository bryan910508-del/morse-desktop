import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import * as mediaSession from '../../src/main/media/media-session'

// Review 12-04 09:1x (security pass of rehearsal 0315 -7 … -12, P3 ×2): since D16 a save goes straight into the folder,
// no dialog. ① save-media did not look at the screen lock (choose/reset-download-folder do) — a save asked for while
// locked, or one whose video was still being completed when the app locked, wrote to disk all the same. ② the free name
// was checked (existsSync) and the file renamed over it later: a file of that name made in between was overwritten, with
// no one asked. A straight save never replaces a file; the dialog's own «replace?» is the only way to.

test('SV-1 a straight save places the file only where nothing is — never over a file made meanwhile', async () => {
  const placeNew = (mediaSession as Record<string, unknown>).placeNew as ((from: string, to: string) => Promise<void>) | undefined
  assert.equal(typeof placeNew, 'function', 'media-session places a straight save without replacing')
  const folder = await mkdtemp(join(tmpdir(), 'morse-save-'))
  try {
    const from = join(folder, '.part'), to = join(folder, 'a.jpg')
    await writeFile(from, 'new'); await writeFile(to, 'theirs')
    await assert.rejects(placeNew!(from, to), (error: NodeJS.ErrnoException) => error.code === 'EEXIST')
    assert.equal(await readFile(to, 'utf8'), 'theirs', 'the file made meanwhile stays')
    const free = join(folder, 'b.jpg')
    await placeNew!(from, free)
    assert.equal(await readFile(free, 'utf8'), 'new')
  } finally { await rm(folder, { recursive: true, force: true }) }
})

test('SV-2 save-media refuses while locked, and a straight save asks for a name that is not taken, exclusively', () => {
  const index = readFileSync('src/main/index.ts', 'utf8')
  const place = index.indexOf('const savePlace = async'), handler = index.slice(index.indexOf("handle('save-media'"), index.indexOf("handle('download-folder'"))
  assert.match(handler, /if \(screenLocked\) throw new Error\(tr\('화면 잠금을 해제해 주세요\.'\)\)[\s\S]*media\.save\(/, 'refused before anything')
  assert.match(index.slice(place), /^const savePlace = async \(name: string\): Promise<SaveTarget \| null> => \{\s*if \(screenLocked\) throw new Error/, 'and again when the place is chosen (a video completed meanwhile)')
  assert.match(handler, /const target = await savePlace\(name\)/); assert.match(index.slice(place, index.indexOf("handle('save-media'")), /exclusive: true/)
  const session = readFileSync('src/main/media/media-session.ts', 'utf8')
  assert.match(session, /code === 'EEXIST'\) continue/, 'a name taken meanwhile is asked again')
})
