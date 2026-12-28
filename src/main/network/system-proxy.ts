// Portions of this file follow Telegram Desktop (https://github.com/telegramdesktop/tdesktop, 7.3.1, 42f8a36d),
// Copyright (c) 2014-2026 The Telegram Desktop Authors. Licensed under GPL-3.0-or-later; see LEGAL.
// Backlog #384: the proxy the system is set to is followed, as tdesktop does unless told otherwise
// (core/core_settings_proxy.h:82 Settings::System · core/sandbox.cpp:710-711 setUseSystemConfiguration). Every connection of
// the app is made in main by Node, which reads no system setting, so on a network that lets out only what goes by its proxy
// not even signing in worked. The setting — a fixed address, an exceptions list, a PAC file — is read through Chromium
// (session.resolveProxy), host by host, and the three ways out are given it: requests (fetch), the Firestore channels (gRPC)
// and the message socket. Each asks the proxy for a tunnel (CONNECT); what goes inside stays encrypted to the server.
// Not followed: a SOCKS or a TLS proxy (these ways speak HTTP CONNECT only) — such an entry is passed over, and with nothing
// else the app goes straight, as before — and a proxy that asks for a name and password: passed over the same way.
import * as http from 'node:http'
import * as https from 'node:https'

// «host:port» of the proxy for a host; null goes straight.
export type Route = string | null
// What resolveProxy says: «PROXY a:80; SOCKS5 b:1080; DIRECT», best first.
export function proxyEntries(list: string): ({ proxy: string } | 'direct' | 'other')[] {
  return list.split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const [kind = '', address = ''] = part.split(/\s+/)
    if (kind.toUpperCase() === 'DIRECT') return 'direct'
    return kind.toUpperCase() === 'PROXY' && /^[^\s/@]+:\d{1,5}$/.test(address) ? { proxy: address } : 'other'
  })
}
// What a proxy said when it was asked for a tunnel to the server: open — it is there and speaks this way, whatever it said besides; password — it wants a name
// and password first, which these ways cannot give; silent — it is not there.
export type ProxyWord = 'open' | 'password' | 'silent'
// The first entry that can be used. A proxy that wants a password is passed over like a kind not spoken here. One proxy with nothing after it is the
// setting's own word and stays though silent; with others after it, the first that answers (Chromium falls back the same way), and straight where the
// list ends in DIRECT.
export async function chooseRoute(list: string, answers: (proxy: string) => Promise<ProxyWord>): Promise<Route> {
  let first: Route = null
  for (const entry of proxyEntries(list)) {
    if (entry === 'direct') return null
    if (entry === 'other') continue
    const word = await answers(entry.proxy)
    if (word === 'open') return entry.proxy
    if (word === 'silent') first ??= entry.proxy
  }
  return first
}
function proxyAnswers(proxy: string): Promise<ProxyWord> {
  return new Promise(resolve => {
    const url = new URL(`http://${proxy}`), target = `${firestoreHost}:443`
    let there = false
    const request = http.request({ host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 80), method: 'CONNECT', path: target, headers: { host: target }, agent: false })
    const done = (word: ProxyWord): void => { clearTimeout(timer); resolve(word); request.destroy() }
    // Two seconds to be there. One that is and takes long over the tunnel is taken as it was.
    const timer = setTimeout(() => done(there ? 'open' : 'silent'), 2000)
    request.once('socket', socket => { socket.once('connect', () => { there = true }) })
    const said = (response: http.IncomingMessage): void => done(response.statusCode === 407 ? 'password' : 'open')
    request.once('connect', (response, socket) => { socket.destroy(); said(response) }); request.once('response', said); request.on('error', () => done(there ? 'open' : 'silent'))
    request.end()
  })
}

export const firestoreHost = 'firestore.googleapis.com'
export const socketHost = 'talky-server-production.up.railway.app'
// Every host main itself asks for something; the windows' own pages follow the system by Chromium.
export const routedHosts: readonly string[] = [firestoreHost, socketHost, 'firebasestorage.googleapis.com', 'storage.googleapis.com', 'asia-northeast3-talky-a38c3.cloudfunctions.net',
  'identitytoolkit.googleapis.com', 'securetoken.googleapis.com', 'firebaseappcheck.googleapis.com', 'oauth2.googleapis.com']

