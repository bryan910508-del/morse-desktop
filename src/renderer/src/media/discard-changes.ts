import { tr } from '../../../shared/i18n'
import { confirmBox } from '../ui/layers'

// #927 C20 (the phones since 12-25; tdesktop asks the same in its story editor, media_stories_discard_prompt.cpp:54-90 @be80088b6
// lng_story_discard_title): what was drawn, turned or cut in an editor is asked about before it goes; with nothing changed it closes at once.
export class DiscardQuestion {
  asking = false
  constructor(private readonly ask: () => Promise<boolean> = () => confirmBox({ text: tr('변경 사항을 버릴까요?'), confirm: tr('버리기', [], 'changes'), danger: true })) {}
  async leave(changed: boolean, go: () => void): Promise<void> {
    if (this.asking) return
    if (changed) {
      this.asking = true
      try { if (!await this.ask()) return } finally { this.asking = false }
    }
    go()
  }
}
// The strokes are the same when each is the very one that was there: one drawn and taken back leaves no change.
export function sameList(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index])
}
