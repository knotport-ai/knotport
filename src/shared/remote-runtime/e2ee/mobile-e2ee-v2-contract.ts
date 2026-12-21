export {
  encodeMobileE2EEV2Transcript,
  MOBILE_E2EE_V2_TRANSCRIPT_DOMAIN
} from './mobile-e2ee-transcript'

export const MOBILE_E2EE_V2_PROTOCOL = 'knotport-mobile-e2ee'

export type MobileE2EETransport = 'direct' | 'relay'
export type MobileE2EEPayloadKind = 'text' | 'binary'
export type MobileE2EEV2Cipher = 'xsalsa20-poly1305' | 'aes-256-gcm'
export const MOBILE_E2EE_KEX = ['ee-es-v3', 'es-v2'] as const
export type MobileE2EEKex = (typeof MOBILE_E2EE_KEX)[number]

export type MobileE2EEV2Context = {
  protocol: typeof MOBILE_E2EE_V2_PROTOCOL
  initiator: 'mobile'
  responder: 'desktop'
  transport: MobileE2EETransport
  relayHostId?: string
}

export type MobileE2EEV2Hello = {
  type: 'e2ee_hello'
  v: 2
  clientPublicKeyB64: string
  clientNonceB64: string
  capabilities: {
    framing: [2]
    payloadKinds: ['text', 'binary']
    ciphers?: readonly MobileE2EEV2Cipher[]
    kex?: readonly MobileE2EEKex[]
  }
  context: MobileE2EEV2Context
}

export type MobileE2EEV2Ready = {
  type: 'e2ee_ready'
  v: 2
  desktopPublicKeyB64: string
  desktopEphemeralPublicKeyB64?: string
  clientNonceB64: string
  desktopNonceB64: string
  selection: {
    framing: 2
    payloadKinds: ['text', 'binary']
    cipher?: MobileE2EEV2Cipher
    kex?: MobileE2EEKex
  }
  context: MobileE2EEV2Context
}

export type MobileE2EEV2Handshake = {
  hello: MobileE2EEV2Hello
  ready: MobileE2EEV2Ready
  clientPublicKey: Uint8Array
  desktopPublicKey: Uint8Array
  desktopEphemeralPublicKey?: Uint8Array
  clientNonce: Uint8Array
  desktopNonce: Uint8Array
}

const BASE64URL_16_PATTERN = /^[A-Za-z0-9_-]{16}$/

export function validateMobileE2EEV2Handshake(
  helloValue: unknown,
  readyValue: unknown
): MobileE2EEV2Handshake | null {
  const hasEphemeral = isRecord(readyValue) && 'desktopEphemeralPublicKeyB64' in readyValue
  if (
    !isExactRecord(helloValue, [
      'type',
      'v',
      'clientPublicKeyB64',
      'clientNonceB64',
      'capabilities',
      'context'
    ]) ||
    !isExactRecord(readyValue, [
      'type',
      'v',
      'desktopPublicKeyB64',
      'clientNonceB64',
      'desktopNonceB64',
      'selection',
      'context',
      ...(hasEphemeral ? ['desktopEphemeralPublicKeyB64'] : [])
    ]) ||
    helloValue.type !== 'e2ee_hello' ||
    helloValue.v !== 2 ||
    readyValue.type !== 'e2ee_ready' ||
    readyValue.v !== 2 ||
    !hasExactCapabilities(helloValue.capabilities) ||
    !hasMatchingSelection(helloValue.capabilities, readyValue.selection) ||
    readyValue.clientNonceB64 !== helloValue.clientNonceB64
  ) {
    return null
  }
  const helloContext = parseContext(helloValue.context)
  const readyContext = parseContext(readyValue.context)
  if (!helloContext || !readyContext || !contextsEqual(helloContext, readyContext)) {
    return null
  }

  const clientPublicKey = decodeCanonicalBase64Bytes(helloValue.clientPublicKeyB64, 32)
  const desktopPublicKey = decodeCanonicalBase64Bytes(readyValue.desktopPublicKeyB64, 32)
  const clientNonce = decodeCanonicalBase64Bytes(helloValue.clientNonceB64, 32)
  const desktopNonce = decodeCanonicalBase64Bytes(readyValue.desktopNonceB64, 32)
  const ready = readyValue as MobileE2EEV2Ready
  const desktopEphemeralPublicKey = hasEphemeral
    ? decodeCanonicalBase64Bytes(ready.desktopEphemeralPublicKeyB64, 32)
    : null
  if (
    !clientPublicKey ||
    !desktopPublicKey ||
    !clientNonce ||
    !desktopNonce ||
    (hasEphemeral && !desktopEphemeralPublicKey) ||
    (ready.selection.kex === 'ee-es-v3') !== hasEphemeral
  ) {
    return null
  }

  return {
    hello: helloValue as MobileE2EEV2Hello,
    ready,
    clientPublicKey,
    desktopPublicKey,
    ...(desktopEphemeralPublicKey ? { desktopEphemeralPublicKey } : {}),
    clientNonce,
    desktopNonce
  }
}

