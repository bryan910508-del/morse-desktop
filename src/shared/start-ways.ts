// Backlog #108: the chat list shows the ways to a first chat — invite a friend, find a Morse ID, my QR — while its whole
// list holds nothing but the notes row (always there, B503). tdesktop's empty whole list shows «New Message» and «New
// contact» (dialogs_inner_widget.cpp:5024-5100); the archive is one of its rows, so archived chats are a list.
export interface StartWaysView { folder: string; archived: boolean; query: string; ready: boolean; rows: string[] }
export function showsStartWays(view: StartWaysView): boolean {
  return view.folder === 'all' && !view.archived && !view.query.trim() && view.ready && view.rows.every(kind => kind === 'notes')
}
