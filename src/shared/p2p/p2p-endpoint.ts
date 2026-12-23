import { createHash } from 'node:crypto'

export type P2pEndpointKind = 'person' | 'bot' | 'agent'

export type P2pEndpointId = `${P2pEndpointKind}:${string}:${string}`

export type ParsedP2pEndpoint = {
  kind: P2pEndpointKind
  entityId: string
  deviceId: string
  canonical: P2pEndpointId
}

export type PeerTrustState = 'UNPINNED' | 'TOFU_PINNED' | 'VERIFIED' | 'KEY_CHANGED'

export type PeerKeyCheckResult = 'MATCH' | 'KEY_CHANGED'

function isP2pEndpointKind(value: string): value is P2pEndpointKind {
  return value === 'person' || value === 'bot' || value === 'agent'
}

const SEGMENT_RE = /^[A-Za-z0-9._-]{1,128}$/
const ROUTE_DOMAIN_PREFIX = 'knotport-p2p-route/v2\0'

export function formatP2pEndpointId(
  kind: P2pEndpointKind,
  entityId: string,
  deviceId: string
): P2pEndpointId {
  if (!isP2pEndpointKind(kind)) {
    throw new Error(`Invalid P2P endpoint kind: ${String(kind)}`)
  }
  if (!SEGMENT_RE.test(entityId)) {
    throw new Error(`Invalid P2P endpoint entity ID: ${entityId}`)
  }
  if (!SEGMENT_RE.test(deviceId)) {
    throw new Error(`Invalid P2P endpoint device ID: ${deviceId}`)
  }
  return `${kind}:${entityId}:${deviceId}`
}

/**
 * Parses a canonical `kind:entityId:deviceId` (or legacy `kind:entityId@deviceId`) endpoint ID.
 */
export function parseP2pEndpointId(raw: string): ParsedP2pEndpoint {
  const trimmed = raw.trim()
  const firstColon = trimmed.indexOf(':')
  if (firstColon <= 0) {
    throw new Error(`Invalid P2P endpoint ID (missing kind prefix): ${raw}`)
  }

  const kind = trimmed.slice(0, firstColon)
  if (!isP2pEndpointKind(kind)) {
    throw new Error(`Invalid P2P endpoint kind "${kind}" in: ${raw}`)
  }

  const rest = trimmed.slice(firstColon + 1)
  let entityId: string
  let deviceId: string

  const colonIdx = rest.indexOf(':')
  const atIdx = rest.indexOf('@')
  if (colonIdx > 0 && atIdx === -1) {
    entityId = rest.slice(0, colonIdx)
    deviceId = rest.slice(colonIdx + 1)
  } else if (atIdx > 0 && colonIdx === -1) {
    entityId = rest.slice(0, atIdx)
    deviceId = rest.slice(atIdx + 1)
  } else {
    throw new Error(`Invalid P2P endpoint ID (expected kind:entity:device): ${raw}`)
  }

  const canonical = formatP2pEndpointId(kind, entityId, deviceId)
  return {
    kind,
    entityId,
    deviceId,
    canonical
  }
}

export function isValidP2pEndpointId(raw: string): raw is P2pEndpointId {
  try {
    parseP2pEndpointId(raw)
    return true
  } catch {
    return false
  }
}

/**
 * Derives an opaque 32-byte route identifier for stateless relay forwarding, bound to the
 * endpoint's Ed25519 identity key. Matches `knotport-server`'s `derive_route_id`:
 * `SHA-256(b"knotport-p2p-route/v2\0" || canonical_endpoint_id || b"\0" || identity_ed25519_pub)`.
 */
export function deriveRouteIdBytes(endpointId: string, identityEd25519Pub: Uint8Array): Uint8Array {
  if (identityEd25519Pub.length !== 32) {
    throw new Error(
      `Expected 32-byte Ed25519 public key for route ID, got ${identityEd25519Pub.length}`
    )
  }
  const { canonical } = parseP2pEndpointId(endpointId)
  return new Uint8Array(
    createHash('sha256')
      .update(ROUTE_DOMAIN_PREFIX)
      .update(canonical)
      .update('\0')
      .update(identityEd25519Pub)
      .digest()
  )
}

