import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// P2 gaps-5 (review 11-28 17:4x night 3), on #76/#77 (59f15c99): a file in the chat info's «파일» tab has tdesktop's menu
// with «메시지로 이동» (#76), but a photo or video in «미디어» and a link in «링크» only open. tdesktop's shared media list
// gives every item that menu, «Go to message» first (ListWidget::showContextMenu, info/media/info_media_list_widget.cpp:1407,
// lng_context_to_msg :1484-1490), and a link item «Copy link» as well (:1552-1560). They go through #76's jump().

test('a media tile and a link row open the menu too: go to the message; a link copies itself as well', () => {
  const source = readFileSync('src/renderer/src/info/shared-media.tsx', 'utf8')
  assert.match(source, /function itemMenu\(event: MouseEvent, messageId: string, link\?: string\): void \{/)
  assert.match(source, /\{ label: tr\('메시지로 이동'\), icon: <MessageSquare size=\{18\} \/>, onSelect: \(\) => \{ void jump\(messageId\) \} \}/)
  assert.match(source, /link \? \{ label: tr\('링크 복사'\), icon: <LinkIcon size=\{18\} \/>, onSelect: \(\) => controller\.toast\(copyText\(link\) \? tr\('링크를 복사했습니다\.'\) : tr\('링크를 복사하지 못했습니다\.'\)\) \} : null/)
  assert.match(source, /<span key=\{`\$\{hit\.id\}:\$\{part\.index\}`\} className="shared-media-cell" onContextMenu=\{event => itemMenu\(event, hit\.id\)\}>/)
  assert.match(source, /onContextMenu=\{event => itemMenu\(event, hit\.id, hit\.snippet\)\}/)
})
