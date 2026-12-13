// Confirming this device with the account holder's own proof, when no trusted device can approve it.
import type {
  DeviceConfirmationCodeResult,
  DeviceConfirmationProof,
  DeviceProofConfirmationResult
} from '../../shared/conversations/people'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-client'
import type { SyncAuth } from './people-sync-client'

type Call = (auth: SyncAuth, method: 'POST', path: string, body?: unknown) => Promise<unknown>

const BASE = '/v1/cloud/account/security/devices'
const FALLBACK_RESEND_SECONDS = 60

// An older service has neither route; the trusted-device path is all it offers.
function routeMissing(error: KnotportCloudRequestError): boolean {
  return error.statusCode === 404 || error.statusCode === 405 || error.statusCode === 501
}

export function deviceConfirmationRoutes(call: Call) {
  return {
    /** Emails a code to the account's primary address. A 401 or 429 throws, as on every route. */
    requestDeviceConfirmationCode: async (
      auth: SyncAuth
    ): Promise<DeviceConfirmationCodeResult> => {
      try {
        const sent = await call(auth, 'POST', `${BASE}/confirm/code`, {})
        const record = typeof sent === 'object' && sent !== null ? sent : {}
        const verificationId = (record as { verificationId?: unknown }).verificationId
        const retryAfter = (record as { retryAfterSeconds?: unknown }).retryAfterSeconds
        if (typeof verificationId !== 'string' || !verificationId) {
          throw new Error('invalid_device_confirmation_challenge')
        }
        return {
          status: 'sent',
          verificationId,
          retryAfterSeconds:
            typeof retryAfter === 'number' && retryAfter > 0 ? retryAfter : FALLBACK_RESEND_SECONDS
        }
      } catch (error) {
        if (!(error instanceof KnotportCloudRequestError)) {
          throw error
        }
        if (routeMissing(error)) {
          return { status: 'unavailable' }
        }
        switch (error.errorCode) {
          case 'device_already_confirmed':
            return { status: 'already-confirmed' }
          case 'email_missing':
            return { status: 'email-missing' }
          case 'email_delivery_unavailable':
            return { status: 'email-unavailable' }
          default:
            throw error
        }
      }
    },
    confirmDeviceWithProof: async (
      auth: SyncAuth,
      proof: DeviceConfirmationProof
    ): Promise<DeviceProofConfirmationResult> => {
      try {
        await call(auth, 'POST', `${BASE}/confirm-with-proof`, {
          verificationId: proof.verificationId,
          verificationCode: proof.verificationCode,
          ...(proof.currentPassword ? { currentPassword: proof.currentPassword } : {})
        })
        return { status: 'confirmed' }
      } catch (error) {
        if (!(error instanceof KnotportCloudRequestError)) {
          throw error
        }
        if (routeMissing(error)) {
          return { status: 'unavailable' }
        }
        switch (error.errorCode) {
          case 'invalid_verification_code':
          case 'reauthentication_required':
            return { status: 'invalid-code' }
          case 'current_password_required':
            return { status: 'password-required' }
          case 'invalid_current_password':
            return { status: 'invalid-password' }
          case 'email_delivery_unavailable':
            return { status: 'email-unavailable' }
          case 'account_changed':
            return { status: 'account-changed' }
          default:
            throw error
        }
      }
    }
  }
}