/**
 * Derives the lowercase 64-char hex route identifier for stateless relay forwarding.
 */
export function deriveRouteId(endpointId: string, identityEd25519Pub: Uint8Array): string {
  return Buffer.from(deriveRouteIdBytes(endpointId, identityEd25519Pub)).toString('hex')
}

/**
 * Derives a stable unpadded base64url SHA-256 fingerprint for a 32-byte Ed25519 public key.
 */
export function deriveIdentityFingerprint(identityEd25519Pub: Uint8Array): string {
  if (identityEd25519Pub.length !== 32) {
    throw new Error(
      `Expected 32-byte Ed25519 public key for fingerprint, got ${identityEd25519Pub.length}`
    )
  }
  return createHash('sha256').update(identityEd25519Pub).digest('base64url')
}

function sortedPublicKeyPair(pubA: Uint8Array, pubB: Uint8Array): [Uint8Array, Uint8Array] {
  if (pubA.length !== 32 || pubB.length !== 32) {
    throw new Error('Both Ed25519 identity public keys must be 32 bytes')
  }
  const cmp = Buffer.compare(Buffer.from(pubA), Buffer.from(pubB))
  return cmp <= 0 ? [pubA, pubB] : [pubB, pubA]
}

/**
 * Derives a symmetric 60-digit safety number (12 groups of 5 digits) from both peers'
 * Ed25519 identity public keys, independent of key order.
 */
export function deriveSafetyNumber(pubA: Uint8Array, pubB: Uint8Array): string {
  const [first, second] = sortedPublicKeyPair(pubA, pubB)
  const groups: string[] = []

  // Produce 12 deterministic 5-digit groups via domain-separated SHA-256 expansion.
  const digestA = createHash('sha256')
    .update('knotport-p2p-safety/v1:a')
    .update(first)
    .update(second)
    .digest()
  const digestB = createHash('sha256')
    .update('knotport-p2p-safety/v1:b')
    .update(first)
    .update(second)
    .digest()
  const combined = Buffer.concat([digestA, digestB]) // 64 bytes -> 12 * 5 bytes = 60 bytes

  for (let i = 0; i < 12; i += 1) {
    const offset = i * 5
    const value =
      combined[offset] * 0x1_0000_0000 +
      combined[offset + 1] * 0x100_0000 +
      combined[offset + 2] * 0x1_0000 +
      combined[offset + 3] * 0x100 +
      combined[offset + 4]
    groups.push(String(value % 100_000).padStart(5, '0'))
  }

  return groups.join(' ')
}

/**
 * Derives a symmetric grouped hex fingerprint (8 groups of 4 hex chars) for compact display.
 */
export function deriveSafetyHexFingerprint(pubA: Uint8Array, pubB: Uint8Array): string {
  const [first, second] = sortedPublicKeyPair(pubA, pubB)
  const hex = createHash('sha256')
    .update('knotport-p2p-safety-hex/v1')
    .update(first)
    .update(second)
    .digest('hex')
    .slice(0, 32)
  const groups: string[] = []
  for (let i = 0; i < 32; i += 4) {
    groups.push(hex.slice(i, i + 4))
  }
  return groups.join(' ')
}

/**
 * Compares a pinned TOFU peer identity key against an observed key.
 * Never auto-accepts key changes.
 */
export function detectPeerKeyChange(
  pinnedEd25519PubBase64: string,
  observedEd25519PubBase64: string
): PeerKeyCheckResult {
  const pinned = Buffer.from(pinnedEd25519PubBase64, 'base64')
  const observed = Buffer.from(observedEd25519PubBase64, 'base64')
  if (pinned.length !== 32 || observed.length !== 32) {
    return 'KEY_CHANGED'
  }
  return Buffer.compare(pinned, observed) === 0 ? 'MATCH' : 'KEY_CHANGED'
}
