// A computer with no line, for a test whose account asks for more than the test gives (what is on screen being read ahead, a line made early, a person's
// presence): nothing leaves, and each request fails at once as it does with the network off. A test's own fetch put over this one is given back to it.
// tests-stay-here.cjs turns the run red for a test that asks another computer without this.
import { AccountPresence } from '../../src/main/accounts/presence'
import { firestoreHost, systemProxy } from '../../src/main/network/system-proxy'

globalThis.fetch = (async () => {
  throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED', syscall: 'connect' }) })
}) as typeof fetch
// Firestore goes by gRPC, not by fetch: its channel is given a port of this computer nothing listens on.
;(systemProxy as unknown as { routes: Map<string, string> }).routes = new Map([[firestoreHost, '127.0.0.1:1']])
// Presence is Firebase's own socket. Its client is never made; what the account does without one is what it does offline.
;(AccountPresence.prototype as unknown as { db(): null }).db = () => null
