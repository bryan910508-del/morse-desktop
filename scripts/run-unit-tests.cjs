// Main-process unit tests: each test/unit/*.test.ts is bundled with esbuild (Electron replaced by
// test/unit/electron-stub.ts, native modules left external) and run with Node's test runner.
// B379: esbuild is called through its JavaScript API rather than node_modules/.bin/esbuild, which on Windows is a shell
// script spawnSync cannot start (the first Windows run ended at once with no output). 12-24: Node is given one pattern
// for them all: 843 names in one command line had grown past Windows' 32,767 characters, and no test ran there.
const { spawnSync } = require('node:child_process')
const { existsSync, mkdirSync, readFileSync, readdirSync, rmSync } = require('node:fs')
const { join, resolve } = require('node:path')
const esbuild = require('esbuild')
const { inOwnTemp } = require('./test-temp.cjs')
// The bundles stay inside the project so that a module left external (@grpc/proto-loader for the
// wire-format tests) still resolves from node_modules when Node runs them.
const root = resolve(__dirname, '..'), unit = join(root, 'test/unit'), out = join(root, '.build-cache/unit-tests')
// Files named on the command line (test/unit/x.test.ts or x.test.ts) run alone; none named runs them all. A name that is
// not a test file stops the run, so a typo never turns into the whole suite.
const all = readdirSync(unit).filter(name => name.endsWith('.test.ts'))
const named = process.argv.slice(2).map(arg => arg.replace(/\\/g, '/').split('/').pop())
const unknown = named.filter(name => !all.includes(name))
if (unknown.length) { console.error(`not a test file in test/unit: ${unknown.join(', ')}`); process.exit(1) }
const tests = named.length ? named : all
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
for (const name of tests) {
  const file = join(out, name.replace(/\.ts$/, '.cjs'))
  try {
    esbuild.buildSync({ entryPoints: [join(unit, name)], bundle: true, platform: 'node', format: 'cjs', logLevel: 'warning', outfile: file,
      absWorkingDir: root, alias: { electron: join(unit, 'electron-stub.ts') }, external: ['better-sqlite3-multiple-ciphers', '@grpc/grpc-js', '@grpc/proto-loader', 'koffi'] })
  } catch (error) {
    console.error(`${name}: ${error instanceof Error ? error.message : error}`)
    process.exit(1)
  }
}
const asked = join(out, 'asked-outside.txt')
const run = inOwnTemp(env => spawnSync(process.execPath, ['--require', join(__dirname, 'tests-stay-here.cjs'), '--test', '.build-cache/unit-tests/*.test.cjs'], { cwd: root, stdio: 'inherit', env: { ...env, MORSE_TESTS_OUT: asked } }))
if (run.error) console.error(run.error.message)
// A test that asked another computer for something is red, though it was refused (tests-stay-here.cjs).
const outside = existsSync(asked) ? [...new Set(readFileSync(asked, 'utf8').trim().split('\n'))].sort() : []
if (outside.length) console.error(`# outside this computer (${outside.length}):\n${outside.map(line => `#   ${line}`).join('\n')}`)
process.exit(outside.length ? 1 : run.status ?? 1)
