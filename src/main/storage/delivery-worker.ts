import { executeVoiceDraftStorage } from './voice-draft-storage-table'
import { randomUUID } from 'node:crypto'
import { executeVoiceDraft } from './voice-draft-table'
import { readVoiceQueueSource,voiceQueueMetadata } from './voice-queue-source'
import { executeStoryReplyDetach } from './story-reply-detach-table'
import { executeStoryReplySend } from './story-reply-send-table'
import { executeStoryReplyDraft } from './story-reply-draft-table'
import { executeStoryPublication } from './story-publication-table'
import { executeStoryVideoPublication } from './story-video-publication-table'
import { executeStoryComposerAudio } from './story-composer-audios'
import { executeStoryComposerVideo } from './story-composer-videos'
import { executeStoryComposerPhoto } from './story-composer-photos'
import { executeStoryComposerDraft } from './story-composer-drafts'
import { executeStoryHiddenChange } from './story-hidden-change-table'
import { executeStoryPrivacyMove } from './story-privacy-move-table'
import { executeStoryRemoval } from './story-removal-table'
import { executeStoryCaptionSave } from './story-caption-save-table'
import { executeStoryCaptionDraft } from './story-caption-drafts'
import { executeNoteTextSave } from './space-note-text-save-table'
import { executeNoteEditDraft } from './space-note-edit-drafts'
import { executeNoteCreation } from './space-note-creation-table'
import { executeNoteDraft } from './space-note-drafts'
import { executeChannelCreation } from './channel-creation-table'
import { executePostCreation, executePostPhotos } from './channel-post-creation-table'
import { cancelIntent } from './intent-cancel'
import { executePostDraft } from './channel-post-drafts'
import { executeCommentCreation } from './channel-comment-creation-table'
import { blankCommentDrafts, channelsListed, executeCommentDraft, listedChannelsTable } from './channel-comment-drafts'
import { executeDiscussionJoin, guardDiscussionJoin } from './channel-discussion-join-table'
import { executeDiscussionLeaveWork } from './discussion-leave-work'
import { executeChannelJoinDecision } from './channel-join-decision-table'
import { executeChannelAccess } from './channel-access-table'
import { executeChannelPhotoUpload } from './channel-photo-upload-table'
import { executeInquirySend } from './inquiry-send-table'
import { executeChannelOperation } from './channel-operation-table'
import { executeHistoryClear } from './history-clear-table'
import { mkdirSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'
import { setStorageClock, storageNow } from './storage-clock'
import { forgetSent, markSent, sentTimes, sentTimesTable } from './sent-times'
import { commandMetDamage } from './damaged-store'
import { isPlainDatabase, openEncryptedDatabase, rawKey } from './encrypted-database'
import { identifier, draftText, sendableText } from '../../shared/validation'
import { maxQueuedMessages } from '../../shared/delivery'
import { writtenQueued } from './queued-counts'
import { textDigest } from '../messaging/text-identity'
import type { DeliveryCommand, DroppedMessages, StoredIntent } from './delivery-protocol'
import { executeReadReceipt } from './read-receipt-table'
import { executeMessageAction } from './message-action-table'
import { executeUpload, listUploadParts } from './upload-table'
import { executePendingDirect } from './pending-direct-table'
import { adoptDraft, draftSync, draftSynced, executeReplyDraft, requireReply, storedReply } from './reply-draft-table'
import { executeMessageBookmark, restoredPinTable } from './message-bookmark-table'
import { executeHiddenChat } from './hidden-chat-table'
import { executeHiddenMessage } from './hidden-message-table'
import { executePeerPhoto } from './peer-photo-table'
import { executeChatFlag } from './chat-flag-table'
import { executeContentRead } from './content-read-table'
import { executeContactFlag } from './contact-flag-table'
import { executeSticker } from './sticker-table'
import { executeStickerReference } from './sticker-reference-table'
import { executePollSend } from './poll-send-table'
import { executeEventReminder } from './event-reminder-table'
import { executeHiddenPost } from './hidden-post-table'
import { keepsStore } from './store-owner'
import { executeLeftName, leftNameTable } from './left-name-table'
import { executeWiderBlock, widerBlockTable } from './wider-block-table'
import { executeFolderChange, folderChangeTable } from './folder-change-table'
import { executeNoteChange, noteChangeTable } from './note-change-table'
import { dialogChoiceTable, executeDialogChoice } from './dialog-choice-table'
import { clearInquiryDrafts, dropPostEdit, executeFieldDraft, fieldDraftTable, pruneEditDrafts } from './field-draft-table'
import { executeContactPhoto } from './contact-photo-table'
import { executeContactDetails } from './contact-details-table'
import { executeForward, executeShareText } from './forward-table'
import { executeForwardTexts } from './forward-text-batch-table'
import { withForwardComment } from './forward-comment'
import { executeNoticeReply } from './notice-reply-table'
import { dropForwardJobCopy, executeForwardJob, feedForwardJobs, forgetForwardJobs, forgetForwardJobsSignedOut, forwardJobWaiting } from './forward-job-table'
import { forwardJobPartsTable, forwardJobsTable } from './forward-job-protocol'
import { executeForwardBatch } from './forward-batch-table'
import { forwardHeaderShown } from './forward-media-table'
import { executeChatBackground } from './chat-background-table'
import { executeProfileUpload } from './profile-photo-upload-table'
import { executeGroupPhotoUpload } from './group-photo-upload-table'
import { UserpicStore } from './userpic-cache-table'
import { MediaCacheStore } from './media-cache-table'
import { draftPreviewChars } from '../../shared/chat-list-preview'

const { directory, uid, scope, earlier, key } = workerData as { directory: string; uid: string; scope: string; earlier: string[]; key: string }
identifier(uid)
mkdirSync(directory, { recursive: true, mode: 0o700 })
const file = join(directory, 'delivery.sqlite')
const db = openEncryptedDatabase(file, key)
chmodSync(file, 0o600)
// Pictures already fetched live in their own cache file, sealed with the same local key.
const userpics = new UserpicStore(join(directory, 'userpics.sqlite'), key, undefined, undefined, uid)
// Storage::Cache::Database: media already fetched, kept in the account's own cache file under the same local key.
const mediaFiles = new MediaCacheStore(join(directory, 'media.sqlite'), key)
db.pragma('journal_mode = WAL'); db.pragma('synchronous = FULL'); db.pragma('busy_timeout = 5000'); db.pragma('secure_delete = ON')
const version = db.pragma('user_version', { simple: true }) as number
// The archive of retired journals written by an earlier version is encrypted with the same key.
const retiredArchive = join(directory, 'delivery-retired-records.sqlite')
if (existsSync(retiredArchive) && isPlainDatabase(retiredArchive)) { openEncryptedDatabase(retiredArchive, key).close(); chmodSync(retiredArchive, 0o600) }
if (version > 64) throw new Error('Unsupported delivery database version')
// v63 retires the group create/add/leave/remove and close friend change journals.
// Their rows move to a separate file next to this database before the tables are dropped.
if (version < 63) {
  const retired = ['group_creations', 'group_member_additions', 'group_leaves', 'group_member_removals', 'close_friend_changes']
    .filter(table => db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table))
  if (retired.length) {
    const archive = join(directory, 'delivery-retired-records.sqlite')
    if (isPlainDatabase(archive)) openEncryptedDatabase(archive, key).close()
    db.prepare('ATTACH DATABASE ? AS retired KEY ?').run(archive, rawKey(key))
    try {
      db.transaction(() => {
        for (const table of retired) {
          db.exec(`CREATE TABLE IF NOT EXISTS retired.${table} AS SELECT * FROM main.${table} WHERE 0`)
          db.exec(`INSERT INTO retired.${table} SELECT * FROM main.${table}`)
          db.exec(`DROP TABLE main.${table}`)
        }
      })()
    } finally { db.exec('DETACH DATABASE retired') }
    chmodSync(archive, 0o600)
  }
}
db.transaction(() => {
  db.exec(`CREATE TABLE IF NOT EXISTS owner (scope TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS voice_drafts (chat_id TEXT PRIMARY KEY,revision TEXT NOT NULL UNIQUE,payload TEXT,source BLOB);
    CREATE TABLE IF NOT EXISTS story_publication_commits (publication_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS story_photo_uploads (publication_id TEXT NOT NULL, part TEXT NOT NULL, state TEXT NOT NULL, session TEXT, receipt TEXT, PRIMARY KEY(publication_id,part));
    CREATE TABLE IF NOT EXISTS story_video_commits (publication_id TEXT PRIMARY KEY,created_at INTEGER NOT NULL,expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS story_video_uploads (publication_id TEXT NOT NULL, part TEXT NOT NULL, state TEXT NOT NULL, session TEXT, receipt TEXT, PRIMARY KEY(publication_id,part));
    CREATE TABLE IF NOT EXISTS story_video_publications (id TEXT PRIMARY KEY, payload TEXT, video BLOB, poster BLOB, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_publications (id TEXT PRIMARY KEY, payload TEXT, full BLOB, thumbnail BLOB, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_publication_audios (publication_id TEXT PRIMARY KEY,audio BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS story_composer_audios (draft_id TEXT PRIMARY KEY,revision TEXT NOT NULL UNIQUE,source_id TEXT,audio BLOB);
    CREATE TABLE IF NOT EXISTS story_composer_videos (draft_id TEXT PRIMARY KEY, revision TEXT NOT NULL UNIQUE, source_id TEXT, poster_id TEXT, video BLOB, poster BLOB, frame_time REAL);
    CREATE TABLE IF NOT EXISTS story_composer_photos (draft_id TEXT PRIMARY KEY, revision TEXT NOT NULL UNIQUE, photo_id TEXT, full BLOB, thumbnail BLOB);
    CREATE TABLE IF NOT EXISTS story_composer_drafts (id TEXT PRIMARY KEY, payload TEXT, revision TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS story_reply_detachments (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS story_reply_texts (draft_id TEXT PRIMARY KEY, text TEXT NOT NULL, revision TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_reply_drafts (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_hidden_changes (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_privacy_moves (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_removals (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_caption_saves (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS story_caption_drafts (privacy TEXT NOT NULL, story_id TEXT NOT NULL, payload TEXT, revision TEXT NOT NULL UNIQUE, PRIMARY KEY(privacy,story_id));
    -- Deletions as versions before 0.241.69 wrote them down, words and all; nothing reads them any more.
    CREATE TABLE IF NOT EXISTS space_note_removals (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    DELETE FROM space_note_removals;
    CREATE TABLE IF NOT EXISTS space_note_text_saves (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS space_note_edit_drafts (note_id TEXT PRIMARY KEY, payload TEXT, revision TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS space_note_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS space_note_drafts (id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, pinned INTEGER NOT NULL, revision TEXT NOT NULL UNIQUE, kept INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS channel_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_post_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_post_photos (photo_id TEXT PRIMARY KEY, post_id TEXT NOT NULL, position INTEGER NOT NULL, source BLOB NOT NULL, session TEXT, uploaded INTEGER NOT NULL DEFAULT 0, UNIQUE(post_id, position));
    CREATE TABLE IF NOT EXISTS channel_post_drafts (channel_id TEXT PRIMARY KEY, text TEXT NOT NULL, visibility TEXT NOT NULL, revision TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS channel_comment_creations (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS inquiry_sends (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, inquiry_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL, media BLOB, media_url TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_operations (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, kind TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS history_clears (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, target TEXT NOT NULL, payload TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS history_clear_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_comment_drafts (channel_id TEXT NOT NULL, post_id TEXT NOT NULL, text TEXT NOT NULL, revision TEXT NOT NULL UNIQUE, parent_id TEXT, parent_revision TEXT, PRIMARY KEY(channel_id,post_id));
    ${listedChannelsTable};
    CREATE TABLE IF NOT EXISTS channel_discussion_joins (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_join_decisions (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_access_changes (id TEXT PRIMARY KEY, payload TEXT, state TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS channel_photo_uploads (id TEXT PRIMARY KEY, payload TEXT, stage TEXT NOT NULL, source BLOB, sha256 TEXT, md5 TEXT, session TEXT, url TEXT, apply_version TEXT);
    CREATE TABLE IF NOT EXISTS group_photo_uploads (id TEXT PRIMARY KEY, payload TEXT, stage TEXT NOT NULL, source BLOB, sha256 TEXT, md5 TEXT, session TEXT, url TEXT, apply_version TEXT);
    CREATE TABLE IF NOT EXISTS contact_personal_photos (peer_uid TEXT PRIMARY KEY, version TEXT NOT NULL, photo_id TEXT, source BLOB, sha256 TEXT);
    CREATE TABLE IF NOT EXISTS profile_photo_history (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, url TEXT NOT NULL, source BLOB NOT NULL, sha256 TEXT NOT NULL, md5 TEXT NOT NULL, applied_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS profile_photo_upload (slot INTEGER PRIMARY KEY CHECK(slot=1), id TEXT NOT NULL, stage TEXT NOT NULL, session TEXT, url TEXT, source BLOB NOT NULL, sha256 TEXT NOT NULL, md5 TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_background_photos (chat_id TEXT PRIMARY KEY, id TEXT NOT NULL, data BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS chat_backgrounds (chat_id TEXT PRIMARY KEY, value TEXT, version TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS forward_receipts (operation_id TEXT PRIMARY KEY, request_digest TEXT NOT NULL, content_digest TEXT NOT NULL);
    ${forwardJobsTable};
    ${forwardJobPartsTable};
    CREATE TABLE IF NOT EXISTS contact_details (peer_uid TEXT PRIMARY KEY, nickname TEXT NOT NULL, note TEXT NOT NULL, version TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS contact_name_sync (peer_uid TEXT PRIMARY KEY, state TEXT NOT NULL, operation_id TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS local_drafts (chat_id TEXT PRIMARY KEY, text TEXT NOT NULL);
    ${fieldDraftTable};
    ${dialogChoiceTable};
    ${leftNameTable};
    ${widerBlockTable};
    ${restoredPinTable};
    ${folderChangeTable};
    ${noteChangeTable};
    CREATE TABLE IF NOT EXISTS reply_drafts (chat_id TEXT PRIMARY KEY, selection_id TEXT NOT NULL, message_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS draft_clear (id INTEGER PRIMARY KEY CHECK (id = 1), cleared_at REAL NOT NULL, pending INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS switch_memory (name TEXT PRIMARY KEY, on_at REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS message_bookmarks (chat_id TEXT NOT NULL, message_id TEXT NOT NULL, created_at REAL NOT NULL, PRIMARY KEY(chat_id, message_id));
    CREATE TABLE IF NOT EXISTS hidden_posts (channel_id TEXT NOT NULL, post_id TEXT NOT NULL, hidden_at REAL NOT NULL, PRIMARY KEY(channel_id,post_id));
    CREATE TABLE IF NOT EXISTS event_reminders (id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, title TEXT NOT NULL, event_start REAL NOT NULL, fire_at REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS hidden_chats (chat_id TEXT PRIMARY KEY, hidden_at REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS cleared_chats (chat_id TEXT PRIMARY KEY, cutoff REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS content_reads (chat_id TEXT NOT NULL, message_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(chat_id, message_id));
    CREATE TABLE IF NOT EXISTS chat_flags (chat_id TEXT PRIMARY KEY, muted INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, category TEXT, silent INTEGER NOT NULL DEFAULT 0, muted_until INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS stickers (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data BLOB NOT NULL, created_at REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS contact_flags (peer_uid TEXT PRIMARY KEY, favorite INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS hidden_messages (chat_id TEXT NOT NULL, message_id TEXT NOT NULL, hidden_at REAL NOT NULL, PRIMARY KEY(chat_id, message_id));
    CREATE TABLE IF NOT EXISTS peer_photos (uid TEXT NOT NULL, raw TEXT NOT NULL, seen_at INTEGER NOT NULL, PRIMARY KEY(uid, raw));
    CREATE TABLE IF NOT EXISTS pending_directs (chat_id TEXT PRIMARY KEY, peer_uid TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL, created_at REAL NOT NULL);
    ${sentTimesTable}
    CREATE TABLE IF NOT EXISTS intents (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
      chat_id TEXT NOT NULL, wire TEXT, digest TEXT NOT NULL, created_at REAL NOT NULL,
      state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE INDEX IF NOT EXISTS intent_state ON intents(state,sequence);
    CREATE TABLE IF NOT EXISTS read_receipts (chat_id TEXT PRIMARY KEY, observed TEXT NOT NULL,
      confirmed TEXT, pending INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS message_actions (sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
      chat_id TEXT NOT NULL, message_id TEXT NOT NULL, digest TEXT NOT NULL, payload TEXT, state TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS action_pending ON message_actions(chat_id,message_id) WHERE state IN ('queued','uncertain');
    CREATE TABLE IF NOT EXISTS upload_parts (intent_id TEXT NOT NULL, part_index INTEGER NOT NULL,
      descriptor TEXT NOT NULL, source BLOB NOT NULL, url TEXT, PRIMARY KEY(intent_id,part_index));
    CREATE TABLE IF NOT EXISTS notification_receipts (chat_id TEXT NOT NULL, message_id TEXT NOT NULL,
      PRIMARY KEY(chat_id,message_id));
    `)
  if (version < 54) db.exec("INSERT OR IGNORE INTO story_reply_texts(draft_id,text,revision) SELECT id,'',id FROM story_reply_drafts WHERE payload IS NOT NULL")
  const draftColumns = new Set((db.pragma('table_info(channel_comment_drafts)') as { name: string }[]).map(column => column.name))
  if (!(db.pragma('table_info(chat_flags)') as { name: string }[]).some(column => column.name === 'category')) db.exec('ALTER TABLE chat_flags ADD COLUMN category TEXT')
  // Review 11-30 18:0x ③: a chat's own sound off, kept with its other flags (chat-flag-table.ts).
  if (!(db.pragma('table_info(chat_flags)') as { name: string }[]).some(column => column.name === 'silent')) db.exec('ALTER TABLE chat_flags ADD COLUMN silent INTEGER NOT NULL DEFAULT 0')
  // #668: when a mute for a while ends (chat-flag-table.ts).
  if (!(db.pragma('table_info(chat_flags)') as { name: string }[]).some(column => column.name === 'muted_until')) db.exec('ALTER TABLE chat_flags ADD COLUMN muted_until INTEGER NOT NULL DEFAULT 0')
  // #906: a pin for everyone kept on this device alone (message-bookmark-table.ts).
  if (!(db.pragma('table_info(message_bookmarks)') as { name: string }[]).some(column => column.name === 'scope')) db.exec('ALTER TABLE message_bookmarks ADD COLUMN scope INTEGER NOT NULL DEFAULT 1')
  // #742: whether a new note's words were kept by the box that opens with them (space-note-drafts.ts).
  if (!(db.pragma('table_info(space_note_drafts)') as { name: string }[]).some(column => column.name === 'kept')) db.exec('ALTER TABLE space_note_drafts ADD COLUMN kept INTEGER NOT NULL DEFAULT 0')
  // #259: a room's own chat theme beside its background (null = the app's).
  if (!(db.pragma('table_info(chat_backgrounds)') as { name: string }[]).some(column => column.name === 'theme')) db.exec('ALTER TABLE chat_backgrounds ADD COLUMN theme TEXT')
  // B327: whether a boundary kept here deletes the chat (the row goes) or clears its history, and whether it has been put
  // in the queue to the server. Rows from before are deletions not yet sent.
  // Review 12-04 09:1x ⓑ: a clear's mark not found yet (its time is this device's own until the first listing gives it).
  if (!(db.pragma('table_info(draft_clear)') as { name: string }[]).some(column => column.name === 'pending')) db.exec('ALTER TABLE draft_clear ADD COLUMN pending INTEGER NOT NULL DEFAULT 0')
  const hiddenColumns = new Set((db.pragma('table_info(hidden_chats)') as { name: string }[]).map(column => column.name))
  if (!hiddenColumns.has('remove_row')) db.exec('ALTER TABLE hidden_chats ADD COLUMN remove_row INTEGER NOT NULL DEFAULT 1')
  if (!hiddenColumns.has('uploaded')) db.exec('ALTER TABLE hidden_chats ADD COLUMN uploaded INTEGER NOT NULL DEFAULT 0')
  // B327b: whether a message hidden here has gone to the server (hidden-message-table.ts). Rows from before are not sent yet.
  if (!(db.pragma('table_info(hidden_messages)') as { name: string }[]).some(column => column.name === 'uploaded')) db.exec('ALTER TABLE hidden_messages ADD COLUMN uploaded INTEGER NOT NULL DEFAULT 0')
  // B530 (contract §11 ⑥): the cloud copy each draft last matched (null: not known) and when it was last typed here, so a
  // listener started again tells a draft typed offline from one another device replaced.
  const localDraftColumns = new Set((db.pragma('table_info(local_drafts)') as { name: string }[]).map(column => column.name))
  if (!localDraftColumns.has('synced')) db.exec('ALTER TABLE local_drafts ADD COLUMN synced TEXT')
  if (!localDraftColumns.has('edited_at')) db.exec('ALTER TABLE local_drafts ADD COLUMN edited_at REAL')
  if (!localDraftColumns.has('synced_reply')) db.exec('ALTER TABLE local_drafts ADD COLUMN synced_reply TEXT')
  for (const name of ['parent_id', 'parent_revision']) if (!draftColumns.has(name)) db.exec(`ALTER TABLE channel_comment_drafts ADD COLUMN ${name} TEXT`)
  const columns = new Set((db.pragma('table_info(intents)') as { name: string }[]).map(column => column.name))
  for (const [name, type] of [['upload', 'TEXT'], ['source', 'BLOB'], ['source_digest', 'TEXT'], ['upload_request_digest', 'TEXT'], ['forward_operation_id', 'TEXT'], ['queued', 'TEXT']]) if (!columns.has(name!)) db.exec(`ALTER TABLE intents ADD COLUMN ${name} ${type}`)
  if (!keepsStore(db, scope, earlier)) {
    db.exec('DELETE FROM content_reads; DELETE FROM draft_clear; DELETE FROM switch_memory; DELETE FROM field_drafts; DELETE FROM dialog_choices; DELETE FROM left_names; DELETE FROM wider_blocks; DELETE FROM restored_pins; DELETE FROM folder_changes; DELETE FROM note_changes; DELETE FROM voice_drafts; DELETE FROM channel_post_photos; DELETE FROM story_publication_audios; DELETE FROM story_publication_commits; DELETE FROM story_photo_uploads; DELETE FROM story_video_commits; DELETE FROM story_video_uploads; DELETE FROM story_video_publications; DELETE FROM story_publications; DELETE FROM story_composer_audios; DELETE FROM story_composer_videos; DELETE FROM story_composer_photos; DELETE FROM story_composer_drafts; DELETE FROM story_reply_detachments; DELETE FROM story_reply_texts; DELETE FROM story_reply_drafts; DELETE FROM story_hidden_changes; DELETE FROM story_privacy_moves; DELETE FROM story_removals; DELETE FROM story_caption_saves; DELETE FROM story_caption_drafts; DELETE FROM space_note_removals; DELETE FROM space_note_text_saves; DELETE FROM space_note_edit_drafts; DELETE FROM space_note_creations; DELETE FROM space_note_drafts; DELETE FROM channel_creations; DELETE FROM channel_post_creations; DELETE FROM channel_post_drafts; DELETE FROM channel_comment_creations; DELETE FROM channel_comment_drafts; DELETE FROM listed_channels; DELETE FROM channel_discussion_joins; DELETE FROM channel_join_decisions; DELETE FROM channel_access_changes; DELETE FROM channel_photo_uploads; DELETE FROM group_photo_uploads; DELETE FROM contact_personal_photos; DELETE FROM profile_photo_history; DELETE FROM profile_photo_upload; DELETE FROM chat_background_photos; DELETE FROM chat_backgrounds; DELETE FROM forward_receipts; DELETE FROM contact_details; DELETE FROM contact_name_sync; DELETE FROM reply_drafts; DELETE FROM message_bookmarks; DELETE FROM event_reminders; DELETE FROM hidden_posts; DELETE FROM pending_directs; DELETE FROM notification_receipts; DELETE FROM upload_parts; DELETE FROM intents; DELETE FROM local_drafts; DELETE FROM read_receipts; DELETE FROM hidden_chats; DELETE FROM cleared_chats; DELETE FROM hidden_messages; DELETE FROM peer_photos; DELETE FROM chat_flags; DELETE FROM contact_flags; DELETE FROM stickers; DELETE FROM message_actions; DELETE FROM inquiry_sends; DELETE FROM channel_operations; DELETE FROM history_clears; DELETE FROM owner;')
    forgetForwardJobs(db)
    db.prepare('INSERT INTO owner(scope) VALUES(?)').run(scope)
    userpics.clear()
    // B359: another account's opened media and previews do not stay for this one (media-cache-table.ts clear: «a
    // different account in the same folder»). The previews now keep more there, so it goes with the rest.
    mediaFiles.clear()
  }
  if (version < 5) {
    // Preserve v4 identities, descriptors, source digest and finalized wire.
    // SQL moves the bounded originals without loading every BLOB into JS.
    db.exec(`INSERT INTO upload_parts(intent_id,part_index,descriptor,source,url)
      SELECT id,0,upload,source,NULLIF(json_extract(wire,'$.mediaUrl'),'') FROM intents
      WHERE wire IS NOT NULL AND upload IS NOT NULL AND source IS NOT NULL;
      UPDATE intents SET source=NULL;`)
  }
  // Completed identities remain consumed. Index only body-bearing records for
  // pending-list/count and per-chat reads, without indexing every tombstone again.
  db.exec(`CREATE INDEX IF NOT EXISTS intent_pending_sequence ON intents(sequence) WHERE wire IS NOT NULL;
    CREATE INDEX IF NOT EXISTS intent_pending_chat ON intents(chat_id,sequence) WHERE wire IS NOT NULL;
    CREATE INDEX IF NOT EXISTS action_pending_sequence ON message_actions(sequence) WHERE payload IS NOT NULL;
    CREATE INDEX IF NOT EXISTS action_pending_chat ON message_actions(chat_id) WHERE payload IS NOT NULL;`)
  // v24 retains one group photo upload/apply record and consumed photo identities.
  // v64 (B408 S2): a story view or reaction is written straight to the story's views/{me}, as iOS and tdesktop send
  // it; the two journals that held them on the way go, and whatever they still held with them.
  if (version < 64) db.exec('DROP TABLE IF EXISTS story_view_receipts; DROP TABLE IF EXISTS story_reaction_changes;')
  forgetForwardJobsSignedOut(db)
  db.pragma('user_version = 64')
})()
// Backlog #53 step 4-b: a job whose copies all left before it was fed (the app closed between a 'finish' and its feed)
// goes on when the storage opens again, as one that was being fed does. One that cannot be fed (its kept original
// unreadable) does not stop the storage opening; the next feed meets it again.
try { feedForwardJobs(db, uid) } catch { /* the job waits */ }

