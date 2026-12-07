// backlog #160 (review 12-02 11:4x): the page's CSP (src/renderer/index.html) lets the renderer reach http://localhost:* and
// ws://localhost:* — only the development server needs them (electron-vite dev: the page and its hot reload come from
// localhost). A built app loads morse://app/index.html (src/main/index.ts:409) and talks to nothing local, so the renderer
// build drops them from connect-src (electron.vite.config.ts releasePageCsp). A page without the policy, or with a local
// address left anywhere in it, stops the build rather than ship it.
const policyTag = /(<meta http-equiv="Content-Security-Policy" content=")([^"]*)(")/
const devSources = /\s+(?:http|ws):\/\/localhost:\*/g

export function releaseCsp(html: string): string {
  const found = policyTag.exec(html)
  if (!found) throw new Error('release CSP: the page has no Content-Security-Policy')
  const policy = found[2]!.split(';').map(part => /^\s*connect-src\b/.test(part) ? part.replace(devSources, '') : part).join(';')
  if (/localhost|127\.0\.0\.1|\[::1\]/.test(policy)) throw new Error('release CSP: a local address is left in the policy')
  return html.replace(policyTag, (_match, open: string, _policy: string, close: string) => `${open}${policy}${close}`)
}
