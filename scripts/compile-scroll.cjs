// Builds the Mac's own addons — scroll phases (native/morse-scroll, #293) and the Touch ID window (native/morse-touch, #1233) — with Xcode's
// clang, for Apple silicon and Intel in one file each. Only a Mac has these, so other platforms skip it. It needs Node's headers alone: compile-lzfse, which runs
// before it, used the ones node-gyp keeps for the user or fetched them into the project.
const { spawnSync } = require('node:child_process')
const { existsSync, mkdirSync } = require('node:fs')
const { homedir } = require('node:os')
const { join, resolve } = require('node:path')
if (process.platform !== 'darwin') process.exit(0)
const root = resolve(__dirname, '..'), version = process.versions.node
const headers = [join(homedir(), 'Library/Caches/node-gyp'), join(root, '.build-cache/node-gyp')].map(folder => join(folder, version, 'include/node')).find(folder => existsSync(join(folder, 'node_api.h')))
if (!headers) { console.error(`No Node headers for ${version}: run scripts/compile-lzfse.cjs first`); process.exit(1) }
mkdirSync(join(root, 'resources/native'), { recursive: true })
for (const [folder, name, frameworks] of [['morse-scroll', 'morse_scroll', ['AppKit']], ['morse-touch', 'morse_touch', ['LocalAuthentication', 'Security', 'Foundation']]]) {
  const result = spawnSync('xcrun', ['clang++', '-std=c++17', '-fobjc-arc', '-O2', '-Wall', '-bundle', '-undefined', 'dynamic_lookup', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=13.0',
    '-DNAPI_VERSION=8', `-DNODE_GYP_MODULE_NAME=${name}`, `-I${headers}`, ...frameworks.flatMap(one => ['-framework', one]), join(root, 'native', folder, 'binding.mm'), '-o', join(root, 'resources/native', `${name}.node`)], { cwd: root, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}
