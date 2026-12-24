// Builds the Mac's scroll-phase addon (native/morse-scroll, #293) with Xcode's clang, for Apple silicon and Intel in one
// file. Only a Mac has these phases, so other platforms skip it. It needs Node's headers alone: compile-lzfse, which runs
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
const result = spawnSync('xcrun', ['clang++', '-std=c++17', '-fobjc-arc', '-O2', '-Wall', '-bundle', '-undefined', 'dynamic_lookup', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=13.0',
  '-DNAPI_VERSION=8', '-DNODE_GYP_MODULE_NAME=morse_scroll', `-I${headers}`, '-framework', 'AppKit', join(root, 'native/morse-scroll/binding.mm'), '-o', join(root, 'resources/native/morse_scroll.node')], { cwd: root, stdio: 'inherit' })
if (result.error) throw result.error
process.exit(result.status ?? 1)
