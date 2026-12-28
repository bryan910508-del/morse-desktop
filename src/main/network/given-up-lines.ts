import type { Socket } from 'node:net'
import { credentials } from '@grpc/grpc-js'

// #1175 (12-28, the user's app held 67 connections): grpc-js never closes a connection whose handshake gets no answer — not in time, and not when its channel is
// closed (channel-credentials.js SecureConnectorImpl: no limit, an empty destroy). Measured on this Mac: ten channels closed in that state, ten connections
// still open 25 s later. A line that takes connections and says nothing, as a VPN's own end does, so gathers one with every try. Here what is not through in
// time ends as a connection that failed, and what is under way ends with its channel.
type Credentials = ReturnType<typeof credentials.createSsl>
type Connector = ReturnType<Credentials['_createSecureConnector']>
// As long as gRPC itself gives a connection being made (its MIN_CONNECT_TIMEOUT).
const handshakeMs = 20000

export function watchedConnector(inner: Connector, ms = handshakeMs): Connector {
  const pending = new Set<() => void>()
  let over = false
  return {
    connect: (socket: Socket) => new Promise((resolve, reject) => {
      const giveUp = (): void => { settled(); socket.destroy(); reject(new Error('The connection was given up')) }
      const timer = setTimeout(giveUp, ms), settled = (): void => { clearTimeout(timer); pending.delete(giveUp) }
      timer.unref?.(); pending.add(giveUp)
      if (over) { giveUp(); return }
      inner.connect(socket).then(result => {
        if (!pending.has(giveUp)) { result.socket.destroy(); return }
        settled(); resolve(result)
      }, error => { settled(); reject(error) })
    }),
    waitForReady: () => inner.waitForReady(),
    getCallCredentials: () => inner.getCallCredentials(),
    destroy: () => { over = true; for (const giveUp of [...pending]) giveUp(); inner.destroy() }
  }
}
export function closingSsl(ms = handshakeMs, made: Credentials = credentials.createSsl()): Credentials {
  const make = made._createSecureConnector.bind(made)
  made._createSecureConnector = (...args) => watchedConnector(make(...args), ms)
  return made
}
