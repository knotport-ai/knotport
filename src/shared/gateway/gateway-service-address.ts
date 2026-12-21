/** What settings hold for the gateway Knotport runs for its accounts; the address stays here so it can move. */
export const KNOTPORT_GATEWAY_SERVICE = 'knotport'
/** Used only once a person turns the gateway service on: nothing connects to it by default. */
export const KNOTPORT_GATEWAY_SERVICE_URL = 'https://136-81-102-230.sslip.io'

export function isKnotportGatewayService(input: string | null | undefined): boolean {
  return input?.trim() === KNOTPORT_GATEWAY_SERVICE
}

const LOOPBACK_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]']

/**
 * The origin of a gateway service from what a person typed: a bare host gets https, and only a
 * loopback address may use plain http. Null when it names no usable address.
 */
export function gatewayServiceOrigin(input: string | null | undefined): string | null {
  if (isKnotportGatewayService(input)) {
    return KNOTPORT_GATEWAY_SERVICE_URL
  }
  const text = input?.trim() ?? ''
  if (text === '' || /\s/.test(text)) {
    return null
  }
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  const loopback = LOOPBACK_HOSTS.includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    return null
  }
  if (url.username !== '' || url.password !== '' || (!loopback && !url.hostname.includes('.'))) {
    return null
  }
  return url.origin
}

/** The host shown for a saved gateway service. */
export function gatewayServiceHost(input: string | null | undefined): string | null {
  const origin = gatewayServiceOrigin(input)
  return origin === null ? null : new URL(origin).host
}
