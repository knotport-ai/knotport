import { it, expect } from 'vitest'
import {
  OWNER_COMMAND_SIGNATURE_VERSION,
  buildOwnerCommandCanonicalPayload,
  signOwnerCommandEnvelope
} from './owner-command-crypto'
import { OwnerCommandVerifier } from './owner-command-verifier'
it('matches cross-platform Node/Rust/Swift CryptoKit golden test vectors byte-for-byte', () => {
  const seedHex = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60'
  const expectedPubHex = 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a'
  const expectedPubB64 = '11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo='
  const expectedPayloadSha256 = 'd5de671410e36f11591b79787384283c78854be50e6a5df56f1c535718c78dbf'
  const expectedNodeSigHex =
    'a177ff765f1e00593389bd3823381600ee189f9a9467cef8ca842dbfd4af89b1f494bd30f80c214d276c198f360a5a62cd9857e1fa2dee7b1971e2f72e01e301'
  const verifiedSwiftCryptoKitSigHex =
    'ae41702e4a6476ff5c3b8f82054987b029389bbdb804fd44c24533eb5b96726e7a1ee58844432ab4259bf647ede944d404f9175a6155952640dfce33a0a09407'

  const input = {
    accountId: 'acct_owner_golden_01',
    signerDeviceId: 'dev_iphone_golden_01',
    conversationId: '33333333-3333-4333-8333-333333333333',
    botId: 'bot_alpha_golden',
    signedAtUnixSecs: 1_750_000_000,
    nonce: '0123456789abcdef0123456789abcdef',
    canonicalPayload: '@bot_alpha_golden deploy release 1.4.214'
  }

  const { canonicalBytes, payloadSha256 } = buildOwnerCommandCanonicalPayload(input)
  expect(payloadSha256).toBe(expectedPayloadSha256)
  expect(canonicalBytes.toString('utf8')).toBe(
    [
      OWNER_COMMAND_SIGNATURE_VERSION,
      'acct_owner_golden_01',
      'dev_iphone_golden_01',
      '33333333-3333-4333-8333-333333333333',
      'bot_alpha_golden',
      '1750000000',
      '0123456789abcdef0123456789abcdef',
      expectedPayloadSha256
    ].join('\0')
  )

  const envelope = signOwnerCommandEnvelope(input, seedHex)
  expect(envelope.signature).toBe(expectedNodeSigHex)

  // Verify deterministic Node/Rust golden signature AND Swift CryptoKit hedged signature.
  const verifier = new OwnerCommandVerifier({
    nowUnixSecs: () => 1_750_000_005,
    initialPinnedKeys: { dev_iphone_golden_01: expectedPubB64 }
  })
  expect(verifier.verifyEnvelope(envelope)).toMatchObject({
    ok: true,
    verified: true,
    signerDeviceId: 'dev_iphone_golden_01',
    payloadSha256: expectedPayloadSha256
  })

  const swiftVerifier = new OwnerCommandVerifier({
    nowUnixSecs: () => 1_750_000_005,
    initialPinnedKeys: { dev_iphone_golden_01: expectedPubHex }
  })
  expect(
    swiftVerifier.verifyEnvelope({
      ...input,
      version: OWNER_COMMAND_SIGNATURE_VERSION,
      payloadSha256: expectedPayloadSha256,
      signature: verifiedSwiftCryptoKitSigHex
    })
  ).toMatchObject({
    ok: true,
    verified: true,
    signerDeviceId: 'dev_iphone_golden_01'
  })
})
