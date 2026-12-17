import { getDesktopOwnerCommandSigner } from '../security/owner-command-signer'
import type { NearbySignedPayload } from '../../shared/conversations/nearby-people-proof'

export async function nearbyDeviceSigner() {
  const signer = getDesktopOwnerCommandSigner()
  await signer.ensurePersisted()
  return {
    publicKey: Buffer.from(signer.getOrCreateDeviceSigningPublicKey(), 'base64').toString(
      'base64url'
    ),
    sign: (payload: NearbySignedPayload) => signer.signNearbyProof(payload)
  }
}
