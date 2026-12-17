// Auto-signing and legacy-device fallback for outgoing `owner_command_signature` envelopes.
import { hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type { BotId, ConversationId } from '../../../shared/conversations/chat-view'
import type { WireOwnerCommandSignature } from '../../security/owner-command-crypto'
import {
  desktopOwnerCommandSigner,
  extractAccountIdFromJwt,
  type OwnerCommandSigner
} from '../../security/owner-command-signer'
import type { SyncAuth } from '../people-sync-client'
import { getActivePeopleService } from './chat-service-slot'

export type AutoOwnerCommandSignerOptions = {
  ownerCommandSigner?:
    | (Pick<OwnerCommandSigner, 'signOwnerCommand'> &
        Partial<Pick<OwnerCommandSigner, 'ensurePersisted'>>)
    | null
  getAccountId?: (auth: SyncAuth) => string | null
  getSignerDeviceId?: () => string | null
  requireSignatureForBot?: (botId: BotId) => boolean
}

export type AttachedAutoSignature = {
  accountId: string
  signerDeviceId: string
  wire: WireOwnerCommandSignature
}

type RequestErrorLike = {
  statusCode: number
  errorCode?: string
  serverMessage: string | null
}

const MAX_REJECTED_AUTO_SIGNERS = 64

const RETRYABLE_AUTO_SIGNER_ERROR_CODES = new Set([
  'COMMAND_SIGNER_UNAUTHORIZED',
  'COMMAND_SIGNER_KEY_MISMATCH',
  'COMMAND_SIGNER_NOT_CONFIRMED',
  'COMMAND_SIGNER_REVOKED',
  'INVALID_COMMAND_SIGNATURE',
  'COMMAND_PAYLOAD_MISMATCH'
])

const SIGNATURE_FIELD_422_PATTERN =
  /owner_command_signature|ownerCommandSignature|signed_payload|signedPayload|signed_at|signedAt|signer_device_id|signerDeviceId|signer_ed25519_pub|signerEd25519Pub/i

export function shouldRetryWithoutAutoSignature(error: RequestErrorLike | null): boolean {
  if (!error) {
    return false
  }
  const code = error.errorCode?.trim().toUpperCase()
  if (code === 'OWNER_COMMAND_SIGNATURE_REQUIRED') {
    return false
  }
  if (code && RETRYABLE_AUTO_SIGNER_ERROR_CODES.has(code)) {
    return true
  }
  if (error.statusCode === 422) {
    return (
      (error.serverMessage !== null && SIGNATURE_FIELD_422_PATTERN.test(error.serverMessage)) ||
      (!code && error.serverMessage === null)
    )
  }
  return false
}

export function createAutoOwnerCommandSigner(options?: AutoOwnerCommandSignerOptions) {
  const signer =
    options?.ownerCommandSigner !== undefined
      ? options.ownerCommandSigner
      : hasAppEnvironment()
        ? desktopOwnerCommandSigner
        : null
  const rejectedAutoSigners = new Set<string>()
  let trackedAccountId: string | null = null

  const syncTrackedAccount = (accountId: string): void => {
    if (trackedAccountId !== accountId) {
      trackedAccountId = accountId
      rejectedAutoSigners.clear()
    }
  }

  const signerKey = (accountId: string, signerDeviceId: string): string =>
    `${accountId}\0${signerDeviceId}`

  const markRejected = (accountId: string, signerDeviceId: string): void => {
    syncTrackedAccount(accountId)
    if (rejectedAutoSigners.size >= MAX_REJECTED_AUTO_SIGNERS) {
      rejectedAutoSigners.clear()
    }
    rejectedAutoSigners.add(signerKey(accountId, signerDeviceId))
  }

  const signForBot = async (
    auth: SyncAuth,
    conversationId: ConversationId,
    botId: BotId,
    promptOrPayload: string
  ): Promise<AttachedAutoSignature | null> => {
    const accountId =
      signer &&
      (options?.getAccountId?.(auth)?.trim() ||
        getActivePeopleService()?.currentAccount() ||
        extractAccountIdFromJwt(auth.accessToken))
    if (!signer || !accountId) {
      return null
    }
    syncTrackedAccount(accountId)
    let explicitDeviceId: string | undefined
    if (typeof options?.getSignerDeviceId === 'function') {
      const resolvedDeviceId = options.getSignerDeviceId()?.trim() || ''
      if (!resolvedDeviceId) {
        return null
      }
      if (rejectedAutoSigners.has(signerKey(accountId, resolvedDeviceId))) {
        return null
      }
      explicitDeviceId = resolvedDeviceId
    }
    try {
      await signer.ensurePersisted?.()
      const signed = signer.signOwnerCommand({
        accountId,
        signerDeviceId: explicitDeviceId,
        conversationId,
        botId,
        promptOrPayload
      })
      if (rejectedAutoSigners.has(signerKey(accountId, signed.wire.signer_device_id))) {
        return null
      }
      return {
        accountId,
        signerDeviceId: signed.wire.signer_device_id,
        wire: signed.wire
      }
    } catch {
      return null
    }
  }

  const runWithFallback = async <T>(args: {
    body: Record<string, unknown>
    autoSigned: AttachedAutoSignature | null
    asRequestError: (error: unknown) => RequestErrorLike | null
    send: (payload: Record<string, unknown>) => Promise<T>
  }): Promise<T> => {
    try {
      return await args.send(args.body)
    } catch (error) {
      const requestError = args.asRequestError(error)
      if (!args.autoSigned || !shouldRetryWithoutAutoSignature(requestError)) {
        throw error
      }
      markRejected(args.autoSigned.accountId, args.autoSigned.signerDeviceId)
      console.warn(
        '[security:owner-command-signer] Retrying without auto-attached owner_command_signature:',
        {
          statusCode: requestError?.statusCode ?? null,
          errorCode: requestError?.errorCode ?? null,
          signerDeviceId: args.autoSigned.signerDeviceId
        }
      )
      const unsignedBody = { ...args.body }
      delete unsignedBody.owner_command_signature
      delete unsignedBody.owner_command_signatures
      return await args.send(unsignedBody)
    }
  }

  return { signForBot, runWithFallback }
}
