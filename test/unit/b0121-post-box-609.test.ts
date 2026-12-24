import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { emojiPlace, postMediaLayout } from '../../src/renderer/src/channels/post-box-layout'
import { layoutMediaGroup } from '../../src/shared/grouped-layout'

// #609 (가) (the user 12-24 «계속» to ga-now-and-new.png): the channel's post box — pictures across the box in the album's shape, several lines
// of words with emoji, who can see it in words, «추가 · 취소 · 게시» at the foot.
const read = (path: string): string => readFileSync(path, 'utf8')
const box = read('src/renderer/src/channels/channel-post-box.tsx'), css = read('src/renderer/src/styles/channels.css')

test('#609 several pictures are laid out as the chat lays out an album; one by its own shape', () => {
  const sizes = [{ width: 1560, height: 1040 }, { width: 1000, height: 1000 }, { width: 1000, height: 1000 }, { width: 1000, height: 1000 }]
  const rects = layoutMediaGroup(sizes), { ratio, tiles } = postMediaLayout(sizes), width = Math.max(...rects.map(rect => rect.x + rect.width)), height = Math.max(...rects.map(rect => rect.y + rect.height))
  assert.equal(tiles.length, 4); assert.ok(Math.abs(ratio - width / height) < .001)
  assert.deepEqual(tiles.map(tile => Math.round(tile.width * width / 100)), rects.map(rect => rect.width))
  assert.deepEqual(postMediaLayout([{ width: 1080, height: 1920 }]), { ratio: 1080 / 1920, tiles: [{ left: 0, top: 0, width: 100, height: 100 }] })
  assert.equal(postMediaLayout([{ width: 4000, height: 200 }]).ratio, 5, 'a very long one keeps room for its buttons')
  assert.equal(postMediaLayout([{ width: 200, height: 4000 }]).ratio, 1 / 3)
  assert.equal(postMediaLayout([{}]).ratio, 16 / 9, 'a video not read yet')
  for (let count = 2; count <= 10; count++) for (const tile of postMediaLayout(Array.from({ length: count }, () => ({}))).tiles) assert.ok(tile.width > 20 && tile.left + tile.width <= 100.1 && tile.top + tile.height <= 100.1, `${count}`)
})

test('#609 the emoji open where there is room, inside the window', () => {
  const view = { width: 1000, height: 760 }
  assert.deepEqual(emojiPlace({ top: 550, bottom: 580, right: 700 }, view), { left: 340, top: 162, width: 360, height: 380 })
  for (const [top, height] of [[60, 600], [300, 600], [330, 600], [40, 480]] as const) {
    const place = emojiPlace({ top, bottom: top + 30, right: 700 }, { width: 900, height })
    assert.ok(place.top >= 8 && place.top + place.height <= height && place.left >= 8, `${top} ${height} ${JSON.stringify(place)}`)
    assert.ok(place.top + place.height <= top || place.top >= top + 30, 'its own button stays in sight')
  }
  assert.equal(emojiPlace({ top: 550, bottom: 580, right: 300 }, { width: 340, height: 760 }).width, 324)
})

test('#609 one press is one post: what is on its way is known before the box is drawn again, and a sent box sends nothing more', () => {
  const send = box.slice(box.indexOf('async function send('), box.indexOf('// ChannelService.createPost'))
  assert.match(send, /const content = latest\.current, items = photosRef\.current\n\s+if \(onItsWay\.current \|\|/, 'read as it is now, not as last drawn')
  assert.match(send, /onItsWay\.current = true\n/)
  assert.equal(send.match(/onItsWay\.current = false/g)?.length, 1, 'let go only when it failed')
  assert.match(send, /\} catch \(reason\) \{\n\s+onItsWay\.current = false/)
  assert.match(send, /items\.map\(photo => photo\.kind === 'image' \? photo\.bytes/)
  assert.match(box, /if \(sendsOnEnter\(event\.nativeEvent, platform, enterToSend\)\) \{ event\.preventDefault\(\); if \(!event\.repeat\) void send\(\) \}/, 'Enter as the chat\'s send box, by the person\'s own setting')
})

test('#609 the buttons are the box\'s foot; when the window is low the pictures give way, not they', () => {
  assert.match(box, /buttons=\{<>[\s\S]*?\{tr\('추가'\)\}<\/button>\s*<span className="box-buttons-gap" \/>[\s\S]*?\{tr\('취소'\)\}<\/button>[\s\S]*?\{going === null \? tr\('게시'\) : [^\n]*<\/button>\s*<\/>\}>/) // #658: how far it is, in its place
  assert.match(css, /\.post-box-media \{ flex: 0 1 calc\(100cqw \/ var\(--ratio\)\); min-height: 120px; overflow: hidden auto; container-type: size;/)
  for (const part of ['words', 'audience']) assert.match(css, new RegExp(`\\.post-box-${part} \\{[^}]*flex: none`), part)
  assert.match(box, /tr\('모두 공개'\)/); assert.match(box, /tr\('누구나 볼 수 있어요'\)/)
})

test('#609 the pencil opens the chat\'s editor over the photo as it was picked, with what was done to it before', () => {
  assert.match(box, /showPhotoEditor\(photo\.picked, photo\.edit, async result => \{\n\s+const ready = await readyPhoto\(result \? result\.bytes : new Uint8Array\(await photo\.picked\.arrayBuffer\(\)\)\)/)
  assert.match(box, /const picked = new Blob\(\[new Uint8Array\(file\.bytes\)\]\)\n\s+prepared\.push/, 'kept before the photo is made ready, which empties what it is given')
  assert.match(read('src/renderer/src/media/photo-editor.tsx'), /if \(typeof file === 'string'\) \{/)
})

test('#609 what is dropped or pasted is read by main as a picked file is; the window gets no path', () => {
  const main = read('src/main/index.ts'), preload = read('src/preload/index.ts')
  const handler = main.slice(main.indexOf("handle('add-channel-post-media'"), main.indexOf("handle('preview-channel-post-video'"))
  assert.match(handler, /if \(screenLocked\)/); assert.match(handler, /isAbsolute\(value\.path\)/); assert.match(handler, /return readPostMedia\(owner, entries\.slice\(0, room\)\)/)
  assert.match(main, /return readPostMedia\(owner, result\.filePaths\.slice\(0, room\)\.map\(path => \(\{ path \}\)\)\)/)
  const added = preload.slice(preload.indexOf('addChannelPostMedia:'), preload.indexOf("'morse:add-channel-post-media'"))
  assert.match(added, /const path = webUtils\.getPathForFile\(file\)\n\s+if \(path\) return \{ path \}/)
  assert.match(box, /if \(gone\.current\) \{ for \(const file of files\) if \(file\.kind === 'video'\) void window\.morse\.releaseChannelPostVideo/, 'a box closed meanwhile lets the videos go')
})
