/** Installing a cloud gateway on a server the owner reaches over SSH, from inside the app. */
export type CloudGatewayInstallStep =
  | 'connecting'
  | 'checking'
  | 'uploading'
  | 'installing'
  | 'linking'

/** Why an install stopped; the page explains each one in the owner's language. */
export const CLOUD_GATEWAY_INSTALL_FAILURES = [
  'ssh',
  'ssh-auth',
  'ssh-refused',
  'ssh-host-name',
  'ssh-unreachable',
  'ssh-host-key',
  'ssh-cancelled',
  'disk',
  'platform',
  'memory',
  'sudo',
  'packages',
  'web-server',
  'address',
  'package-missing',
  'start',
  'unreachable',
  'unreachable-private',
  'busy',
  'failed'
] as const
export type CloudGatewayInstallFailure = (typeof CLOUD_GATEWAY_INSTALL_FAILURES)[number]

export type CloudGatewayInstallArgs = {
  targetId: string
  /** Save the new gateway without changing the active route when false. */
  activate?: boolean
  /** Where phones reach the gateway; worked out from the SSH server when left empty. */
  publicHost?: string
  /** Signs in with this instead of asking; used once and never saved. */
  password?: string
  /** The account's sudo password, when it differs; used once and never saved. */
  sudoPassword?: string
}
export type CloudGatewayInstallResult =
  | { ok: true; address: string; reused: boolean }
  | { ok: false; reason: CloudGatewayInstallFailure; detail?: string }

const HOST_NAME =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

function isPublicIpv4(parts: number[]): boolean {
  const [a, b] = parts
  return !(
    parts.some((part) => part > 255) ||
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  )
}

/**
 * The host name a certificate can be issued for, or null when phones could not reach the value.
 * Use the address as supplied. Public endpoints need a trusted certificate for that host.
 */
export function cloudGatewayHttpsHost(value: string): string | null {
  const host = value.trim().toLowerCase().replace(/\.$/, '')
  const ip = IPV4.exec(host)
  if (ip) {
    const parts = ip.slice(1).map(Number)
    return isPublicIpv4(parts) ? parts.join('.') : null
  }
  return HOST_NAME.test(host) && !/\.(local|internal|lan|home|localhost|arpa|ts\.net)$/.test(host)
    ? host
    : null
}

/** Offer a DNS name for certificate setup only when the owner chooses one. */
export function cloudGatewayDnsAlias(value: string): string | null {
  const host = cloudGatewayHttpsHost(value)
  return host && IPV4.test(host) ? `${host.replaceAll('.', '-')}.sslip.io` : null
}

/** True when the server was never signed in to, so nothing about it is worth keeping. */
export function isCloudGatewaySignInFailure(reason: CloudGatewayInstallFailure): boolean {
  return reason === 'ssh' || reason.startsWith('ssh-')
}

/**
 * A Tailscale or private network address a gateway can listen on directly, or null. Phones on that
 * network reach it without a certificate; their sessions are end-to-end encrypted either way.
 */
export function cloudGatewayPrivateHost(value: string): string | null {
  const host = value.trim().toLowerCase()
  if (host.endsWith('.ts.net') && HOST_NAME.test(host)) {
    return host
  }
  const parts = IPV4.exec(host)?.slice(1).map(Number)
  if (!parts || isPublicIpv4(parts) || parts.some((part) => part > 255)) {
    return null
  }
  const [a, b] = parts
  return a === 10 || a === 100 || a === 172 || (a === 192 && b === 168) ? parts.join('.') : null
}

export type GatewayReach = 'internet' | 'tailscale' | 'private'

/** Which network a phone has to be on to reach a gateway address. */
export function gatewayReach(url: string): GatewayReach {
  const host = cloudGatewayPrivateHost(url.replace(/^wss?:\/\//, '').replace(/[:/].*$/, ''))
  return host === null
    ? 'internet'
    : host.startsWith('100.') || host.endsWith('.ts.net')
      ? 'tailscale'
      : 'private'
}

/** Reads what people paste for a server: a host, user@host, host:port, or a whole ssh command. */
export function parseSshServer(input: string): { host: string; username?: string; port?: number } {
  let rest = input
    .trim()
    .replace(/^ssh:\/\//, '')
    .replace(/\/+$/, '')
  let port: number | undefined
  let username: string | undefined
  if (/^ssh\s/.test(rest)) {
    rest = rest.slice(3)
    rest = rest.replace(/\s-p\s*(\d+)/, (_all, value: string) => ((port = Number(value)), ' '))
    rest = rest.replace(/\s-l\s*(\S+)/, (_all, value: string) => ((username = value), ' '))
    rest = rest.trim().split(/\s+/).at(-1) ?? ''
  }
  const at = rest.lastIndexOf('@')
  if (at > 0) {
    username = rest.slice(0, at)
    rest = rest.slice(at + 1)
  }
  const withPort = /^([^:]+):(\d+)$/.exec(rest)
  if (withPort) {
    rest = withPort[1]
    port = Number(withPort[2])
  }
  return { host: rest, ...(username ? { username } : {}), ...(port !== undefined ? { port } : {}) }
}

/** Only plain host names, users and key paths are accepted for a gateway target. */
export function validGatewayTarget(target: {
  host: string
  username: string
  port: number
  identityFile?: string | null
}): boolean {
  return (
    /^[a-z0-9][a-z0-9._-]{0,252}$/i.test(target.host) &&
    /^[a-z0-9_][a-z0-9_.-]{0,127}$/i.test(target.username) &&
    Number.isInteger(target.port) &&
    target.port > 0 &&
    target.port <= 65535 &&
    (!target.identityFile ||
      (/^(?:\/|~\/|[a-z]:[\\/])/i.test(target.identityFile) &&
        !/[\r\n\0]/.test(target.identityFile)))
  )
}
