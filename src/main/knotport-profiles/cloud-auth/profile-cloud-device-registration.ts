import { createHash } from 'node:crypto'
import { hostname, release } from 'node:os'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import { getDesktopOwnerCommandSigner } from '../../security/owner-command-signer'

/** Sent with the code exchange so the cloud recognizes this installation when it signs in again. */
export type KnotportCloudDeviceRegistration = {
  /** Standard base64 of the raw 32-byte Ed25519 public key. */
  devicePublicKey: string
  deviceKeyAlgorithm: 'ed25519'
  /** Signature over this sign-in's PKCE challenge: only the holder of the private key can make it. */
  deviceKeyProof: string
  deviceName?: string
  devicePlatform: string
  deviceOsVersion?: string
  deviceAppVersion?: string
}

type DeviceKeySigner = Pick<
  ReturnType<typeof getDesktopOwnerCommandSigner>,
  'ensurePersisted' | 'getOrCreateDeviceSigningPublicKey' | 'signDeviceKeyProof'
>

function platformName(platform: NodeJS.Platform): string {
  if (platform === 'darwin') {
    return 'macos'
  }
  return platform === 'win32' ? 'windows' : platform
}

function osVersion(): string | undefined {
  // Electron reports the product version (15.1); Node only knows the kernel release.
  const electronVersion = (process as { getSystemVersion?: () => string }).getSystemVersion?.()
  return electronVersion?.trim() || release().trim() || undefined
}

/**
 * Null when this installation has no durable key to offer; the cloud then treats the sign-in as an
 * unknown device, which is always safe.
 */
export async function knotportCloudDeviceRegistration(
  code: { codeVerifier: string; redirectUri: string },
  signer?: DeviceKeySigner,
  canonicalHostKeyId?: string
): Promise<KnotportCloudDeviceRegistration | null> {
  // Without an installation there is no userData to keep the key in.
  if (!signer && !canonicalHostKeyId && !hasAppEnvironment()) {
    return null
  }
  try {
    const binding = {
      codeChallenge: createHash('sha256').update(code.codeVerifier).digest('base64url'),
      redirectUri: code.redirectUri
    }
    let deviceProof: { publicKey: string; proof: string }
    if (canonicalHostKeyId) {
      deviceProof = getDesktopOwnerCommandSigner().proveCanonicalDeviceKey(
        canonicalHostKeyId,
        binding
      )
    } else {
      const key = signer ?? getDesktopOwnerCommandSigner()
      // A key that is not on disk would change on restart and strand the device it registered.
      await key.ensurePersisted()
      deviceProof = {
        publicKey: key.getOrCreateDeviceSigningPublicKey(),
        proof: key.signDeviceKeyProof(binding)
      }
    }
    const deviceName = hostname()
      .trim()
      .replace(/\.local$/i, '')
    const deviceAppVersion = hasAppEnvironment() ? getAppEnvironment().getVersion() : undefined
    return {
      devicePublicKey: deviceProof.publicKey,
      deviceKeyAlgorithm: 'ed25519',
      deviceKeyProof: deviceProof.proof,
      ...(deviceName ? { deviceName } : {}),
      devicePlatform: platformName(process.platform),
      ...(osVersion() ? { deviceOsVersion: osVersion() } : {}),
      ...(deviceAppVersion ? { deviceAppVersion } : {})
    }
  } catch (error) {
    console.warn(
      '[knotport-cloud] Signing in without an installation key:',
      error instanceof Error ? error.message : 'unknown error'
    )
    return null
  }
}
