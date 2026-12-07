import assert from 'node:assert/strict'
import { test } from 'node:test'
import { stackFrames } from '../../src/main/platform/problem-report'

// Release security pass 12-01 P3 (checklist 6, review 21:2x ③): an error's stack begins with its message, and a message of
// several lines whose later line begins «at » was kept as a frame (problem-report.ts stackFrames: /^at\s/), so its words
// went into the report unmasked but for ids. Only V8's frame shapes are kept now: «at fn (file:line:col)», «at file:line:col»,
// and the bracketed native · <anonymous> · index N.
test('P-2 a message line that begins «at» is not a frame; every V8 frame shape is', () => {
  const stack = ['Error: 보낸 글 첫 줄', 'at 둘째 줄의 비밀 글', 'at home (나만 아는 곳)',
    '    at send (main.js:42:7)', '    at /Applications/Morse.app/Contents/Resources/app.asar/out/main/index.js:12:3',
    '    at new Promise (<anonymous>)', '    at Array.map (native)', '    at async Promise.all (index 0)',
    '    at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
    '    at send (C:\\Program Files (x86)\\Morse\\resources\\app.asar\\out\\main\\index.js:3:4)', '    at eval (eval at run (main.js:1:2), <anonymous>:1:1)'].join('\n')
  assert.deepEqual(stackFrames(stack), ['at send (main.js:42:7)', 'at /Applications/Morse.app/Contents/Resources/app.asar/out/main/index.js:12:3',
    'at new Promise (<anonymous>)', 'at Array.map (native)', 'at async Promise.all (index 0)', 'at process.processTicksAndRejections (node:internal/process/task_queues:95:5)',
    'at send (C:\\Program Files (x86)\\Morse\\resources\\app.asar\\out\\main\\index.js:3:4)', 'at eval (eval at run (main.js:1:2), <anonymous>:1:1)'])
})
