import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { macDownloadedMark, zoneMarker, type ZoneMarkDeps } from '../../src/main/platform/zone-mark'

// A received file saved or opened on a Mac carries macOS's downloaded mark, so one that runs is asked about first — file by file, where Windows' zone is
// written, and not by LSFileQuarantineEnabled: that marks the update this app downloads too, and Squirrel.Mac's ShipIt leaves the mark on the new app's own
// folder (b0315-mac-quarantine.test.ts; reports/desktop/2026-12-25-shipped-only.md).
test('a Mac marks the file as macOS marks a download, and nothing is asked of Windows\' policy', async () => {
  const marked: { path: string; value: string }[] = []
  let asked = 0
  const deps: ZoneMarkDeps = { platform: 'darwin', policy: async () => { asked++; return '' }, write: async () => { assert.fail('no stream on a Mac') }, quarantine: async (path, value) => { marked.push({ path, value }) } }
  await zoneMarker(deps)('/Users/a/Downloads/report.command')
  assert.equal(marked[0]?.path, '/Users/a/Downloads/report.command')
  assert.match(marked[0]!.value, /^0081;[0-9a-f]{8};Morse;$/)
  assert.equal(asked, 0)
})
test('a disk that keeps no marks leaves the file as it is, quietly', async () => {
  await assert.doesNotReject(zoneMarker({ platform: 'darwin', policy: async () => '', write: async () => {}, quarantine: async () => { throw new Error('not supported') } })('/Volumes/USB/a.command'))
})
test('the mark\'s time is when it was saved', () => {
  assert.equal(macDownloadedMark(1766600000000), `0081;${(1766600000).toString(16)};Morse;`)
})
test('on a Mac the file really has it', { skip: process.platform !== 'darwin' }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mark-'))
  try {
    const file = join(folder, '-받은 파일 «1».command'); writeFileSync(file, 'x')
    await zoneMarker()(file)
    assert.match(execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file], { encoding: 'utf8' }), /^0081;[0-9a-f]{8};Morse;/)
  } finally { rmSync(folder, { recursive: true, force: true }) }
})
