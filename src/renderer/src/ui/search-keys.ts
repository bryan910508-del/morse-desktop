// P2 gaps-10 (Telegram's PeerListBox, boxes/peer_list_box.cpp @42f8a36d4).
// ★1 :239-242 — Esc in a box's search with words typed empties the search; with none it closes the box, as before.
export function clearsSearch(key: string, value: string): boolean { return key === 'Escape' && value.length > 0 }
// ★2 :363-377 — picking a row empties the search so the whole list is back for the next one; Shift keeps the words.
export function pickClearsSearch(picking: boolean, shift: boolean): boolean { return picking && !shift }
