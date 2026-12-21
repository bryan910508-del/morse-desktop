import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { barHold } from '../../src/renderer/src/app/connection'

// #455 (user 12-20 23:3x · 12-21 00:0x): «네트워크 대기 중» · «연결 중…» came between the search field and the folders and pushed the list down and up each time.
// It floats over the list's foot, as wide as the list, and moves nothing.
const widget = readFileSync('src/renderer/src/dialogs/dialogs-widget.tsx', 'utf8'), css = readFileSync('src/renderer/src/styles/dialogs.css', 'utf8')
const bar = readFileSync('src/renderer/src/dialogs/connection-bar.tsx', 'utf8'), rule = css.match(/\.dialogs-connection \{([^}]*)\}/)?.[1] ?? ''

test('the connection line floats over the foot of the list, as wide as it, and takes no room or press', () => {
  for (const part of ['position: absolute', 'left: 12px', 'right: 12px', 'bottom: 12px', 'height: 38px', 'border-radius: 19px', 'pointer-events: none']) assert.ok(rule.includes(part), part)
  assert.match(css, /\.dialogs \{ position: relative;/)
  assert.ok(widget.indexOf('<ConnectionBar label={connectionLabel} />') > widget.indexOf('<div ref={scroll} className="dialogs-scroll"'), 'after the list, so that it is drawn over it')
  assert.match(bar, /role="status"><Spinner size=\{16\} \/><span className="ellipsis">\{shown\}<\/span>/)
})

test('the list always ends with room for it, so the last chat is never under it and coming or going moves nothing', () => {
  assert.match(widget, /paddingEnd: connectionBarRoom, scrollPaddingEnd: connectionBarRoom/)
  assert.ok(Number(bar.match(/connectionBarRoom = (\d+)/)?.[1]) >= 12 + 38 + 6)
})

test('once up it stays a second, then slides away; at once for a person who asked for less motion', () => {
  // A list drawn while the app is still connecting waits its second too.
  assert.match(widget, /useShownConnection\('ready'\)/)
  assert.equal(barHold(0, 100), 900); assert.equal(barHold(0, 1000), 0); assert.equal(barHold(0, 5000), 0)
  assert.match(css, /\.dialogs-connection\.leaving \{ animation: dialogs-connection-out \.18s ease-in forwards \}/); assert.match(rule, /animation: dialogs-connection-in \.18s ease-out/)
})
