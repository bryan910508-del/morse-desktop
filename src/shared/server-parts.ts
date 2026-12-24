// 0.241.63 brings what was written for the servers of 1-19 and later (review 12-24 02:18: it must work with the server that is out). What that server
// cannot do is kept out of sight by this one list; each turns true in the release that comes out with its server part or after it. Where an older way
// does the same, the code finds it by itself instead: previewMorseChannel (channel-preview-api.ts) and checkInviteLink (account-tools.ts).
export const serverDoes = {
  // contracts/attach-schedule-draft.md «켬 · 판»: only once the server holds the files of a queued message (holdMorseScheduledMedia, d0839c46).
  queuedAttachments: false,
  // contracts/invite-mutual-contact.md §4: syncPrivacySettings skips inviteAddBack before 1-19.
  inviteAddBack: false,
  // …§3: no server sends «… joined by your invite» yet, so its switch would turn nothing off.
  contactJoined: false,
  // contracts/read-times.md: chats/{c}/readTimes and privacy.hideReadTime come with 2-16.
  readTimes: false
}