// What Node's own fetch is told (http.setGlobalProxyFromEnv, Node 24.14): one proxy and the hosts that go without it. Null: none. A host for which a
// PAC file names another proxy goes by this one: straight it might not get out at all.
export function fetchProxy(routes: ReadonlyMap<string, Route>): Record<string, string> | null {
  const proxy = [...routes.values()].find(route => route !== null)
  if (!proxy) return null
  const straight = [...routes].filter(([, route]) => route === null).map(([host]) => host)
  return { https_proxy: `http://${proxy}`, no_proxy: ['localhost', '127.0.0.1', '::1', ...straight].join(',') }
}
// Where a Firestore channel connects and what it is told besides: through a proxy it connects there and names the server
// (grpc-js http_proxy.js mapProxyName makes the same of the https_proxy variable, which is the whole process's).
export function firestoreChannel(route: Route): { address: string; options: Record<string, string | number> } {
  return route === null ? { address: `${firestoreHost}:443`, options: {} }
    : { address: route, options: { 'grpc.enable_http_proxy': 0, 'grpc.http_connect_target': `dns:${firestoreHost}:443`, 'grpc.default_authority': firestoreHost } }
}

export interface ProxySystem {
  resolve(url: string): Promise<string>
  answers?(proxy: string): Promise<ProxyWord>
  // Requests do not leave now (reachability.down): the proxies are asked again although the system says the same.
  down?(): boolean
  // Tells fetch; what it gives back takes that away again.
  tell?(proxy: Record<string, string>): (() => void) | void
  changed(): void
}
const setGlobalProxy = (proxy: Record<string, string>): (() => void) | void =>
  (http as unknown as { setGlobalProxyFromEnv?: (env: Record<string, string>) => () => void }).setGlobalProxyFromEnv?.(proxy)
export class SystemProxy {
  private routes: ReadonlyMap<string, Route> = new Map()
  private system: ProxySystem | null = null
  private reading: Promise<void> | null = null
  private restore: (() => void) | null = null
  private said = ''
  constructor(private readonly hosts: readonly string[] = routedHosts) {}
  start(system: ProxySystem): Promise<void> { this.system = system; return this.refresh() }
  route(host: string): Route { return this.routes.get(host) ?? null }
  get on(): boolean { return [...this.routes.values()].some(route => route !== null) }
  // The socket's agent: an https agent that asks the proxy for a tunnel (Node 24.5 proxyEnv). False goes straight, as
  // Socket.IO does on its own (undefined would be Node's global agent).
  agent(host: string): https.Agent | false {
    const route = this.route(host)
    return route === null ? false : new https.Agent({ proxyEnv: { https_proxy: `http://${route}` } } as https.AgentOptions)
  }
  // Read at the start and every ten seconds (main/index.ts): the system tells Node of no change.
  refresh(): Promise<void> { return this.reading ??= this.read().finally(() => { this.reading = null }) }
  private async read(): Promise<void> {
    const system = this.system
    if (!system) return
    const answered = new Map<string, Promise<ProxyWord>>(), ask = system.answers ?? proxyAnswers
    const answers = (proxy: string): Promise<ProxyWord> => { const known = answered.get(proxy) ?? ask(proxy).catch((): ProxyWord => 'silent'); answered.set(proxy, known); return known }
    const lists = await Promise.all(this.hosts.map(host => system.resolve(`https://${host}/`).catch(() => null)))
    const said = JSON.stringify(lists)
    if (said === this.said && !system.down?.()) return
    this.said = said
    // A host the system gives no answer for keeps the way it had.
    const next = new Map(await Promise.all(this.hosts.map(async (host, index): Promise<[string, Route]> => {
      const list = lists[index]
      return [host, typeof list === 'string' ? await chooseRoute(list, answers) : this.route(host)]
    })))
    if (this.hosts.every(host => next.get(host) === this.route(host))) return
    this.routes = next
    this.restore?.(); this.restore = null
    const proxy = fetchProxy(next)
    if (proxy) this.restore = (system.tell ?? setGlobalProxy)(proxy) ?? null
    system.changed()
  }
}
export const systemProxy = new SystemProxy()
