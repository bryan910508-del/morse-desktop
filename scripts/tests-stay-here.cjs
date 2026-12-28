// Loaded before every unit test (run-unit-tests.cjs): a test talks to this computer alone. 12-26: tests that drew a person's row asked the real server's
// resolvePeerPresences some 500 times in a night, with a made-up proof, and each was refused there. A connection to any other host is refused here, before
// its name is looked up, and noted, so that the run ends red and names the test. A name under .invalid is nobody's (RFC 2606).
const net = require('node:net'), { appendFileSync } = require('node:fs'), { basename } = require('node:path')
const here = host => !host || host === 'localhost' || host === '::1' || host === '::' || host === '0.0.0.0' || /^127\./.test(host) || /^::ffff:127\./.test(host) || /\.invalid$/.test(host)
const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const given = Array.isArray(args[0]) ? args[0][0] : args[0], options = given && typeof given === 'object' ? given : { port: given, host: typeof args[1] === 'string' ? args[1] : undefined }
  if (options.path || here(options.host)) return connect.apply(this, args)
  try { if (process.env.MORSE_TESTS_OUT) appendFileSync(process.env.MORSE_TESTS_OUT, `${basename(process.argv[1] ?? '')} ${options.host}\n`) } catch { /* refused all the same */ }
  this.connecting = true
  process.nextTick(() => { this.destroy(Object.assign(new Error(`connect ECONNREFUSED ${options.host}`), { code: 'ECONNREFUSED', errno: -61, syscall: 'connect' })) })
  return this
}
