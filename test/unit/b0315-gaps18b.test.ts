import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as kind from '../../src/renderer/src/history/drop-kind'

// P2 gaps-18 ★10 (reports/desktop/2026-12-06-p2-gaps-18.md) @42f8a36d4: dragging a file that is not a photo or a video shows only «파일로
// 보내기» — tdesktop's state is Files unless every file is media (storage_media_prepare.cpp:317-330 ComputeMimeDataState) and its Files
// area hides the photo one (history_drag_area.cpp:210-218 attachDragPhoto->hideFast()). Morse showed «사진·동영상으로 보내기» for a PDF
// too, and a drop there failed («이 형식은 사진·동영상 전송을 지원하지 않습니다», main/media/media-type.ts).
test('G18B-1 only files main takes as photos or videos keep the photo zone', () => {
  const only = (kind as unknown as Record<string, unknown>).dropsOnlyFiles as ((items: { kind: string; type: string }[]) => boolean) | undefined
  assert.equal(typeof only, 'function', 'drop-kind.ts dropsOnlyFiles')
  assert.equal(only!([{ kind: 'file', type: 'image/jpeg' }, { kind: 'file', type: 'video/mp4' }]), false)
  assert.equal(only!([{ kind: 'file', type: 'IMAGE/PNG' }, { kind: 'file', type: 'image/webp' }, { kind: 'file', type: 'image/gif' }, { kind: 'file', type: 'video/quicktime' }]), false)
  assert.equal(only!([{ kind: 'file', type: 'application/pdf' }]), true)
  assert.equal(only!([{ kind: 'file', type: 'image/jpeg' }, { kind: 'file', type: '' }]), true, 'one of unknown type: files')
  assert.equal(only!([{ kind: 'file', type: 'image/heic' }]), true, 'a kind main does not send as a photo')
  assert.equal(only!([{ kind: 'string', type: 'text/plain' }]), false, 'no file: as before')
  const widget = readFileSync('src/renderer/src/history/history-widget.tsx', 'utf8')
  assert.match(widget, /setDropFilesOnly\(dropsOnlyFiles\(event\.dataTransfer\.items\)\)/)
  assert.match(widget, /\{!dropFilesOnly && <div className=\{`drop-zone\$\{dragging === 'media'/)
})
