import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { DialogAvatars } from '../../src/main/accounts/dialog-avatars'
import { forgetImages, rememberImage, restorePictures } from '../../src/main/accounts/userpic-images'
import type { ReadCredentials } from '../../src/main/network/firestore-rpc'
import type { FirestoreDocument } from '../../src/main/network/firestore-values'
import { photoListWaits } from '../../src/renderer/src/ui/avatar'

// B590 (review 19:4x): unlocking showed the chat list's pictures as initials first. The lock dropped the rows' entries
// with the pictures, and B288 put back only the bytes; a refused empty list also left a 3-second resend in the way.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const docs: Record<string, FirestoreDocument> = {
  g1: { name: 'projects/p/databases/(default)/documents/chats/g1', fields: { photoURL: { stringValue: 'https://pictures/g1' } }, updateTime: '2026-11-10T00:00:00Z' } as FirestoreDocument,
  g2: { name: 'projects/p/databases/(default)/documents/chats/g2', fields: { photoURL: { stringValue: 'https://pictures/g2' } }, updateTime: '2026-11-10T00:00:00Z' } as FirestoreDocument
}
const auth = { signal: new AbortController().signal } as unknown as ReadCredentials
const make = (): DialogAvatars => new DialogAvatars('me', auth, id => { const doc = docs[id]; if (!doc) throw new Error('no doc'); return doc },
  () => {}, () => { throw new Error('not a person') }, async () => new Response(null, { status: 404 }))

test('unlocked: the rows that were on screen draw their pictures in the first list, not their initials', async () => {
  forgetImages()
  rememberImage('https://pictures/g1', Buffer.from(png), 'image/png'); rememberImage('https://pictures/g2', Buffer.from(png), 'image/png')
  const avatars = make()
  avatars.setVisible(['g1', 'g2'])
  assert.equal(avatars.snapshot('g1')?.status, 'ready')
  // The lock (session.setLocked): the addresses and the rows are kept, everything else goes.
  const drawn = avatars.drawnPictures(), visible = avatars.visibleIds()
  avatars.clear(); forgetImages()
  assert.deepEqual(visible, ['g1', 'g2'])
  assert.equal(avatars.snapshot('g1')?.status, 'idle', 'locked: nothing to draw')
  // The unlock (restoreLockedPictures): the bytes come back from the cache file — alone, the rows stay initials (B590).
  assert.equal(await restorePictures(drawn, async () => ({ bytes: Buffer.from(png), mime: 'image/png' }), () => true), 2)
  assert.equal(avatars.snapshot('g1')?.status, 'idle', 'the bytes alone draw nothing')
  avatars.restoreVisible(visible)
  assert.equal(avatars.snapshot('g1')?.status, 'ready'); assert.equal(avatars.snapshot('g2')?.status, 'ready')
  await avatars.close(); forgetImages()
})

test('a list the window sent since the unlock stands; the session restores the rows inside restoreLockedPictures', async () => {
  forgetImages()
  rememberImage('https://pictures/g2', Buffer.from(png), 'image/png')
  const avatars = make()
  avatars.setVisible(['g2'])
  avatars.restoreVisible(['g1', 'g2'])
  assert.deepEqual(avatars.visibleIds(), ['g2'])
  await avatars.close(); forgetImages()
  const session = readFileSync('src/main/accounts/session.ts', 'utf8')
  assert.match(session, /this\.lockedVisible = lockedRows; this\.dialogAvatars\.clear\(\)/)
  assert.match(session, /finally \{\n\s+if \(!this\.closed && !this\.locked\) \{ this\.dialogAvatars\.restoreVisible\(visible\); this\.discussionAvatars\.resume\(\) \}/)
  assert.match(session, /this\.lockedPictures = \[\.\.\.lockedDialogPictures, \.\.\.lockedChannelPictures\]/)
})

test('the lock takes what the list draws before it marks itself locked: a prune after that drops every row (app check «ready 0 of 3»)', () => {
  forgetImages()
  rememberImage('https://pictures/g1', Buffer.from(png), 'image/png')
  let locked = false
  const avatars = new DialogAvatars('me', auth, id => { if (locked) throw new Error('locked'); const doc = docs[id]; if (!doc) throw new Error('no doc'); return doc },
    () => {}, () => { throw new Error('not a person') }, async () => new Response(null, { status: 404 }))
  avatars.setVisible(['g1'])
  const before = avatars.drawnPictures()
  assert.deepEqual(before, ['https://pictures/g1'])
  // session.setLocked: `locked` is set, then rebuild() prunes — the sources refuse and the entries go.
  locked = true; avatars.prune()
  assert.deepEqual(avatars.drawnPictures(), [], 'taken after the prune, nothing is left to put back')
  void avatars.close(); forgetImages()
  const session = readFileSync('src/main/accounts/session.ts', 'utf8'), body = session.slice(session.indexOf('  setLocked(locked: boolean): void {'))
  const taken = body.indexOf('const lockedDialogPictures = locked ? this.dialogAvatars.drawnPictures() : [], lockedRows = locked ? this.dialogAvatars.visibleIds() : []')
  const channel = body.indexOf('const lockedChannelPictures = locked ? this.discussionAvatars.drawnPictures() : []')
  const marked = body.indexOf('this.locked = locked'), rebuilt = body.indexOf('this.rebuild()')
  assert.ok(taken > 0 && channel > 0 && taken < marked && channel < marked && marked < rebuilt, 'taken before `locked` is set and before the rebuild')
})

test('a change is not swallowed by the resend timer of a refused list, and a locked window may let its list go', () => {
  assert.equal(photoListWaits({ timer: null, retry: false }, false), false)
  assert.equal(photoListWaits({ timer: 1, retry: false }, false), true, 'changes still go together')
  assert.equal(photoListWaits({ timer: 1, retry: true }, false), false, 'a change replaces the 3-second resend')
  assert.equal(photoListWaits({ timer: 1, retry: true }, true), true)
  const index = readFileSync('src/main/index.ts', 'utf8')
  for (const name of ['visible-dialog-photos', 'visible-contact-photos']) {
    const body = index.slice(index.indexOf(`handle('${name}'`), index.indexOf(`handle('${name}'`) + 500)
    assert.match(body, /const list = visibleDialogPhotos\(ids\)\n\s+if \(screenLocked && list\.length\) throw/, name)
  }
})
