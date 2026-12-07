import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { releaseCsp } from '../../src/build/release-csp'

// backlog #160 (review 12-02 11:4x, reading the signed 0.241.54): the page's CSP lets the renderer reach http://localhost:*
// and ws://localhost:* (src/renderer/index.html:6, since af21f07c 09-16) — only the development server needs them (its page
// and hot reload come from localhost). A built app loads morse://app/index.html (src/main/index.ts:409) and talks to nothing
// local, yet the release kept them. Now the build drops them from the built page; the source page keeps them for dev.
const source = readFileSync('src/renderer/index.html', 'utf8')
const policy = (html: string): string => /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? ''

test('C-1 the built page\'s CSP has no local address; connect-src is the page itself, the rest as written', () => {
  assert.match(policy(source), /connect-src 'self' http:\/\/localhost:\* ws:\/\/localhost:\*;/, 'the source page keeps them for the dev server')
  const built = releaseCsp(source)
  assert.doesNotMatch(policy(built), /localhost|127\.0\.0\.1/)
  assert.match(policy(built), /connect-src 'self';/)
  assert.equal(policy(built), policy(source).replace(' http://localhost:* ws://localhost:*', ''), 'nothing else changes')
  assert.equal(built.replace(policy(built), ''), source.replace(policy(source), ''), 'nor the rest of the page')
})

test('C-2 a page without the policy, or a local address left elsewhere in it, stops the build', () => {
  assert.throws(() => releaseCsp('<html><head></head></html>'))
  assert.throws(() => releaseCsp(source.replace("img-src 'self'", "img-src 'self' http://localhost:*")))
})

test('C-3 the renderer build runs it on the page; the dev server does not', () => {
  const config = readFileSync('electron.vite.config.ts', 'utf8')
  assert.match(config, /import \{ releaseCsp \} from '\.\/src\/build\/release-csp'/)
  assert.match(config, /name: 'morse-release-csp', apply: 'build', transformIndexHtml: \{ order: 'post', handler: html => releaseCsp\(html\) \}/)
  assert.match(config, /plugins: \[react\(\), releasePageCsp\(\)\]/)
})
