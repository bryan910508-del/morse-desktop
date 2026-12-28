import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'

// P2 gaps-84 F4: a long file name was cut at its end, its extension lost («보고서_최종_2…»). tdesktop elides the middle
// (history_view_document.cpp:1057-1063 elisionMiddle) and iOS too (MorseChatUIKitNativeMediaBubbleRow.swift:3052
// byTruncatingMiddle): the end of the name with its extension stays, the part before it gives way.
test('G84-F4 a file name keeps its end and extension', async () => {
  const { fileNameEnds } = await import('../../src/shared/file-name')
  assert.deepEqual(fileNameEnds('보고서_최종_2026_수정본.pdf'), ['보고서_최종_2026_', '수정본.pdf'])
  assert.deepEqual(fileNameEnds('archive.tar.gz'), ['archive.', 'tar.gz'])
  assert.deepEqual(fileNameEnds('README'), ['RE', 'ADME'])
  assert.deepEqual(fileNameEnds('a.b'), ['', 'a.b'])
  for (const path of ['src/renderer/src/history/message.tsx', 'src/renderer/src/info/shared-media.tsx']) {
    assert.match(readFileSync(path, 'utf8'), /<FileName name=\{part\.name\} \/>/, path)
  }
  const ui = readFileSync('src/renderer/src/ui/file-name.tsx', 'utf8')
  assert.match(ui, /<strong className="file-name" title=\{name\}><span className="file-name-head">\{head\}<\/span><span className="file-name-tail">\{tail\}<\/span><\/strong>/)
  const css = readFileSync('src/renderer/src/styles/base.css', 'utf8')
  assert.match(css, /\.file-name \{ display: flex; min-width: 0; white-space: pre \}/)
  assert.match(css, /\.file-name-head \{ overflow: hidden; text-overflow: ellipsis; min-width: 0 \}/)
  assert.match(css, /\.file-name-tail \{ flex: none \}/)
})

// Carried 12-25: what the cut may not do to a name. A space at the cut was lost («final v2.pdf» read «finalv2.pdf»: a line's
// own ends are collapsed), so the row keeps its spaces; a letter is never cut in two (a Mac's names are written in parts, 정 =
// ᄌ + ᅥ + ᆼ, and an emoji may be several characters); and a name with letters that run right to left stays in one piece.
test('G84-F4 the cut keeps spaces, whole letters and names that run right to left', async () => {
  const { fileNameEnds } = await import('../../src/shared/file-name')
  assert.deepEqual(fileNameEnds('final v2.pdf'), ['final', ' v2.pdf'])
  assert.deepEqual(fileNameEnds('a\nb\tc 1.pdf'), ['a b ', 'c 1.pdf'])
  const parts = '최종수정본.pdf'.normalize('NFD')
  assert.deepEqual(fileNameEnds(parts), ['최종'.normalize('NFD'), '수정본.pdf'.normalize('NFD')])
  assert.deepEqual(fileNameEnds('사진👨‍👩‍👧가나.png'), ['사진', '👨‍👩‍👧가나.png'])
  for (const name of ['תמונה חדשה.pdf', 'صورة جديدة.pdf', 'a\u202Efdp.exe']) assert.deepEqual(fileNameEnds(name), [name, ''])
})