function parseContext(value: unknown): MobileE2EEV2Context | null {
  if (!isRecord(value)) {
    return null
  }
  const transport = value.transport
  const keys =
    transport === 'relay'
      ? ['protocol', 'initiator', 'responder', 'transport', 'relayHostId']
      : ['protocol', 'initiator', 'responder', 'transport']
  if (!isExactRecord(value, keys)) {
    return null
  }
  if (
    value.protocol !== MOBILE_E2EE_V2_PROTOCOL ||
    value.initiator !== 'mobile' ||
    value.responder !== 'desktop' ||
    (transport !== 'direct' && transport !== 'relay')
  ) {
    return null
  }
  if (
    transport === 'relay' &&
    (typeof value.relayHostId !== 'string' || !BASE64URL_16_PATTERN.test(value.relayHostId))
  ) {
    return null
  }
  return value as MobileE2EEV2Context
}

function isValidCipher(value: unknown): value is MobileE2EEV2Cipher {
  return value === 'xsalsa20-poly1305' || value === 'aes-256-gcm'
}

function hasValidCiphers(value: unknown): value is readonly MobileE2EEV2Cipher[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 2 &&
    value.every(isValidCipher) &&
    new Set(value).size === value.length
  )
}

function isTextBinaryPayloadKinds(value: unknown): boolean {
  return Array.isArray(value) && value.length === 2 && value[0] === 'text' && value[1] === 'binary'
}

function hasExactCapabilities(value: unknown): value is MobileE2EEV2Hello['capabilities'] {
  if (!isRecord(value)) {
    return false
  }
  const hasCiphers = 'ciphers' in value
  const hasKex = 'kex' in value
  return (
    isExactRecord(value, [
      'framing',
      'payloadKinds',
      ...(hasCiphers ? ['ciphers'] : []),
      ...(hasKex ? ['kex'] : [])
    ]) &&
    Array.isArray(value.framing) &&
    value.framing.length === 1 &&
    value.framing[0] === 2 &&
    isTextBinaryPayloadKinds(value.payloadKinds) &&
    (!hasCiphers || hasValidCiphers(value.ciphers)) &&
    (!hasKex ||
      (Array.isArray(value.kex) &&
        value.kex.length > 0 &&
        value.kex.length <= MOBILE_E2EE_KEX.length &&
        value.kex.every((kex) => MOBILE_E2EE_KEX.includes(kex)) &&
        new Set(value.kex).size === value.kex.length))
  )
}

function hasMatchingSelection(
  capabilities: MobileE2EEV2Hello['capabilities'],
  value: unknown
): boolean {
  const hasCiphers = capabilities.ciphers !== undefined
  const hasKex = capabilities.kex !== undefined
  const preferredKex = selectMobileE2EEKex(capabilities)
  return (
    isExactRecord(value, [
      'framing',
      'payloadKinds',
      ...(hasCiphers || preferredKex === 'ee-es-v3' ? ['cipher'] : []),
      ...(hasKex ? ['kex'] : [])
    ]) &&
    value.framing === 2 &&
    isTextBinaryPayloadKinds(value.payloadKinds) &&
    (!hasKex || (preferredKex !== undefined && value.kex === preferredKex)) &&
    (preferredKex !== 'ee-es-v3' || value.cipher === 'aes-256-gcm') &&
    (!hasCiphers || (isValidCipher(value.cipher) && capabilities.ciphers!.includes(value.cipher)))
  )
}

export function selectMobileE2EEKex(
  capabilities: MobileE2EEV2Hello['capabilities'] | undefined
): MobileE2EEKex | undefined {
  if (!Array.isArray(capabilities?.kex)) {
    return undefined
  }
  if (
    capabilities.kex.includes('ee-es-v3') &&
    (!Array.isArray(capabilities.ciphers) || capabilities.ciphers.includes('aes-256-gcm'))
  ) {
    return 'ee-es-v3'
  }
  return capabilities.kex.includes('es-v2') ? 'es-v2' : undefined
}

function contextsEqual(left: MobileE2EEV2Context, right: MobileE2EEV2Context): boolean {
  return (
    left.protocol === right.protocol &&
    left.initiator === right.initiator &&
    left.responder === right.responder &&
    left.transport === right.transport &&
    left.relayHostId === right.relayHostId
  )
}

function decodeCanonicalBase64Bytes(value: unknown, length: number): Uint8Array | null {
  if (
    typeof value !== 'string' ||
    value.length !== Math.ceil(length / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) {
    return null
  }
  try {
    const binary = atob(value)
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
    return bytes.length === length && encodeBase64(bytes) === value ? bytes : null
  } catch {
    return null
  }
}

function encodeBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function isExactRecord(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (!isRecord(value)) {
    return false
  }
  const actual = Object.keys(value).sort()
  const expected = [...keys].sort()
  return actual.length === expected.length && actual.every((key, index) => key === expected[index])
}
