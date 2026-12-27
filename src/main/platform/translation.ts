import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { maxTranslationText, translationTarget, type TranslationResult } from '../../shared/translation'

interface Waiting { resolve(value: Record<string, unknown>): void; timer: ReturnType<typeof setTimeout> }
const cacheLimit = 500

// Runs the on-device translation helper (native/morse-translate) and keeps recent results in
// memory, like Telegram's per-message translation cache. Nothing is written to disk or logs.
export class ChatTranslator {
  private child: ChildProcessWithoutNullStreams | null = null
  private buffer = ''
  private readonly waiting = new Map<string, Waiting>()
  private readonly results = new Map<string, TranslationResult>()
  private readonly gates = new Map<string, boolean>()
  private quickExits = 0
  private unavailable = process.platform !== 'darwin'
  private closed = false

  private present: boolean | null = null
  // The helper is here and has not been given up on (it exits at once on a macOS it cannot run on).
  get usable(): boolean {
    this.present ??= existsSync(this.path)
    return this.present && !this.unavailable && !this.closed
  }
  private get path(): string {
    return app.isPackaged ? join(process.resourcesPath, 'app.asar.unpacked/resources/native/morse-translate') : join(app.getAppPath(), 'resources/native/morse-translate')
  }
  private process(): ChildProcessWithoutNullStreams | null {
    if (this.child) return this.child
    if (this.closed || this.unavailable || !existsSync(this.path)) { this.unavailable = true; return null }
    const started = Date.now()
    const child = spawn(this.path, [], { stdio: 'pipe' })
    this.child = child; this.buffer = ''
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      this.buffer += chunk
      if (this.buffer.length > 4 * 1024 * 1024) { child.kill(); return }
      let index: number
      while ((index = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, index); this.buffer = this.buffer.slice(index + 1)
        try {
          const value = JSON.parse(line) as Record<string, unknown>
          const waiting = typeof value.id === 'string' ? this.waiting.get(value.id) : undefined
          if (waiting) { this.waiting.delete(value.id as string); clearTimeout(waiting.timer); waiting.resolve(value) }
        } catch { /* A malformed line answers nothing; its request times out. */ }
      }
    })
    child.stderr.resume()
    const ended = (): void => {
      if (this.child !== child) return
      this.child = null
      // A helper that cannot start on this macOS exits at once; stop trying after a few.
      if (Date.now() - started < 3000 && ++this.quickExits >= 3) this.unavailable = true
      for (const [id, waiting] of this.waiting) { clearTimeout(waiting.timer); waiting.resolve({ id, status: 'unavailable' }) }
      this.waiting.clear()
    }
    child.on('error', ended); child.on('exit', ended)
    child.stdin.on('error', () => {})
    return child
  }
  private call(op: 'gate' | 'translate', text: string, target: string, timeout: number): Promise<Record<string, unknown>> {
    return this.ask({ op, text, target }, timeout)
  }
  private ask(request: Record<string, unknown>, timeout: number): Promise<Record<string, unknown>> {
    const child = this.process()
    if (!child) return Promise.resolve({ status: 'unavailable' })
    const id = randomUUID()
    return new Promise(resolve => {
      const timer = setTimeout(() => { this.waiting.delete(id); resolve({ status: 'failed' }) }, timeout)
      this.waiting.set(id, { resolve, timer })
      child.stdin.write(`${JSON.stringify({ id, ...request })}\n`)
    })
  }
  // #119 (review 11-29 23:4x, contract §2-3): what Apple translates on this Mac into each language — 'ready', 'download' or
  // 'unsupported' — asked once and kept while the app runs (a language downloaded meanwhile reads 'download' until the next
  // start; translating it then works, as a pair's own status decides there).
  private languages: Promise<Record<string, string>> | null = null
  availability(codes: readonly string[]): Promise<Record<string, string>> {
    this.languages ??= this.ask({ op: 'availability', targets: [...codes] }, 15000).then(reply => {
      const value = reply.availability
      if (!value || typeof value !== 'object' || Array.isArray(value)) { this.languages = null; return {} }
      return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
    })
    return this.languages
  }
  // #119: the language is part of what is kept — the same text in another room's language is asked again.
  private key(text: string, target: string): string { return createHash('sha256').update(target).update('\0').update(text).digest('hex') }
  private remember<T>(map: Map<string, T>, key: string, value: T): void {
    map.delete(key); map.set(key, value)
    if (map.size > cacheLimit) map.delete(map.keys().next().value!)
  }
  // MorseChatTranslateLanguageGate: offer translation only for text in another language.
  async differs(text: string, target: string = translationTarget()): Promise<boolean> {
    if (!text.trim() || text.length > maxTranslationText) return false
    const key = this.key(text, target), known = this.gates.get(key)
    if (known !== undefined) return known
    const reply = await this.call('gate', text, target, 5000)
    if (typeof reply.differs !== 'boolean') return false
    this.remember(this.gates, key, reply.differs)
    return reply.differs
  }
  // backlog #228: the language root of a voice message's sender's texts ('ru', 'en' …), or null when it cannot tell.
  async language(text: string): Promise<string | null> {
    if (!text.trim()) return null
    const reply = await this.ask({ op: 'language', text: text.slice(0, 4000) }, 5000)
    return typeof reply.language === 'string' && /^[a-z]{2,3}$/.test(reply.language) ? reply.language : null
  }
  async translate(text: string, target: string = translationTarget()): Promise<TranslationResult> {
    if (!text.trim()) return { status: 'same-language' }
    if (text.length > maxTranslationText) return { status: 'too-long' }
    const key = this.key(text, target), known = this.results.get(key)
    if (known) return known
    const reply = await this.call('translate', text, target, 60000)
    const result: TranslationResult = reply.status === 'translated' && typeof reply.text === 'string' && reply.text.length <= maxTranslationText * 4
      ? { status: 'translated', text: reply.text }
      : { status: ['same-language', 'unsupported', 'not-installed', 'unavailable'].includes(String(reply.status)) ? reply.status as 'same-language' : 'failed' }
    // Missing languages and failures are asked again; the user may download a language meanwhile.
    if (result.status === 'translated' || result.status === 'same-language' || result.status === 'unsupported') this.remember(this.results, key, result)
    return result
  }
  close(): void {
    this.closed = true
    const child = this.child; this.child = null
    for (const [id, waiting] of this.waiting) { clearTimeout(waiting.timer); waiting.resolve({ id, status: 'unavailable' }) }
    this.waiting.clear(); this.results.clear(); this.gates.clear()
    child?.kill()
  }
}
