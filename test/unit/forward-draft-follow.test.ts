import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// Review 16:5x ② (tdesktop 42f8a36d4): the forward waiting in the field goes with whatever the person sends that tdesktop
// follows with finishForwarding — the text (silent or not, ApiWrap::sendMessage), a sticker (SendExistingMedia,
// api_sending.cpp:303-360) — and with the same send options. Files and voice are not in that list and leave it.
// Contract F-forward «검토 정함 3» F3: what is gone or hidden for me since is left out when it is sent.
const compose = readFileSync('src/renderer/src/history/compose.tsx', 'utf8')
const index = readFileSync('src/main/index.ts', 'utf8')
const preload = readFileSync('src/preload/index.ts', 'utf8')
const model = readFileSync('src/shared/model.ts', 'utf8')
const session = readFileSync('src/main/accounts/session.ts', 'utf8')
const worker = readFileSync('src/main/storage/delivery-worker.ts', 'utf8')
const body = (source: string, start: string, end: string): string => {
  const from = source.indexOf(start)
  assert.ok(from >= 0, start)
  return source.slice(from, source.indexOf(end, from + start.length))
}

test('a sticker goes first and the forward after it, from the library and from a pack', () => {
  for (const [name, call] of [['sendSticker', 'window.morse.sendSticker('], ['sendPackSticker', 'window.morse.sendPackSticker(']] as const) {
    const fn = body(compose, `  async function ${name}(`, '\n  }\n')
    const sticker = fn.indexOf(call), copies = fn.indexOf('if (forwardRef.current) void sendForward(silent)')
    assert.ok(sticker > 0 && copies > sticker, `${name}: the sticker is queued before the copies (silent with it, review 11:4x S1)`)
  }
})

test('a silent send sends the copies silently too, and the send menu offers it with only a forward', () => {
  assert.match(compose, /async function sendForward\(silent = false\): Promise<boolean> \{[\s\S]*?window\.morse\.sendForwardDraft\(accountUid, chatId, crypto\.randomUUID\(\), undefined, silent\)/)
  const send = body(compose, '  async function send(options', '  // Send menu «예약 전송»')
  assert.match(send, /if \(await sendForward\(options\.silent === true\)\) onSent\(\)/)
  assert.match(send, /if \(forwarding\) void sendForward\(options\.silent === true\)/)
  const menu = body(compose, '  const openSendMenu = ', '\n  }\n')
  assert.match(menu, /if \(editing \|\| !loaded \|\| !outgoing\.canCompose \|\| \(!latest\.current\.trim\(\) && !forwardRef\.current && !heldNote\(accountUid, chatId\)\)\) return/)
  assert.match(menu, /const text = latest\.current\.trim\(\)\.length > 0/, 'the server queue takes text: scheduled and online rows need it')
  assert.match(index, /handle\('send-forward-draft', \(uid, chatId, operationId, targets, silent, comment\) => \{/)
  assert.match(index, /sendForwardDraft\(identifier\(chatId\), identifier\(operationId\), chosen, silent === true, forwardComment\(comment\)\.comment\)/)
  assert.match(preload, /sendForwardDraft: \(uid, chatId, operationId, targets, silent, comment\) => ipcRenderer\.invoke\('morse:send-forward-draft', uid, chatId, operationId, targets, silent, comment\)/)
  assert.match(model, /sendForwardDraft\(accountUid: string, chatId: string, operationId: string, targets\?: string\[\], silent\?: boolean, comment\?: string\): Promise<void>/)
  assert.match(session, /async sendForwardDraft\(chatId: string, operationId: string, targets: readonly string\[\] = \[chatId\], silent = false, comment\?: string\): Promise<void> \{/)
  assert.match(session, /prepareForwardBatch\(this\.credentials, \(\) => sources, request\.targets\.length, [^\n]*, silent\), validate,/)
})

// Review 17:2x N1: the copies are silent by the send's choice only, never by an original's own (silent-align.test.ts).
test('silent copies: the send\'s choice goes to prepareForwardBatch', () => {
  assert.doesNotMatch(session, /draftSourcesSent/)
})

test('F3: a message hidden for me since the forward was set is left out', () => {
  const read = body(session, 'return readDraftSources(held.sources, async messageId => {', '\n    })')
  assert.match(read, /if \(this\.hiddenMessages\.has\(held\.sourceChatId, messageId\)\) return null/)
})

test('the pending bubble shows «전달된 메시지» only for a copy that says it was forwarded', () => {
  assert.match(worker, /forwarded: forwardHeaderShown\(wire, row\.forward_operation_id\)/)
})