function execute(command: DeliveryCommand): unknown {
  guardDiscussionJoin(db, command)
  switch (command.kind) {
    case 'comment-creation-list': case 'comment-creation-prepare': case 'comment-creation-state': case 'comment-creation-rebase': return executeCommentCreation(db, command, uid)
    case 'channel-operation-list': case 'channel-operation-put': case 'channel-operation-state': case 'channel-operation-remove': return executeChannelOperation(db, command)
    case 'history-clear-list': case 'history-clear-put': case 'history-clear-update': case 'history-clear-remove': case 'history-clear-server-applies': return executeHistoryClear(db, command)
    case 'inquiry-send-list': case 'inquiry-send-enqueue': case 'inquiry-send-media': case 'inquiry-send-place': case 'inquiry-send-uploaded': case 'inquiry-send-state': case 'inquiry-send-remove': case 'inquiry-send-forget-room': return executeInquirySend(db, command)
    case 'channel-creation-read': case 'channel-creation-prepare': case 'channel-creation-state': return executeChannelCreation(db, command, uid)
    case 'post-creation-read': case 'post-creation-prepare': case 'post-creation-state': case 'post-creation-rebase': return executePostCreation(db, command, uid)
    case 'post-photo-read': case 'post-photo-state': return executePostPhotos(db, command)
    case 'note-text-save-open': case 'note-text-save-begin': case 'note-text-save-sent': case 'note-text-save-end': case 'note-text-save-anew': case 'note-text-save-stop': return executeNoteTextSave(db, command, uid)
    case 'story-reply-detach-known': case 'story-reply-detach-list': case 'story-reply-detach': return executeStoryReplyDetach(db, uid, command)
    case 'story-reply-send-history': case 'story-reply-send-known': case 'enqueue-story-reply': return executeStoryReplySend(db, command, uid)
    case 'story-reply-source-rebase': case 'story-reply-draft-read': case 'story-reply-draft-prepare': case 'story-reply-draft-dismiss': case 'story-reply-text-write': return executeStoryReplyDraft(db, command, uid)
    case 'story-hidden-change-read': case 'story-hidden-change-prepare': case 'story-hidden-change-state': return executeStoryHiddenChange(db, command, uid)
    case 'story-privacy-move-read': case 'story-privacy-move-prepare': case 'story-privacy-move-state': return executeStoryPrivacyMove(db, command, uid)
    case 'story-removal-read': case 'story-removal-prepare': case 'story-removal-state': return executeStoryRemoval(db, command, uid)
    case 'story-caption-save-read': case 'story-caption-save-prepare': case 'story-caption-save-state': return executeStoryCaptionSave(db, command, uid)
    case 'story-caption-draft-rebase': case 'story-caption-draft-list': case 'story-caption-draft-read': case 'story-caption-draft-seed': case 'story-caption-draft-write': return executeStoryCaptionDraft(db, command)
    case 'note-edit-draft-carry': case 'note-edit-draft-rebase': case 'note-edit-draft-list': case 'note-edit-draft-read': case 'note-edit-draft-seed': case 'note-edit-draft-write': return executeNoteEditDraft(db, command, uid)
    case 'note-creation-read': case 'note-creation-prepare': case 'note-creation-state': return executeNoteCreation(db, command, uid)
    case 'story-publication-submit': case 'story-publication-outcome':
    case 'story-publication-upload-begin': case 'story-publication-upload-source': case 'story-publication-upload-session': case 'story-publication-upload-ack': case 'story-publication-upload-block':
    case 'story-publication-audio-source': case 'story-publication-read': case 'story-publication-prepare': case 'story-publication-dismiss': case 'story-publication-source': return executeStoryPublication(db, command, uid)
    case 'story-video-publication-submit': case 'story-video-publication-outcome':
    case 'story-video-publication-upload-begin': case 'story-video-publication-upload-source': case 'story-video-publication-upload-session': case 'story-video-publication-upload-ack': case 'story-video-publication-upload-block':
    case 'story-video-publication-audio-source': case 'story-video-publication-read': case 'story-video-publication-prepare': case 'story-video-publication-dismiss': return executeStoryVideoPublication(db, command, uid)
    case 'story-composer-audio-source': case 'story-composer-audio-read': case 'story-composer-audio-write': return executeStoryComposerAudio(db,command)
    case 'story-composer-video-source': case 'story-composer-video-read': case 'story-composer-video-write': return executeStoryComposerVideo(db, command)
    case 'story-composer-photo-read': case 'story-composer-photo-source': case 'story-composer-photo-write': return executeStoryComposerPhoto(db, command)
    case 'story-composer-draft-read': case 'story-composer-draft-list': case 'story-composer-draft-write': return executeStoryComposerDraft(db, command, uid)
    case 'note-draft-read': case 'note-draft-list': case 'note-draft-open': case 'note-draft-write': return executeNoteDraft(db, command)
    case 'post-draft-read': case 'post-draft-list': case 'post-draft-write': return executePostDraft(db, command)
    case 'comment-draft-parent': case 'comment-draft-read': case 'comment-draft-list': case 'comment-draft-write': return executeCommentDraft(db, command)
    case 'discussion-join-read': case 'discussion-join-prepare': case 'discussion-join-state': return executeDiscussionJoin(db, command)
    case 'discussion-leave-work': case 'discussion-leave-clear-drafts': case 'discussion-leave-dismiss-record': return executeDiscussionLeaveWork(db, command)
    case 'channel-join-decision-read': case 'channel-join-decision-prepare': case 'channel-join-decision-state': return executeChannelJoinDecision(db, uid, command)
    case 'channel-access-read': case 'channel-access-prepare': case 'channel-access-state': return executeChannelAccess(db, command)
    case 'channel-photo-upload-read': case 'channel-photo-upload-create': case 'channel-photo-upload-state': case 'channel-photo-upload-discard': return executeChannelPhotoUpload(db, command)
    case 'group-photo-upload-read': case 'group-photo-upload-create': case 'group-photo-upload-state': case 'group-photo-upload-discard': return executeGroupPhotoUpload(db, command)
    case 'profile-upload-finalize': case 'profile-history-restore': case 'profile-history-forget':
    case 'profile-upload-read': case 'profile-upload-create': case 'profile-upload-state': case 'profile-upload-discard': return executeProfileUpload(db, uid, command)
    case 'chat-background': case 'chat-background-save': case 'chat-background-photo': case 'background-storage-list': case 'background-storage-remove': return executeChatBackground(db, command)
    case 'forward-batch-known': return executeForwardBatch(db, uid, command)
    case 'enqueue-forward-batch': return withForwardComment(db, uid, command, () => executeForwardBatch(db, uid, command))
    case 'forward-texts-known': return executeForwardTexts(db, uid, command)
    case 'enqueue-forward-texts': return withForwardComment(db, uid, command, () => executeForwardTexts(db, uid, command))
    case 'enqueue-notice-reply': return executeNoticeReply(db, uid, command)
    case 'forward-job-known': case 'enqueue-forward-job': case 'feed-forward-jobs': case 'forward-job-origins': case 'forward-job-stop': return executeForwardJob(db, uid, command)
    case 'forward-job-waiting': return forwardJobWaiting(db, uid, identifier(command.chatId))
    case 'forward-job-drop': return dropForwardJobCopy(db, identifier(command.chatId), identifier(command.id))
    case 'forward-known': return executeForward(db, uid, command)
    case 'enqueue-forward': case 'enqueue-forward-media': return withForwardComment(db, uid, command, () => executeForward(db, uid, command))
    case 'share-text-known': case 'enqueue-share-text': return executeShareText(db, uid, command)
    case 'contact-photo-list': case 'contact-photo-source': case 'contact-photo-save': case 'contact-photo-remove': return executeContactPhoto(db, command)
    case 'contact-labels': case 'contact-details': case 'contact-details-save': case 'contact-name-pending': case 'contact-name-server': case 'contact-name-uploaded': case 'contact-name-refused': return executeContactDetails(db, command)
    case 'reply-draft': case 'reply-select': case 'reply-clear': return executeReplyDraft(db, command)
    case 'bookmarks-read': case 'bookmark-set': case 'bookmarks-restored': return executeMessageBookmark(db, command)
    case 'hidden-chats-read': case 'hidden-chat-set': case 'hidden-chat-uploaded': case 'cleared-chats-read': case 'cleared-chat-set': return executeHiddenChat(db, command)
    case 'hidden-messages-read': case 'hidden-messages-add': case 'hidden-messages-merge': case 'hidden-messages-uploaded': return executeHiddenMessage(db, command)
    case 'peer-photos-read': case 'peer-photo-seen': case 'peer-photo-forget': return executePeerPhoto(db, command)
    case 'chat-flags-read': case 'chat-flag-set': return executeChatFlag(db, command)
    // #179: what this device has played and the server does not know yet (content-read-table.ts).
    case 'content-read-list': case 'content-read-add': case 'content-read-done': return executeContentRead(db, command)
    case 'contact-flags-read': case 'contact-flag-set': return executeContactFlag(db, command)
    case 'stickers-list': case 'sticker-read': case 'sticker-add': case 'sticker-remove': case 'stickers-clear': return executeSticker(db, command)
    case 'enqueue-poll': return executePollSend(db, uid, command)
    case 'enqueue-sticker-reference': return executeStickerReference(db, uid, command)
    case 'userpic-read': case 'userpic-write': case 'userpic-owners': case 'userpic-owner': case 'userpic-usage': case 'userpic-clear': case 'userpic-forget':
    case 'photo-rules': case 'photo-rule': return userpics.execute(command)
    case 'peer-names': case 'peer-name': return userpics.execute(command)
    case 'media-cache-read': case 'media-cache-has': case 'media-cache-write': case 'media-cache-usage': case 'media-cache-clear': case 'media-cache-delete': case 'media-cache-forget-rooms':
    case 'media-cache-limits': case 'media-cache-usage-types': case 'media-cache-clear-type': return mediaFiles.execute(command)
    case 'hidden-posts-read': case 'hidden-posts-save': return executeHiddenPost(db, command)
    case 'dialog-choices-read': case 'dialog-choice-put': case 'dialog-choice-drop': return executeDialogChoice(db, command)
    case 'field-draft-read': case 'field-draft-save': return executeFieldDraft(db, command)
    case 'left-names-read': case 'left-name-save': return executeLeftName(db, command)
    case 'wider-blocks-read': case 'wider-block-save': return executeWiderBlock(db, command)
    case 'folder-changes-read': case 'folder-change-add': case 'folder-change-over': return executeFolderChange(db, command)
    case 'note-changes-read': case 'note-change-add': case 'note-change-over': return executeNoteChange(db, command, uid)
    case 'event-reminders': case 'event-reminder-add': case 'event-reminder-remove': return executeEventReminder(db, command)
    case 'text-known': {
      const wire = command.wire
      if (wire.senderId !== uid || wire.type !== 'text') throw new Error('Invalid text identity')
      const old = db.prepare('SELECT chat_id,digest,forward_operation_id FROM intents WHERE id=?').get(identifier(wire.id)) as { chat_id: string; digest: string; forward_operation_id: string | null } | undefined
      if (old && (old.forward_operation_id || old.chat_id !== wire.chatId || old.digest !== textDigest(wire))) throw Object.assign(new Error('Intent conflict'), { deliveryCode: 'conflict' })
      return Boolean(old)
    }
    case 'direct-list': case 'direct-open': case 'direct-confirm': case 'direct-discard': case 'direct-discard-empty': case 'direct-supersede': case 'direct-move': return executePendingDirect(db, uid, command)
    case 'notification-claim': return db.prepare('INSERT OR IGNORE INTO notification_receipts(chat_id,message_id) VALUES(?,?)')
      .run(identifier(command.chatId), identifier(command.messageId)).changes === 1
    case 'attachment-known': case 'enqueue-attachment':
    case 'upload-source': case 'upload-place': case 'upload-session': case 'upload-complete': case 'upload-ready': return executeUpload(db, uid, command)
    case 'action-list': case 'action-enqueue': case 'action-claim': case 'action-state': case 'action-finish': case 'action-dismiss': case 'action-prune':
      return executeMessageAction(db, command)
    case 'read-list': case 'read-enqueue': case 'read-confirm': case 'read-reject': case 'read-sync':
      return executeReadReceipt(db, command)
    case 'voice-draft-storage-match':case 'voice-draft-storage-list':case 'voice-draft-storage-remove':return executeVoiceDraftStorage(db,command)
    case 'voice-draft-read':case 'voice-draft-known':case 'voice-draft-write':case 'voice-draft-source':return executeVoiceDraft(db,command)
    case 'voice-queue-source': return readVoiceQueueSource(db,uid,command.reference)
    case 'ready': return null
    case 'list': {
      const rows = (command.chatId
        ? db.prepare('SELECT sequence,id,chat_id,wire,created_at,state,reason,upload,forward_operation_id,upload_request_digest,queued FROM intents WHERE wire IS NOT NULL AND chat_id=? ORDER BY sequence').all(identifier(command.chatId))
        : db.prepare('SELECT sequence,id,chat_id,wire,created_at,state,reason,upload,forward_operation_id,upload_request_digest,queued FROM intents WHERE wire IS NOT NULL ORDER BY sequence').all()) as
        { sequence: number; id: string; chat_id: string; wire: string; created_at: number; state: StoredIntent['state']; reason: string; upload: string | null; forward_operation_id: string | null; upload_request_digest: string | null; queued: string | null }[]
      return rows.map(row => {
        const wire = JSON.parse(row.wire) as StoredIntent['wire']
        if (wire.senderId !== uid || wire.chatId !== row.chat_id || wire.id !== row.id) throw new Error('Intent identity mismatch')
        const upload = row.upload ? JSON.parse(row.upload) as StoredIntent['upload'] : undefined
        const parts = upload ? listUploadParts(db, row.id) : undefined
        return { sequence: row.sequence, id: row.id, chatId: row.chat_id, wire, upload, parts, voicePreview:voiceQueueMetadata(wire,parts,row.upload_request_digest,!!row.forward_operation_id),
          text: parts && parts.length > 1 ? `사진 ${parts.length}장` : upload ? upload.name : wire.text,
          createdAt: row.created_at, state: row.state, reason: row.reason, forwarded: forwardHeaderShown(wire, row.forward_operation_id), forwardOperationId: row.forward_operation_id ?? undefined,
          ...(row.queued ? { queued: JSON.parse(row.queued) as NonNullable<StoredIntent['queued']> } : {}) }
      }) satisfies StoredIntent[]
    }
    case 'draft': return (db.prepare('SELECT text FROM local_drafts WHERE chat_id=?').get(identifier(command.chatId)) as { text: string } | undefined)?.text ?? ''
    // The chat list's own line for every room that has something unsent; one line's worth of each.
    case 'drafts': return Object.fromEntries((db.prepare(`SELECT chat_id,substr(text,1,${draftPreviewChars}) AS text FROM local_drafts WHERE text<>'' ORDER BY chat_id LIMIT 1000`)
      .all() as { chat_id: string; text: string }[]).map(row => [row.chat_id, row.text]))
    case 'save-draft':
      db.prepare('INSERT INTO local_drafts(chat_id,text,edited_at) VALUES(?,?,?) ON CONFLICT(chat_id) DO UPDATE SET text=excluded.text,edited_at=CASE WHEN local_drafts.text=excluded.text THEN local_drafts.edited_at ELSE excluded.edited_at END')
        .run(identifier(command.chatId), draftText(command.text), Date.now()); return storedReply(db, command.chatId)?.messageId ?? null
    // B530 · #315: a draft with its reply, the cloud copy the two last matched, and when it was changed here (reply-draft-table.ts).
    case 'draft-sync': return draftSync(db, command.chatId)
    case 'draft-synced': draftSynced(db, command.chatId, command.synced, command.replyTo ?? null); return null
    case 'adopt-draft': adoptDraft(db, command.chatId, command.text, command.replyTo ?? null, command.selectionId); return null
    // #166 G16 «모든 초안 지우기»: the chats' drafts and reply targets (story reply drafts are kept — not a chat's draft).
    // Rehearsal -3 security pass P2: the time of the clear is kept, so the account's older copies are not taken back
    // after a restart (cloud-drafts.ts settle) even when the blank writes could not go before it.
    // Review 12-03 16:2x: the mark is the newest cloud copy seen (cloud-drafts.ts clearAll); this device's time only until
    // the first listing gives it (drafts-clear-mark).
    case 'drafts-clear': {
      const clearedAt = typeof command.mark === 'number' && Number.isFinite(command.mark) ? command.mark : Date.now()
      const chats = db.transaction(() => {
        const ids = (db.prepare('SELECT chat_id FROM local_drafts UNION SELECT chat_id FROM reply_drafts').all() as { chat_id: string }[]).map(row => row.chat_id)
        db.exec('DELETE FROM local_drafts; DELETE FROM reply_drafts;')
        blankCommentDrafts(db); clearInquiryDrafts(db)
        const pending = typeof command.mark === 'number' && Number.isFinite(command.mark) ? 0 : 1
        db.prepare('INSERT INTO draft_clear(id, cleared_at, pending) VALUES(1, ?, ?) ON CONFLICT(id) DO UPDATE SET cleared_at=excluded.cleared_at, pending=excluded.pending').run(clearedAt, pending)
        return ids
      })()
      return { chats, clearedAt }
    }
    case 'channel-drafts-forget': {
      const channelId = identifier(command.channelId), postId = command.postId === null ? undefined : identifier(command.postId)
      db.transaction(() => { blankCommentDrafts(db, channelId, postId); dropPostEdit(db, channelId, postId) })()
      return null
    }
    case 'channel-drafts-listed': {
      const ids = command.ids.map(identifier)
      db.transaction(() => { for (const id of channelsListed(db, ids)) { blankCommentDrafts(db, id); dropPostEdit(db, id) } })()
      return null
    }
    case 'switch-remembered': return Boolean(db.prepare('SELECT 1 FROM switch_memory WHERE name = ?').get(String(command.name).slice(0, 64)))
    case 'switch-remember': {
      const name = String(command.name).slice(0, 64)
      if (command.on === true) db.prepare('INSERT INTO switch_memory(name, on_at) VALUES(?, ?) ON CONFLICT(name) DO UPDATE SET on_at=excluded.on_at').run(name, Date.now())
      else db.prepare('DELETE FROM switch_memory WHERE name = ?').run(name)
      return null
    }
    case 'drafts-clear-mark': {
      if (typeof command.at === 'number' && Number.isFinite(command.at)) db.prepare('UPDATE draft_clear SET cleared_at = ?, pending = 0 WHERE id = 1').run(command.at)
      return null
    }
    case 'drafts-clear-pending': return (db.prepare('SELECT pending FROM draft_clear WHERE id = 1').get() as { pending: number } | undefined)?.pending === 1
    case 'drafts-cleared-at': return (db.prepare('SELECT cleared_at FROM draft_clear WHERE id = 1').get() as { cleared_at: number } | undefined)?.cleared_at ?? null
    case 'unsynced-drafts':
      return (db.prepare("SELECT chat_id,text,synced FROM local_drafts WHERE text<>'' ORDER BY chat_id LIMIT 1000").all() as { chat_id: string; text: string; synced: string | null }[])
        .map(row => ({ chatId: row.chat_id, text: row.text, synced: row.synced }))
    case 'enqueue': {
      db.transaction(() => {
        const wire = command.wire, digest = textDigest(wire)
        identifier(wire.id); identifier(wire.chatId)
        if (wire.senderId !== uid || wire.type !== 'text' || wire.isEncrypted !== false || wire.protocolVersion !== 3 || !sendableText(wire.text)) throw new Error('Invalid text intent')
        const peer = db.prepare('SELECT peer_uid FROM pending_directs WHERE chat_id=?').get(wire.chatId) as { peer_uid: string } | undefined
        if (peer && (wire.peerUid !== peer.peer_uid || wire.chatType !== 'direct')) throw Object.assign(new Error('Direct identity conflict'), { deliveryCode: 'conflict' })
        const old = db.prepare('SELECT chat_id,digest,forward_operation_id FROM intents WHERE id=?').get(wire.id) as { chat_id: string; digest: string; forward_operation_id: string | null } | undefined
        if (old) {
          if (old.forward_operation_id || old.chat_id !== wire.chatId || old.digest !== digest) throw Object.assign(new Error('Intent conflict'), { deliveryCode: 'conflict' })
          // Completed/discarded IDs remain consumed even after their body is gone.
          const current = storedReply(db, wire.chatId)
          if (!current || current.selectionId === command.reply?.selectionId) {
            db.prepare('DELETE FROM local_drafts WHERE chat_id=? AND text=?').run(wire.chatId, command.expectedDraft)
            if (current) db.prepare('DELETE FROM reply_drafts WHERE chat_id=? AND selection_id=?').run(wire.chatId, current.selectionId)
          }
          return
        }
        requireReply(db, wire.chatId, command.reply, wire.replyToId)
        if (writtenQueued(db) >= maxQueuedMessages) throw Object.assign(new Error('Outbox full'), { deliveryCode: 'capacity' })
        db.prepare("INSERT INTO intents(id,chat_id,wire,digest,created_at,state) VALUES(?,?,?,?,?,'queued')")
          .run(wire.id, wire.chatId, JSON.stringify(wire), digest, storageNow())
        db.prepare('DELETE FROM local_drafts WHERE chat_id=? AND text=?').run(wire.chatId, command.expectedDraft)
        db.prepare('DELETE FROM reply_drafts WHERE chat_id=?').run(wire.chatId)
      })(); return null
    }
    case 'claim': return db.transaction(() => {
      if (db.prepare("UPDATE intents SET state='uncertain',reason='ack-pending' WHERE id=? AND state='queued' AND wire IS NOT NULL").run(command.id).changes !== 1) return false
      markSent(db, command.id, Date.now()); return true
    })()
    case 'sent-times': return sentTimes(db, Date.now())
    case 'release-unemitted':
      // Only the live drain can prove it never emitted this claimed intent.
      // Restart recovery must leave uncertain records for canonical lookup.
      db.prepare("UPDATE intents SET state='queued',reason='' WHERE id=? AND state='uncertain' AND reason='ack-pending' AND wire IS NOT NULL")
        .run(identifier(command.id)); forgetSent(db, command.id); return null
    case 'state':
      db.prepare('UPDATE intents SET state=?,reason=? WHERE id=? AND wire IS NOT NULL').run(command.state, command.reason, command.id); return null
    case 'finish':
      db.transaction(() => {
        db.prepare('DELETE FROM upload_parts WHERE intent_id=?').run(command.id)
        db.prepare("UPDATE intents SET state=?,wire=NULL,upload=NULL,source=NULL,reason=? WHERE id=? AND state<>'revoking'").run(command.discarded ? 'discarded' : 'done', '', command.id)
      })(); return null
    // #551: a cancelled send that went out leaves the list at once and stays as 'revoking' until the server has the revoke;
    // a late answer of its send (finish above, state, release-unemitted — all on rows with a wire) never touches it.
    case 'revoke':
      db.transaction(() => {
        db.prepare('DELETE FROM upload_parts WHERE intent_id=?').run(command.id)
        db.prepare("UPDATE intents SET state='revoking',wire=NULL,upload=NULL,source=NULL,reason='' WHERE id=? AND wire IS NOT NULL").run(command.id)
      })(); return null
    case 'cancel': return cancelIntent(db, identifier(command.id), command.unemitted === true)
    case 'revoke-list': return (db.prepare("SELECT id,chat_id FROM intents WHERE state='revoking' ORDER BY sequence").all() as { id: string; chat_id: string }[]).map(row => ({ id: row.id, chatId: row.chat_id }))
    case 'revoke-done': db.prepare("UPDATE intents SET state='discarded' WHERE id=? AND state='revoking'").run(command.id); return null
    case 'prune': {
      const allowed = new Set(command.allowed), dropped: DroppedMessages[] = []
      db.transaction(() => {
        for (const row of db.prepare('SELECT chat_id FROM pending_directs').all() as { chat_id: string }[]) allowed.add(row.chat_id)
        const chats = db.prepare('SELECT chat_id FROM intents WHERE wire IS NOT NULL UNION SELECT chat_id FROM local_drafts UNION SELECT chat_id FROM reply_drafts UNION SELECT chat_id FROM voice_drafts WHERE payload IS NOT NULL').all() as { chat_id: string }[]
        for (const { chat_id } of chats) if (!allowed.has(chat_id)) {
          // Only those known not to have gone: one sent whose answer never came may be in the chat (#841).
          const { count } = db.prepare("SELECT COUNT(*) AS count FROM intents WHERE chat_id=? AND wire IS NOT NULL AND state IN ('queued','uploading','upload-failed','failed')").get(chat_id) as { count: number }
          if (count) dropped.push({ chatId: chat_id, count })
          db.prepare('DELETE FROM upload_parts WHERE intent_id IN (SELECT id FROM intents WHERE chat_id=?)').run(chat_id)
          db.prepare("UPDATE intents SET state='discarded',wire=NULL,upload=NULL,source=NULL,reason='' WHERE chat_id=?").run(chat_id)
          db.prepare('DELETE FROM local_drafts WHERE chat_id=?').run(chat_id)
          db.prepare('DELETE FROM reply_drafts WHERE chat_id=?').run(chat_id)
          db.prepare('UPDATE voice_drafts SET payload=NULL,source=NULL,revision=? WHERE chat_id=?').run(randomUUID(),chat_id)
        }
        pruneEditDrafts(db, allowed)
      })(); return dropped
    }
    case 'close':
      if (command.purge) db.transaction(() => { db.exec('DELETE FROM content_reads; DELETE FROM draft_clear; DELETE FROM switch_memory; DELETE FROM field_drafts; DELETE FROM dialog_choices; DELETE FROM left_names; DELETE FROM wider_blocks; DELETE FROM restored_pins; DELETE FROM folder_changes; DELETE FROM note_changes; DELETE FROM voice_drafts; DELETE FROM channel_post_photos; DELETE FROM story_publication_audios; DELETE FROM story_publication_commits; DELETE FROM story_photo_uploads; DELETE FROM story_video_commits; DELETE FROM story_video_uploads; DELETE FROM story_video_publications; DELETE FROM story_publications; DELETE FROM story_composer_audios; DELETE FROM story_composer_videos; DELETE FROM story_composer_photos; DELETE FROM story_composer_drafts; DELETE FROM story_reply_detachments; DELETE FROM story_reply_texts; DELETE FROM story_reply_drafts; DELETE FROM story_hidden_changes; DELETE FROM story_privacy_moves; DELETE FROM story_removals; DELETE FROM story_caption_saves; DELETE FROM story_caption_drafts; DELETE FROM space_note_removals; DELETE FROM space_note_text_saves; DELETE FROM space_note_edit_drafts; DELETE FROM space_note_creations; DELETE FROM space_note_drafts; DELETE FROM channel_creations; DELETE FROM channel_post_creations; DELETE FROM channel_post_drafts; DELETE FROM channel_comment_creations; DELETE FROM channel_comment_drafts; DELETE FROM listed_channels; DELETE FROM channel_discussion_joins; DELETE FROM channel_join_decisions; DELETE FROM channel_access_changes; DELETE FROM channel_photo_uploads; DELETE FROM group_photo_uploads; DELETE FROM contact_personal_photos; DELETE FROM profile_photo_history; DELETE FROM profile_photo_upload; DELETE FROM chat_background_photos; DELETE FROM chat_backgrounds; DELETE FROM forward_receipts; DELETE FROM contact_details; DELETE FROM contact_name_sync; DELETE FROM reply_drafts; DELETE FROM message_bookmarks; DELETE FROM event_reminders; DELETE FROM hidden_posts; DELETE FROM pending_directs; DELETE FROM notification_receipts; DELETE FROM upload_parts; DELETE FROM intents; DELETE FROM local_drafts; DELETE FROM read_receipts; DELETE FROM hidden_chats; DELETE FROM cleared_chats; DELETE FROM hidden_messages; DELETE FROM peer_photos; DELETE FROM chat_flags; DELETE FROM contact_flags; DELETE FROM stickers; DELETE FROM message_actions; DELETE FROM inquiry_sends; DELETE FROM channel_operations; DELETE FROM history_clears; DELETE FROM owner;'); forgetForwardJobs(db) })()
      if (command.purge) { userpics.clear(); mediaFiles.clear() }
      userpics.close(); mediaFiles.close()
      db.pragma('wal_checkpoint(TRUNCATE)'); db.close(); return null
  }
}
const freesQueue = new Set<string>(['finish', 'prune', 'discussion-leave-work'])
parentPort!.on('message', (request: { id: number; command: DeliveryCommand; clock?: number }) => {
  try {
    setStorageClock(request.clock)
    const value=execute(request.command)
    // Backlog #53: a copy leaving the queue (sent, let go, its chat gone) makes room for a waiting forward job's next.
    if (freesQueue.has(request.command.kind)) feedForwardJobs(db, uid)
    try{parentPort!.postMessage({id:request.id,ok:true,value})}
    finally{if(request.command.kind==='voice-draft-source' && value)(value as import('../../shared/voice-draft').VoiceDraftSource).bytes.fill(0);if(request.command.kind==='voice-queue-source' && value)(value as import('../../shared/voice-queue-preview').VoiceQueueSource).bytes.fill(0)}
  }
  catch (error) {
    const code = error && typeof error === 'object' && 'deliveryCode' in error ? error.deliveryCode : 'storage'
    parentPort!.postMessage({ id: request.id, ok: false, code: code === 'capacity' || code === 'conflict' ? code : commandMetDamage(error, db) ? 'damaged' : 'storage' })
  }
  finally {
    if (request.command.kind === 'channel-photo-upload-create') request.command.bytes.fill(0)
    if (request.command.kind === 'group-photo-upload-create') request.command.bytes.fill(0)
    if(request.command.kind==='voice-draft-write')request.command.bytes?.fill(0)
    if (request.command.kind === 'enqueue-attachment') for (const part of request.command.parts) part.bytes.fill(0)
    if (request.command.kind === 'enqueue-forward-media') for (const part of request.command.media.parts) part.bytes.fill(0)
  }
})
