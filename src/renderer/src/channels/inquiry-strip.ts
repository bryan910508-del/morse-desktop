import { useEffect, useRef } from 'react'
import type { InquiryThreadSnapshot } from '../../../shared/channel-inquiries'
import { tr } from '../../../shared/i18n'
import { MediaStripFeed } from '../../../shared/media-strip'
import type { ChatMessage } from '../../../shared/model'

// #990: what the viewer goes through from a channel's inquiry room — the photos and videos of the messages this device holds of
// it, as a chat's window gives its own (history-widget.tsx). Past them nothing is read: the server has no list of them.
export function useInquiryStrip(rows: readonly { item: { own: boolean }; message: ChatMessage }[], thread: Pick<InquiryThreadSnapshot, 'title' | 'hasMore' | 'newerAvailable' | 'status'> | null | undefined): MediaStripFeed {
  const feed = useRef(new MediaStripFeed()).current
  const title = thread?.title ?? '', older = thread?.hasMore === false, newer = thread?.newerAvailable === false, settled = thread?.status === 'ready'
  useEffect(() => {
    feed.partial = !older || !newer
    feed.reaches = { older: settled && older, newer: settled && newer }
    feed.set(rows.map(({ item, message }) => ({ message, sender: item.own ? tr('나') : title })))
  }, [rows, title, older, newer, settled, feed])
  return feed
}
