import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileThumbnail, fileThumbWaitMs } from '../../src/main/media/file-thumb'

// Review 12-22 23:5x ⑤: the system's thumbnail (QuickLook on a Mac, the shell's on Windows) was awaited with no bound — a
// file on a slow disk or a share, or a heavy PDF, held the file's send for as long as the system took. It now waits 2.5 s
// at most; past that the file goes without a picture, as one the system cannot draw.
test('a system thumbnail that does not come in 2.5 s leaves the file without a picture, and the send goes on', async () => {
  assert.equal(fileThumbWaitMs, 2500)
  const started = Date.now()
  const result = await Promise.race([fileThumbnail('/x/slow.pdf', () => new Promise(() => {})), new Promise<string>(resolve => setTimeout(() => resolve('still waiting'), 4000))])
  assert.equal(result, '')
  assert.ok(Date.now() - started < 3200, String(Date.now() - started))
})
