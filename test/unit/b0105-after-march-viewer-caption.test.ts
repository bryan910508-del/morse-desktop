// Carried from the line after March (tests of dd9fdbaa).
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
// P2 gaps-74 T6: a caption shown translated in the chat came back in its original language in the viewer; tdesktop's viewer
// shows the translated text (media_view_overlay_widget.cpp:4240). The viewer reads the bubble's own rule.
test('G74-T6 the viewer shows a caption as the chat shows it, translated', () => {
  const viewer = readFileSync('src/renderer/src/media/media-viewer.tsx', 'utf8')
  assert.match(viewer, /const translation = useTranslation\(accountUid, room \? inquiryQueueChatId\(chatId\) : chatId, message\.id\)/)
  assert.match(viewer, /const caption = !message\.encrypted && translation\?\.status === 'shown' && translation\.source === translationText\(message\) && \(translation\.manual \|\| autoTranslating\) \? translation\.text : message\.caption/)
  assert.match(viewer, /\{caption && <p className="media-viewer-caption selectable"><LinkedText accountUid=\{accountUid\} text=\{caption\} \/><\/p>\}/)
})
