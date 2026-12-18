import { z } from 'zod'
import {
  DEVICE_CONFIRMATION_RESEND_SECONDS,
  type DeviceConfirmationCodeResult,
  type DeviceConfirmationProof,
  type DeviceProofConfirmationResult
} from '../../shared/conversations/people'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-client'
import type { SyncAuth } from './people-sync-client'

type Call = (auth: SyncAuth, method: 'POST', path: string, body?: unknown) => Promise<unknown>

const BASE = '/v1/cloud/account/security/devices'
const ChallengeWire = lazyZodSchema(() =>
  z.object({
    verificationId: z
      .string()
      .min(1)
      .max(256)
      .refine((id) => id.trim() === id),
    expiresAt: z.iso.datetime({ offset: true }),
    retryAfterSeconds: z.unknown().optional()
  })
)
const ConfirmationWire = lazyZodSchema(() =>
  z.object({
    deviceId: z.string().trim().min(1),
    authorizationState: z.literal('confirmed'),
    confirmedAt: z.iso.datetime({ offset: true }).nullable()
  })
)

// An older service has neither route; the trusted-device path is all it offers.
function routeMissing(error: KnotportCloudRequestError): boolean {
  return error.statusCode === 404 || error.statusCode === 405 || error.statusCode === 501
}

export function deviceConfirmationRoutes(call: Call) {
  return {
    /** Requests email delivery to the account's primary address. A 401 or 429 throws. */
    requestDeviceConfirmationCode: async (
      auth: SyncAuth
    ): Promise<DeviceConfirmationCodeResult> => {
      try {
        const parsed = ChallengeWire.safeParse(await call(auth, 'POST', `${BASE}/confirm/code`, {}))
        if (!parsed.success) {
          return { status: 'invalid-response' }
        }
        const { verificationId, expiresAt, retryAfterSeconds } = parsed.data
        const expiresAtMs = Date.parse(expiresAt)
        if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
          return { status: 'invalid-response' }
        }
        return {
          status: 'accepted',
          verificationId,
          expiresAt: expiresAtMs,
          retryAfterSeconds:
            typeof retryAfterSeconds === 'number' &&
            Number.isSafeInteger(retryAfterSeconds) &&
            retryAfterSeconds > 0
              ? retryAfterSeconds
              : DEVICE_CONFIRMATION_RESEND_SECONDS
        }
      } catch (error) {
        if (!(error instanceof KnotportCloudRequestError) || error.statusCode === 429) {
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
          case 'verification_challenge_superseded':
            return { status: 'superseded' }
          case undefined:
            break
        }
        throw error
      }
    },
    confirmDeviceWithProof: async (
      auth: SyncAuth,
      proof: DeviceConfirmationProof
    ): Promise<DeviceProofConfirmationResult> => {
      try {
        const result = await call(auth, 'POST', `${BASE}/confirm-with-proof`, {
          verificationId: proof.verificationId,
          verificationCode: proof.verificationCode,
          ...(proof.currentPassword ? { currentPassword: proof.currentPassword } : {})
        })
        if (!ConfirmationWire.safeParse(result).success) {
          return { status: 'invalid-response' }
        }
        return { status: 'confirmed' }
      } catch (error) {
        if (!(error instanceof KnotportCloudRequestError) || error.statusCode === 429) {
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
          case undefined:
            break
        }
        throw error
      }
    }
  }
}
