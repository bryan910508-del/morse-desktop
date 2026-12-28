import { hostHeard, morseFetch } from './client-agent'

// Node keeps a line 4 s after its last answer (undici keepAliveTimeout), so a file asked for in two steps — may it be read, then the file, at two
// hosts — had a line made for the second only after the first was answered: 0.9 s more (measured 12-25: 1.36–1.76 s to the answer, 0.45–0.78 s on a
// line that is there). It is made while the first is asked; tdesktop keeps a session to each file centre for the same reason. Nothing of the account
// is on this request. It is a GET read to its end: Node closes a line after a HEAD.
const idleMs = 3000, going = new Set<string>()
// The functions' own host is made the same way while an opening account's token is asked for (index.ts `opening`).
export function lineSoon(host: 'firebasestorage.googleapis.com' | 'storage.googleapis.com' | 'asia-northeast3-talky-a38c3.cloudfunctions.net'): void {
  if (going.has(host) || Date.now() - hostHeard(host) < idleMs) return
  going.add(host)
  void morseFetch(`https://${host}/`, { signal: AbortSignal.timeout(8000), redirect: 'manual', credentials: 'omit', cache: 'no-store' })
    .then(answer => answer.arrayBuffer()).catch(() => { /* The file's own request says what is wrong. */ }).finally(() => { going.delete(host) })
}
