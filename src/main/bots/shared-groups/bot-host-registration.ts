import type {
  BotHostChallenge,
  BotHostEnvelope,
  BotHostOperation,
  BotHostSyncResult
} from '../../../shared/conversations/bot-host-wire'
import {
  parseBotHostReclaim,
  parseBotHostSync,
  type BotHostReclaimResult
} from '../../../shared/conversations/bot-host-wire'
import type { BotId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import type { OwnerCommandSigner } from '../../security/owner-command-signer'
import { ChatRequestError } from '../../people/chat/chat-sync-client'
import type { RegisterBotsRequest } from '../../people/chat/chat-sync-agent-run-routes'
import type { SyncAuth } from '../../people/people-sync-client'
import type { CollaborationShareScope } from '../../../shared/conversations/collaboration-wire'

import { SignedBotHostWindow } from './bot-host-window-registration'
import { createPreviewBotHostRoutes, type PreviewBotHostPayloads } from './preview-bot-host-routes'

export type BotHostRoutes = {
  requestBotHostChallenge: (
    auth: SyncAuth,
    args: { operation: BotHostOperation; host_key_id: string },
    signal?: AbortSignal
  ) => Promise<BotHostChallenge>
  applyBotHostOperation: (
    auth: SyncAuth,
    operation: BotHostOperation,
    envelope: BotHostEnvelope,
    signal?: AbortSignal
  ) => Promise<unknown>
}

type BotHostPayloads = PreviewBotHostPayloads & {
  activate: Record<string, never>
  sync: Pick<RegisterBotsRequest, 'bots' | 'removed_bot_ids'>
  deactivate: Record<string, never>
  reclaim: { bot_ids: readonly BotId[] }
  claim_legacy: NonNullable<BotHostSyncResult['legacy_claim']>
  register_collaboration_workspace: { targetId: string; label: string }
  check_collaboration_share: {
    shareId: string
    recipientAccountId: string
    targetId: string
    targetKind: 'bot' | 'workspace'
    scope: CollaborationShareScope
  }
  record_collaboration_output: {
    operationId: string
    shareId: string
    recipientAccountId: string
    targetId: string
    targetKind: 'bot' | 'workspace'
    spaceId: string
    fileId: string
    revisionId: string
  }
}

export type HostSigner = Pick<
  OwnerCommandSigner,
  'ensurePersisted' | 'getOrCreateBotHostKeyId' | 'signBotHostOperation' | 'canonicalBotHostKeyId'
>

const LEGACY_PROBE_INTERVAL_MS = 60_000

export class BotHostRegistration extends SignedBotHostWindow {
  private signedEndpointSeen = false
  private probeAfter = 0

  constructor(routes: BotHostRoutes, signer: () => HostSigner, now = Date.now) {
    super(routes, signer, now)
  }

  async sync(
    auth: SyncAuth,
    accountId: AccountId,
    request: RegisterBotsRequest,
    canActivate: boolean,
    isCurrent: () => boolean
  ): Promise<BotHostSyncResult | null> {
    if (!this.signedEndpointSeen && this.now() < this.probeAfter) {
      return null
    }
    let snapshot: BotHostSyncResult
    const payload = { bots: request.bots, removed_bot_ids: request.removed_bot_ids ?? [] }
    try {
      snapshot = parseBotHostSync(await this.send(auth, accountId, 'sync', payload, isCurrent))
    } catch (error) {
      if (!(error instanceof ChatRequestError)) {
        throw error
      }
      if (!this.signedEndpointSeen && error.statusCode === 404 && !error.errorCode) {
        this.probeAfter = this.now() + LEGACY_PROBE_INTERVAL_MS
        return null
      }
      if (
        (error.errorCode !== 'BOT_HOST_ACTIVATION_REQUIRED' &&
          error.errorCode !== 'BOT_REPRESENTATION_CHANGED') ||
        !canActivate ||
        !isCurrent()
      ) {
        throw error
      }
      await this.activate(auth, accountId, isCurrent)
      snapshot = parseBotHostSync(await this.send(auth, accountId, 'sync', payload, isCurrent))
    }
    const claim = snapshot.legacy_claim
    if (claim && claim.bot_ids.every((id) => request.bots.some((bot) => bot.bot_id === id))) {
      await this.send(auth, accountId, 'claim_legacy', claim, isCurrent)
      return parseBotHostSync(await this.send(auth, accountId, 'sync', payload, isCurrent))
    }
    return snapshot
  }

  /** Moves this account's bots here from hosts that are offline. The server refuses any live host. */
  async reclaim(
    auth: SyncAuth,
    accountId: AccountId,
    botIds: readonly BotId[],
    isCurrent: () => boolean
  ): Promise<BotHostReclaimResult> {
    return parseBotHostReclaim(
      await this.send(auth, accountId, 'reclaim', { bot_ids: botIds }, isCurrent)
    )
  }

  readonly preview = createPreviewBotHostRoutes(
    {
      enroll_new: (auth, account, payload, isCurrent) =>
        this.send(auth, account, 'enroll_new', payload, isCurrent),
      sync_enrolled: (auth, account, payload, isCurrent) =>
        this.send(auth, account, 'sync_enrolled', payload, isCurrent)
    },
    (auth, account, isCurrent) => this.activate(auth, account, isCurrent)
  )

  private async activate(
    auth: SyncAuth,
    accountId: AccountId,
    isCurrent: () => boolean
  ): Promise<void> {
    await this.send(auth, accountId, 'activate', {}, isCurrent)
  }
  async deactivate(auth: SyncAuth, accountId: AccountId, knownPreviewHost = false): Promise<void> {
    if (this.signedEndpointSeen || knownPreviewHost) {
      await this.send(auth, accountId, 'deactivate', {}, () => true)
    }
  }

  async registerCollaborationWorkspace(
    auth: SyncAuth,
    accountId: AccountId,
    payload: BotHostPayloads['register_collaboration_workspace'],
    isCurrent: () => boolean
  ): Promise<void> {
    await this.send(auth, accountId, 'register_collaboration_workspace', payload, isCurrent)
  }

  async checkCollaborationShare(
    auth: SyncAuth,
    accountId: AccountId,
    payload: BotHostPayloads['check_collaboration_share'],
    isCurrent: () => boolean
  ): Promise<unknown> {
    return await this.send(auth, accountId, 'check_collaboration_share', payload, isCurrent)
  }

  async recordCollaborationOutput(
    auth: SyncAuth,
    accountId: AccountId,
    payload: BotHostPayloads['record_collaboration_output'],
    isCurrent: () => boolean
  ): Promise<void> {
    await this.send(auth, accountId, 'record_collaboration_output', payload, isCurrent)
  }

  private async send<Operation extends keyof BotHostPayloads>(
    auth: SyncAuth,
    accountId: AccountId,
    operation: Operation,
    payload: BotHostPayloads[Operation],
    isCurrent: () => boolean
  ): Promise<unknown> {
    const signer = this.signer()
    await signer.ensurePersisted()
    const hostKeyId = signer.getOrCreateBotHostKeyId()
    const challenge = await this.routes
      .requestBotHostChallenge(auth, { operation, host_key_id: hostKeyId })
      .catch((error: unknown) => {
        if (
          operation === 'sync' &&
          error instanceof ChatRequestError &&
          error.statusCode === 403 &&
          error.errorCode === 'BOT_HOST_MISMATCH'
        ) {
          // A challenge refusal means the current cloud sign-in cannot prove this installation
          // key. A fresh verified sign-in can bind it, including after local key recovery.
          throw new ChatRequestError(403, 'BOT_HOST_SIGN_IN_REQUIRED', null, false, null)
        }
        throw error
      })
    this.signedEndpointSeen = true
    if (!this.matchesChallenge(challenge, auth, accountId, hostKeyId)) {
      throw new Error('The bot host challenge does not match this installation or cloud session')
    }
    if (!isCurrent()) {
      throw new Error('The Knotport account changed during bot host registration')
    }
    return this.routes.applyBotHostOperation(
      auth,
      operation,
      signer.signBotHostOperation(operation, challenge, JSON.stringify(payload))
    )
  }
}
