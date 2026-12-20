import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { BotIdSchema, UuidStringSchema } from './chat-view'
import { RegisteredBotSnapshotWire } from './group-wire'
import { AccountIdSchema } from './people'

export type BotHostOperation =
  | 'activate'
  | 'sync'
  | 'deactivate'
  | 'claim_legacy'
  | 'prepare_switch'
  | 'attach'
  | 'detach'
  | 'enroll_new'
  | 'sync_enrolled'
  | 'register_collaboration_workspace'
  | 'check_collaboration_share'
  | 'record_collaboration_output'

export type BotDirectoryBlock = 'account' | 'host' | 'sign-in'
export type PreviewBotDirectoryInspection = {
  sameHostIds: readonly z.infer<typeof BotIdSchema>[]
  accountHostedBots: readonly { botId: z.infer<typeof BotIdSchema>; displayName: string }[]
}
export type BotDirectorySyncState = 'idle' | 'syncing' | 'ready' | 'failed'
export type BotDirectoryFailure =
  | 'network'
  | 'auth'
  | 'host_mismatch'
  | 'activation_required'
  | 'signing_key_unavailable'
  | 'server_error'
  | 'sync_disabled'
  | 'unknown'

export type BotDirectoryView = {
  syncState: BotDirectorySyncState
  failure: BotDirectoryFailure | null
  /**
   * Epoch milliseconds of the next automatic registration attempt after a failure, or `null` when
   * none is scheduled. The main process owns recovery: a renderer never retries on its own.
   */
  retryAt: number | null
  registeredLocalIds: readonly z.infer<typeof BotIdSchema>[]
  off: boolean
  blockedBy: BotDirectoryBlock | null
  previewEnrollment?: {
    admittedIds: readonly z.infer<typeof BotIdSchema>[]
    localIds: readonly z.infer<typeof BotIdSchema>[]
    retiredIds: readonly z.infer<typeof BotIdSchema>[]
    removableIds: readonly z.infer<typeof BotIdSchema>[]
    refusedIds?: readonly z.infer<typeof BotIdSchema>[]
    inspection?: PreviewBotDirectoryInspection
  }
}

const keyFingerprint = /^[A-Za-z0-9_-]{43}$/

const BotHostChallengeWire = lazyZodSchema(() =>
  z.object({
    challenge_id: UuidStringSchema,
    nonce: z.string().regex(keyFingerprint),
    audience: z.string().url(),
    host_key_id: z.string().regex(keyFingerprint),
    account_id: AccountIdSchema,
    device_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
    representation_epoch: z.string().regex(/^(0|[1-9][0-9]{0,19})$/),
    expires_at: z.iso.datetime({ offset: true })
  })
)

const BotHostSyncWire = lazyZodSchema(() =>
  z.object({
    bots: z.array(RegisteredBotSnapshotWire),
    refused_bot_ids: z.array(BotIdSchema),
    legacy_claim: z
      .object({ receipt_id: UuidStringSchema, bot_ids: z.array(BotIdSchema).min(1) })
      .nullable()
      .optional()
  })
)

export type BotHostChallenge = z.infer<typeof BotHostChallengeWire>
export type BotHostSyncResult = z.infer<typeof BotHostSyncWire>

export type BotHostEnvelope = {
  challenge_id: string
  payload: string
  signature: string
}

export const parseBotHostChallenge = (value: unknown): BotHostChallenge =>
  BotHostChallengeWire.parse(value)
export const parseBotHostSync = (value: unknown): BotHostSyncResult => BotHostSyncWire.parse(value)

const BotHostWindowConfirmationWire = lazyZodSchema(() =>
  z.strictObject({
    account_id: AccountIdSchema,
    device_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
    app_sign_in_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
    host_key_id: z.string().regex(keyFingerprint),
    representation_epoch: z.string().regex(/^[1-9][0-9]{0,19}$/),
    expires_at: z.iso.datetime({ offset: true })
  })
)

export const parseBotHostWindowConfirmation = (value: unknown) =>
  BotHostWindowConfirmationWire.parse(value)

const BotHostWindowAttachmentWire = lazyZodSchema(() =>
  z.object({
    device_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,128}$/),
    representation_epoch: z.string().regex(/^[1-9][0-9]{0,19}$/)
  })
)

export const parseBotHostWindowAttachment = (value: unknown) =>
  BotHostWindowAttachmentWire.parse(value)

const BotHostSwitchGrantWire = lazyZodSchema(() =>
  z.object({
    switch_grant_id: UuidStringSchema,
    expires_at: z.iso.datetime({ offset: true })
  })
)

export const parseBotHostSwitchGrant = (value: unknown) => BotHostSwitchGrantWire.parse(value)

const BotHostEnrollmentWire = lazyZodSchema(() =>
  z.object({
    bot: RegisteredBotSnapshotWire,
    enrollment_id: UuidStringSchema,
    created: z.boolean()
  })
)

const BotHostEnrolledSyncWire = lazyZodSchema(() =>
  z.object({ bot_id: BotIdSchema, enrollment_id: UuidStringSchema, retired: z.boolean() })
)

export const parseBotHostEnrollment = (value: unknown) => BotHostEnrollmentWire.parse(value)
export const parseBotHostEnrolledSync = (value: unknown) => BotHostEnrolledSyncWire.parse(value)

const BotHostInspectionWire = lazyZodSchema(() =>
  z.object({
    bots: z.array(
      z.object({
        bot_id: BotIdSchema,
        status: z.enum(['same_host', 'enrolled', 'account_hosted', 'unavailable']),
        bot: RegisteredBotSnapshotWire.nullish()
      })
    )
  })
)

export const parseBotHostInspection = (value: unknown) => BotHostInspectionWire.parse(value)
