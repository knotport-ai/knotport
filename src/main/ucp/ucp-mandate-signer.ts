// The owner's `kp-ucp-mandate/v1` approval signature. The confirmed device of the signed-in
// session signs ASCII `kp-ucp-mandate/v1`, one NUL and the canonical JSON of the decision with its
// own installation Ed25519 key, the key it registered at sign-in, so the server can check it.
import { randomUUID } from 'node:crypto'
import {
  rfc3339Seconds,
  ucpMandateMessage,
  type UcpMandatePayload
} from '../../shared/network/network-terms'

/** The device that approves: its server-side ID and a signer over the mandate message. */
export type MandateDevice = {
  deviceId: string
  sign: (message: Uint8Array) => string
}

export class MandateDeviceUnavailableError extends Error {
  readonly code = 'confirmed_device_required'
  constructor() {
    super(
      'Approving needs this computer to be a confirmed device of your account. Sign in again on this computer, then approve.'
    )
    this.name = 'MandateDeviceUnavailableError'
  }
}

export type MandateSignatureFields = {
  owner_mandate_signature: string
  device_id: string
  signed_at: string
  nonce: string
}

export type MandateSubject = {
  negotiationId: string
  resourceId: string
  manifestDigest: string
  /** The digest of the terms in force after any narrowing, not the one sent for CAS. */
  finalTermsSha256: string
  granteeAccountId: string
}

export function buildMandatePayload(
  subject: MandateSubject,
  device: { deviceId: string },
  at: Date,
  nonce: string
): UcpMandatePayload {
  return {
    negotiation_id: subject.negotiationId,
    resource_id: subject.resourceId,
    manifest_digest: subject.manifestDigest,
    terms_sha256: subject.finalTermsSha256,
    grantee_account_id: subject.granteeAccountId,
    decision: 'approve',
    device_id: device.deviceId,
    signed_at: rfc3339Seconds(at),
    nonce
  }
}

/** Signs one approval with a fresh nonce; the server refuses a nonce it has seen. */
export function signUcpMandate(
  subject: MandateSubject,
  device: MandateDevice,
  options: { now?: Date; nonce?: string } = {}
): MandateSignatureFields {
  const payload = buildMandatePayload(
    subject,
    device,
    options.now ?? new Date(),
    options.nonce ?? randomUUID()
  )
  return {
    owner_mandate_signature: device.sign(ucpMandateMessage(payload)),
    device_id: payload.device_id,
    signed_at: payload.signed_at,
    nonce: payload.nonce
  }
}
