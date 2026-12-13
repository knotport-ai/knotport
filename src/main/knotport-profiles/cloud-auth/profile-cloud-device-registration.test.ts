import { createHash, generateKeyPairSync, sign, verify } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import { knotportCloudDeviceRegistration } from './profile-cloud-device-registration'

const code = {
  codeVerifier: 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  redirectUri: 'http://127.0.0.1:53682/auth/callback'
}

function signerWith(ensurePersisted: () => Promise<void>) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const signDeviceKeyProof = vi.fn((binding: { codeChallenge: string; redirectUri: string }) =>
    sign(
      null,
      Buffer.from(`knotport-device-key-proof/v1\n${binding.codeChallenge}\n${binding.redirectUri}`),
      privateKey
    ).toString('base64')
  )
  return {
    publicKey,
    signer: {
      ensurePersisted,
      getOrCreateDeviceSigningPublicKey: () =>
        publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'),
      signDeviceKeyProof
    }
  }
}

it('registers the installation key with a proof bound to this sign-in, and nothing when the key is not durable', async () => {
  const { signer, publicKey } = signerWith(() => Promise.resolve())
  const registration = await knotportCloudDeviceRegistration(code, signer)

  expect(registration).toMatchObject({
    devicePublicKey: signer.getOrCreateDeviceSigningPublicKey(),
    deviceKeyAlgorithm: 'ed25519'
  })
  // The cloud rebuilds this message from the S256 challenge it stored for the code.
  const challenge = createHash('sha256').update(code.codeVerifier).digest('base64url')
  expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  expect(
    verify(
      null,
      Buffer.from(`knotport-device-key-proof/v1\n${challenge}\n${code.redirectUri}`),
      publicKey,
      Buffer.from(registration!.deviceKeyProof, 'base64')
    )
  ).toBe(true)

  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const unsaved = signerWith(() => Promise.reject(new Error('disk full')))
  expect(await knotportCloudDeviceRegistration(code, unsaved.signer)).toBeNull()
  expect(unsaved.signer.signDeviceKeyProof).not.toHaveBeenCalled()
  warn.mockRestore()
})
