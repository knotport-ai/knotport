import type { MobileE2EEV2Context, MobileE2EEV2Handshake } from './mobile-e2ee-v2-contract'

export const MOBILE_E2EE_V2_TRANSCRIPT_DOMAIN = 'knotport-mobile-e2ee/v2/transcript'

export function encodeMobileE2EEV2Transcript(handshake: MobileE2EEV2Handshake): Uint8Array {
  const { hello, ready } = handshake
  const contextFields = (
    prefix: 'mobile-to-desktop' | 'desktop-to-mobile',
    ctx: MobileE2EEV2Context
  ): [string, Uint8Array][] => [
    [`${prefix}.context.protocol`, utf8(ctx.protocol)],
    [`${prefix}.context.initiator`, utf8(ctx.initiator)],
    [`${prefix}.context.responder`, utf8(ctx.responder)],
    [`${prefix}.context.transport`, utf8(ctx.transport)],
    [`${prefix}.context.relay-host-id`, utf8(ctx.relayHostId ?? '')]
  ]
  const fields: [string, Uint8Array][] = [
    [
      'domain',
      utf8(
        handshake.desktopEphemeralPublicKey
          ? 'knotport-mobile-e2ee/v3/transcript'
          : MOBILE_E2EE_V2_TRANSCRIPT_DOMAIN
      )
    ],
    ['mobile-to-desktop.type', utf8(hello.type)],
    ['mobile-to-desktop.version', uint32(hello.v)],
    ['mobile-to-desktop.client-public-key', handshake.clientPublicKey],
    ['mobile-to-desktop.client-nonce', handshake.clientNonce],
    ['mobile-to-desktop.capabilities.framing', encodeNumberList(hello.capabilities.framing)],
    [
      'mobile-to-desktop.capabilities.payload-kinds',
      encodeStringList(hello.capabilities.payloadKinds)
    ]
  ]
  if (hello.capabilities.ciphers) {
    fields.push([
      'mobile-to-desktop.capabilities.ciphers',
      encodeStringList(hello.capabilities.ciphers)
    ])
  }
  if (hello.capabilities.kex) {
    fields.push(['mobile-to-desktop.capabilities.kex', encodeStringList(hello.capabilities.kex)])
  }
  fields.push(
    ...contextFields('mobile-to-desktop', hello.context),
    ['desktop-to-mobile.type', utf8(ready.type)],
    ['desktop-to-mobile.version', uint32(ready.v)],
    ['desktop-to-mobile.desktop-public-key', handshake.desktopPublicKey],
    ['desktop-to-mobile.client-nonce-echo', handshake.clientNonce],
    ['desktop-to-mobile.desktop-nonce', handshake.desktopNonce],
    ['desktop-to-mobile.selection.framing', uint32(ready.selection.framing)],
    ['desktop-to-mobile.selection.payload-kinds', encodeStringList(ready.selection.payloadKinds)]
  )
  if (ready.selection.cipher) {
    fields.push(['desktop-to-mobile.selection.cipher', utf8(ready.selection.cipher)])
  }
  if (ready.selection.kex) {
    fields.push(['desktop-to-mobile.selection.kex', utf8(ready.selection.kex)])
  }
  if (handshake.desktopEphemeralPublicKey) {
    fields.push([
      'desktop-to-mobile.desktop-ephemeral-public-key',
      handshake.desktopEphemeralPublicKey
    ])
  }
  fields.push(...contextFields('desktop-to-mobile', ready.context))
  return concatBytes(
    fields.map(([name, value]) =>
      concatBytes([uint32(utf8(name).length), utf8(name), uint32(value.length), value])
    )
  )
}

function encodeNumberList(values: readonly number[]): Uint8Array {
  return concatBytes([uint32(values.length), ...values.map(uint32)])
}

function encodeStringList(values: readonly string[]): Uint8Array {
  return concatBytes([
    uint32(values.length),
    ...values.map((value) => {
      const bytes = utf8(value)
      return concatBytes([uint32(bytes.length), bytes])
    })
  ])
}

function uint32(value: number): Uint8Array {
  const bytes = new Uint8Array(4)
  new DataView(bytes.buffer).setUint32(0, value, false)
  return bytes
}

const TEXT_ENCODER = new TextEncoder()
const utf8 = (value: string): Uint8Array => TEXT_ENCODER.encode(value)

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}
