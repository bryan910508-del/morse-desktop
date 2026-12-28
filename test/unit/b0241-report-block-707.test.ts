import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

// #707: «신고하고 차단» blocks the person whatever becomes of the report, and a block that did not go through is said.
const send = async () => (await import('../../src/renderer/src/boxes/report-send')).sendReport
const nothing = { reported: false, blocked: false }

test('the block goes first and does not wait for the report', async () => {
  const order: string[] = []
  let answer: () => void = () => {}
  const outcome = (await send())(nothing, () => { order.push('report'); return new Promise<void>(resolve => { answer = resolve }) }, async () => { order.push('block') })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(order, ['block', 'report'])
  answer()
  assert.deepEqual(await outcome, { reported: true, blocked: true, reportError: null, blockError: null })
})
test('a refused report leaves the block done, and only the report goes again', async () => {
  const sendReport = await send(), refused = new Error('no line')
  const first = await sendReport(nothing, async () => { throw refused }, async () => {})
  assert.deepEqual(first, { reported: false, blocked: true, reportError: refused, blockError: null })
  let blocks = 0
  const again = await sendReport(first, async () => {}, async () => { blocks++ })
  assert.equal(blocks, 0); assert.deepEqual([again.reported, again.blocked], [true, true])
})
test('a refused block is told, and the report is not sent twice', async () => {
  const sendReport = await send(), refused = new Error('no block')
  const first = await sendReport(nothing, async () => {}, async () => { throw refused })
  assert.deepEqual(first, { reported: true, blocked: false, reportError: null, blockError: refused })
  let reports = 0
  await sendReport(first, async () => { reports++ }, async () => {})
  assert.equal(reports, 0)
})
test('no block chosen: only the report', async () => {
  assert.deepEqual(await (await send())(nothing, async () => {}, null), { reported: true, blocked: false, reportError: null, blockError: null })
})
test('the box says both refusals, and can be left while it sends', () => {
  const box = readFileSync('src/renderer/src/boxes/report-box.tsx', 'utf8')
  assert.doesNotMatch(box, /setBlocked\([^\n]*\.catch\(\(\) => \{\}\)/, 'a failed block is not swallowed')
  assert.match(box, /outcome\.blockError \? errorText\(outcome\.blockError/)
  // ✕ and Esc ask first when words were added (words-box.ts, #1145), and then it is left the same way.
  assert.match(box, /onClose=\{\(\) => words\.leave\(\)\}/); assert.match(box, /words\.drop = \(\) => \{ left\.current = true \}/)
  assert.match(box, /<button className="button flat" onClick=\{leave\}>/)
  assert.match(box, /if \(left\.current\) controller\.toast\(refused, 'error'\)/)
})
