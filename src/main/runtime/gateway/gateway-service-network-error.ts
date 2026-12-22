const NAME_NOT_FOUND = new Set(['ENOTFOUND', 'net::ERR_NAME_NOT_RESOLVED'])
const NETWORK_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTUNREACH',
  'EHOSTDOWN',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET'
])

/** Codes along an error's causes: undici wraps the socket error, Chromium puts it in the message. */
function networkCodes(error: unknown): string[] {
  const codes: string[] = []
  let current = error
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if ('code' in current && typeof current.code === 'string') {
      codes.push(current.code)
    }
    if (current.message.startsWith('net::ERR_')) {
      codes.push(current.message)
    }
    current = current.cause
  }
  return codes
}

/** The address has no DNS record, or none this computer can see. */
export function isNameNotFound(error: unknown): boolean {
  return networkCodes(error).some((code) => NAME_NOT_FOUND.has(code))
}

/** The request never reached a server, as opposed to one that answered late or badly. */
export function isConnectionFailure(error: unknown): boolean {
  return networkCodes(error).some((code) => NETWORK_CODES.has(code) || code.startsWith('net::ERR_'))
}
