import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import * as device from '../../src/shared/support-device'

// Review 12-05 15:58 (a) ④: the help center's «디바이스» line said «Mac» on every computer. It names the platform this
// Desktop runs on (main's snapshot.platform, from process.platform): macOS, Windows, and Linux for the rest.
test('SD-1 the device line names the real platform', () => {
  const name = (device as unknown as Record<string, unknown>).supportDeviceName as ((platform: string) => string) | undefined
  assert.equal(typeof name, 'function', 'shared/support-device.ts supportDeviceName')
  assert.equal(name!('macOS'), 'macOS'); assert.equal(name!('Windows'), 'Windows'); assert.equal(name!('unsupported'), 'Linux')
  const box = readFileSync('src/renderer/src/settings/support-boxes.tsx', 'utf8')
  assert.doesNotMatch(box, /<span>Mac<\/span>/)
  assert.match(box, /<div className="support-info"><span>\{tr\('기기'\)\}<\/span><span>\{supportDeviceName\(platform\)\}<\/span><\/div>/)
})
