// Backlog #90 (c): the emoji keyword files the three apps share, from one Unicode CLDR release (plan
// reports/desktop/2026-11-29-emoji-keywords-plan.md §5). Run by hand for each release the app takes:
//   node scripts/build-emoji-keywords.cjs <a CLDR checkout or release archive, unpacked> <release, e.g. 48>
// It reads <source>/common/annotations/{ko,en,ru}.xml with <source>/common/annotationsDerived/{ko,en,ru}.xml (flags, ZWJ
// sequences — their skin tones left out by the build) and <source>/LICENSE (unicode-license.txt in older releases),
// writes resources/emoji-keywords/emoji-keywords-{lang}.json and LICENSE-Unicode.txt (the notice the app ships, see
// scripts/third-party-notices.cjs), and prints each file's size. The emoji are those of the app's emoji panel
// (src/renderer/src/history/emoji-data.json), in its fully qualified form. Android and iOS copy the same files and check
// their sha256. `--empty` writes the not-built form (no words) the app reads as none.
const fs = require('node:fs')
const path = require('node:path')
const esbuild = require('esbuild')
const root = path.resolve(__dirname, '..'), target = path.join(root, 'resources/emoji-keywords'), languages = ['ko', 'en', 'ru']
const bundle = path.join(root, '.build-cache/emoji-keywords-build.cjs')
esbuild.buildSync({ entryPoints: [path.join(root, 'src/shared/emoji-keywords-build.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: bundle, logLevel: 'warning' })
const { buildEmojiKeywordFile, emptyEmojiKeywordFile } = require(bundle)
const write = (lang, file) => {
  const out = path.join(target, `emoji-keywords-${lang}.json`)
  fs.writeFileSync(out, `${JSON.stringify(file)}\n`)
  console.log(`${path.relative(root, out)}: ${fs.statSync(out).size} bytes, ${file.keywords.length} words, sha256 ${file.sha256}`)
}
fs.mkdirSync(target, { recursive: true })
const [source, release] = process.argv.slice(2)
if (source === '--empty') { for (const lang of languages) write(lang, emptyEmojiKeywordFile(lang)); process.exit(0) }
if (!source || !release || !/^[0-9]+(\.[0-9]+)*$/.test(release)) {
  console.error('usage: node scripts/build-emoji-keywords.cjs <CLDR source> <release>  |  --empty'); process.exit(1)
}
const license = ['LICENSE', 'unicode-license.txt', 'LICENSE.txt'].map(name => path.join(source, name)).find(file => fs.existsSync(file))
if (!license) { console.error('no LICENSE in the CLDR source: the notice must ship with the data'); process.exit(1) }
const licenseText = fs.readFileSync(license, 'utf8')
if (!/UNICODE LICENSE V3|Unicode License V3/i.test(licenseText)) { console.error(`${license} is not the Unicode License v3; review before shipping`); process.exit(1) }
const copyright = (licenseText.match(/Copyright © [0-9]{4}([-–][0-9]{4})? Unicode, Inc\./) ?? ['Copyright © Unicode, Inc.'])[0]
const qualified = JSON.parse(fs.readFileSync(path.join(root, 'src/renderer/src/history/emoji-data.json'), 'utf8'))
for (const lang of languages) {
  const xml = ['annotations', 'annotationsDerived'].map(dir => fs.readFileSync(path.join(source, 'common', dir, `${lang}.xml`), 'utf8')).join('\n')
  write(lang, buildEmojiKeywordFile(xml, lang, release, qualified, copyright))
}
fs.writeFileSync(path.join(target, 'LICENSE-Unicode.txt'), `Unicode CLDR ${release} annotations and annotationsDerived (resources/emoji-keywords/emoji-keywords-*.json)\n\n${licenseText}`)
