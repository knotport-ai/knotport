import { hkdfSync } from 'node:crypto'
import nacl from 'tweetnacl'
import { gatewayAlertProofBytes } from '../../../shared/gateway/gateway-alert-proof'
import type {
  GatewayAlertIntent,
  GatewaySignedAlert
} from '../../../shared/gateway/gateway-network-v1'

export function gatewayAlertSigner(hostSecret: Uint8Array) {
  const seed = hkdfSync('sha256', hostSecret, '', 'knotport-gateway-alert-signing/v1', 32)
  const pair = nacl.sign.keyPair.fromSeed(new Uint8Array(seed))
  const signingKey = Buffer.from(pair.publicKey).toString('base64')
  return {
    signingKey,
    signBytes(bytes: Uint8Array): string {
      return Buffer.from(nacl.sign.detached(bytes, pair.secretKey)).toString('base64')
    },
    sign(intent: GatewayAlertIntent): GatewaySignedAlert {
      const bytes = gatewayAlertProofBytes(intent)
      return {
        intent,
        signingKey,
        signature: Buffer.from(nacl.sign.detached(bytes, pair.secretKey)).toString('base64')
      }
    }
  }
}
