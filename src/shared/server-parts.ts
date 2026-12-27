// 0.241.63 brings what was written for the servers of 1-19 and later (review 12-24 02:18: it must work with the server that is out). What that server
// cannot do is kept out of sight by this one list; each turns true in the release that comes out with its server part or after it. Where an older way
// does the same, the code finds it by itself instead: previewMorseChannel (channel-preview-api.ts) and checkInviteLink (account-tools.ts).
export const serverDoes = {
  // contracts/attach-schedule-draft.md «켬 · 판»: only once the server holds the files of a queued message (morse-deferred-media-refs.js, in the server of 1-05).
  queuedAttachments: true,
  // contracts/invite-mutual-contact.md §4: syncPrivacySettings skips inviteAddBack before 1-05 (cc6ce57f1 index.js:3213). On since 0.241.64: the server puts
  // who comes in by a link into its maker's contacts from the day it is out, and this row is where that is turned off (the user, 12-25).
  inviteAddBack: true,
  // …§3: «… joined by your invite» (morse-invite-joined-push.js) is written in the servers from 1-05 on; before one of them is out nothing sends it.
  contactJoined: true,
  // contracts/read-times.md: chats/{c}/readTimes and privacy.hideReadTime come with 1-05 (cc6ce57f1 index.js:3256, firestore.rules:2169; cd4c831 writes them).
  readTimes: true
}
