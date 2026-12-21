import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

// backlog #426 (user 12-20 14:13; contracts/secret-chat-name-ko.md): in Korean an end-to-end encrypted chat has one name in the
// three apps and on the web — «비밀 대화», as in Telegram's Korean. The Korean text is the key of every translation, so a name
// changed in one place only would also lose its translation.
const others = /암호 ?채팅|비밀 ?채팅|비밀대화|시크릿/
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : /\.(tsx?|json|html)$/.test(entry.name) ? [join(dir, entry.name)] : [])
// What is shown, not what is explained to the reader of the code.
const shown = (path: string): string => readFileSync(path, 'utf8').split('\n').filter(line => !/^\s*(\/\/|\/?\*|\{\/\*)/.test(line)).join('\n')

test('#426 no text of the app names a secret chat otherwise than «비밀 대화»', () => {
  const found = files('src').flatMap(path => shown(path).split('\n').filter(line => others.test(line)).map(line => `${path}: ${line.trim().slice(0, 60)}`))
  assert.deepEqual(found, [])
})

test('#426 the help\'s texts under that name keep their translation in en, ru and ja', () => {
  const support = readFileSync('src/renderer/src/settings/support-boxes.tsx', 'utf8')
  const texts = [...support.matchAll(/tr\('([^']*비밀 대화[^']*)'/g)].map(match => match[1]!)
  assert.ok(texts.length >= 4, `${texts.length} texts`)
  // 0.241.61 carries en and ru only (ja came after it on the 1-07 line).
  for (const code of ['en', 'ru', 'ja'].filter(code => existsSync(`src/shared/i18n/${code}.json`))) {
    const table = JSON.parse(readFileSync(`src/shared/i18n/${code}.json`, 'utf8')) as Record<string, string>
    for (const text of texts) assert.ok(table[text], `${code}: ${text.slice(0, 40)}`)
  }
})
