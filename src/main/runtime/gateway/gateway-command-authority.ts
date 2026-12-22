import { createHash, randomUUID } from 'node:crypto'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import {
  GATEWAY_SCHEMA_VERSION,
  GatewayCommandSchema,
  type GatewayActor,
  type GatewayAttention,
  type GatewayCommand,
  type GatewayCommandReceipt,
  type GatewayDecisionResolution,
  type GatewaySnapshot
} from '../../../shared/gateway/gateway-v1'
import type {
  GatewayClaimResult,
  GatewayCommandClaim,
  GatewayCommandFinish,
  GatewayStartedTask
} from './gateway-command-ledger'
import { gatewayOperationId } from './gateway-operation-id'
import { isDecisionCommand, refusesDismissal } from './gateway-decision-command'

export type GatewayCommandPrincipal = {
  id: string
  actor: GatewayActor
  channel: 'desktop' | 'pairedDevice'
  publishReceipt?: boolean
  // Supplied by the local transport. Revocation has to be checked again on release.
  isCurrentOwner: () => boolean
}
export type GatewayDecision = Extract<GatewayAttention, { kind: 'decision' }>
type EffectResult =
  | {
      status: 'applied'
      resourceId: string
      workerApproval?: GatewayCommandReceipt['workerApproval']
      startedTask?: GatewayStartedTask
    }
  | { status: 'conflict'; resolution?: GatewayDecisionResolution }
  | { status: 'refused' | 'expired' }
export type GatewayCommandEffect = (
  command: Exclude<GatewayCommand, { type: 'cancelPendingCommand' }>,
  context: {
    actor: GatewayActor
    channel: GatewayCommandPrincipal['channel']
    decision?: GatewayDecision
    operationId: string
    admittedAt?: number
    admit: () => 'refused' | 'expired' | undefined
  }
) => Promise<EffectResult>

type AuthorityOptions = {
  claim: (input: GatewayCommandClaim) => Promise<GatewayClaimResult>
  finish: (input: GatewayCommandFinish) => Promise<GatewayCommandReceipt>
  resolution: (id: string) => Promise<GatewayDecisionResolution | undefined>
  snapshot: () => Promise<GatewaySnapshot>
  refresh: () => Promise<void>
  apply: GatewayCommandEffect
  recover?: (
    command: GatewayCommand,
    receipt: GatewayCommandReceipt,
    operationId: string
  ) => Promise<{ receipt: GatewayCommandReceipt; startedTask?: GatewayStartedTask } | undefined>
  isServing?: () => boolean
  now?: () => number
}

export class GatewayCommandAuthority {
  private readonly instance = randomUUID()
  private readonly operations = new Map<string, Promise<void>>()
  private readonly decisions = new Map<string, Promise<void>>()

  constructor(private readonly options: AuthorityOptions) {}

  submit(
    raw: GatewayCommand,
    principal: GatewayCommandPrincipal,
    delivery: 'apply' | 'hold' = 'apply'
  ): Promise<GatewayCommandReceipt> {
    const command = GatewayCommandSchema.parse(raw)
    const run = () => this.admit(command, principal, delivery)
    const key = JSON.stringify([principal.id, command.clientOperationKey])
    return runKeyedSerializedOperation(this.operations, key, () =>
      isDecisionCommand(command) && delivery === 'apply'
        ? runKeyedSerializedOperation(this.decisions, command.attentionId, run)
        : run()
    )
  }

  private async admit(
    command: GatewayCommand,
    principal: GatewayCommandPrincipal,
    delivery: 'apply' | 'hold'
  ): Promise<GatewayCommandReceipt> {
    const { options } = this
    const { clientOperationKey, targetGatewayId, authorityEpoch, expiresAt } = command
    const key = {
      principalId: principal.id,
      clientOperationKey,
      authorityInstance: this.instance,
      publishReceipt: principal.publishReceipt
    }
    const receipt: GatewayCommandReceipt = {
      schemaVersion: GATEWAY_SCHEMA_VERSION,
      clientOperationKey,
      targetGatewayId,
      authorityEpoch,
      expiresAt,
      actor: principal.actor,
      status: 'refused'
    }
    const isOwner = () => (options.isServing?.() ?? true) && principal.isCurrentOwner()
    const check = () => {
      if (!isOwner()) {
        return 'refused' as const
      }
      if ((options.now ?? Date.now)() >= expiresAt) {
        return 'expired' as const
      }
      return undefined
    }
    if (!isOwner()) {
      return receipt
    }
    const snapshot = await options.snapshot()
    if (!isOwner()) {
      return receipt
    }
    const status =
      check() ??
      (snapshot.cursor.sourceGatewayId !== targetGatewayId ||
      snapshot.authorityEpoch !== authorityEpoch
        ? 'conflict'
        : delivery === 'hold' && command.type !== 'cancelPendingCommand'
          ? 'pending'
          : 'accepted')
    const fingerprint = createHash('sha256').update(JSON.stringify(command)).digest('hex')
    // An interrupted answer must look up the journal that received it, even after /clear.
    const target =
      command.type === 'answerDecision'
        ? snapshot.records.find(
            (record) =>
              record.kind === 'attention' &&
              record.attention.id === command.attentionId &&
              record.revision === command.expectedRevision
          )
        : undefined
    const chat =
      target?.kind === 'attention' && target.attention.kind === 'decision'
        ? target.attention.target
        : undefined
    const claim = await options.claim({
      ...key,
      fingerprint,
      receipt: {
        ...receipt,
        status,
        ...(status === 'accepted' && chat?.kind === 'chat'
          ? { deliverySessionId: chat.sessionId }
          : {}),
        ...(status === 'accepted' ? { admittedAt: (options.now ?? Date.now)() } : {})
      }
    })
    if (!claim.acquired) {
      if (isOwner() && claim.receipt.status === 'outcomeUnknown' && options.recover) {
        const recovered = await options
          .recover(
            command,
            claim.receipt,
            gatewayOperationId(targetGatewayId, principal.id, clientOperationKey)
          )
          .catch(() => undefined)
        if (recovered && isOwner()) {
          return options.finish({
            ...key,
            ...recovered,
            type: command.type,
            recovered: true,
            settledAt: (options.now ?? Date.now)(),
            ...(command.type === 'answerDecision' ? { decisionId: command.attentionId } : {})
          })
        }
      }
      return isOwner() ? claim.receipt : receipt
    }
    const base = claim.receipt
    const appliedFacts: { decisionId?: string; startedTask?: GatewayStartedTask } = {}
    let final: GatewayCommandReceipt
    try {
      final = await this.execute(command, base, check, appliedFacts, principal)
    } catch {
      final = { ...base, status: 'outcomeUnknown' }
    }
    const result = await options.finish({
      ...key,
      type: command.type,
      receipt: final,
      settledAt: (options.now ?? Date.now)(),
      ...appliedFacts,
      ...(command.type === 'cancelPendingCommand'
        ? { pendingOperationKey: command.pendingOperationKey }
        : {})
    })
    if (result.status === 'applied') {
      void options.refresh().catch(() => {})
    }
    return result
  }

  private async execute(
    command: GatewayCommand,
    base: GatewayCommandReceipt,
    admit: () => 'refused' | 'expired' | undefined,
    appliedFacts: { decisionId?: string; startedTask?: GatewayStartedTask },
    principal: GatewayCommandPrincipal
  ): Promise<GatewayCommandReceipt> {
    const blocked = admit()
    if (blocked) {
      return { ...base, status: blocked }
    }
    if (command.type === 'cancelPendingCommand') {
      return { ...base, status: 'applied', resourceId: command.pendingOperationKey }
    }
    let decision: GatewayDecision | undefined
    const decisionExpired = () =>
      decision?.expiresAt !== undefined && (this.options.now ?? Date.now)() >= decision.expiresAt
    if (isDecisionCommand(command)) {
      await this.options.refresh()
      const snapshot = await this.options.snapshot()
      if (
        snapshot.cursor.sourceGatewayId !== base.targetGatewayId ||
        snapshot.authorityEpoch !== base.authorityEpoch
      ) {
        return { ...base, status: 'conflict' }
      }
      const current = snapshot.records.find(
        (record) => record.kind === 'attention' && record.attention.id === command.attentionId
      )
      decision =
        current?.kind === 'attention' && current.attention.kind === 'decision'
          ? current.attention
          : undefined
      if (refusesDismissal(command, decision)) {
        return { ...base, status: 'refused' }
      }
      const resolution =
        (await this.options.resolution(command.attentionId)) ?? decision?.recordedResolution
      if (decisionExpired()) {
        return { ...base, status: 'expired' }
      }
      if (
        resolution ||
        decision?.status !== 'open' ||
        current?.revision !== command.expectedRevision
      ) {
        return {
          ...base,
          status: decision?.status === 'expired' ? 'expired' : 'conflict',
          currentRevision: current?.revision,
          resolution
        }
      }
      if (
        decision.target?.kind === 'chat' &&
        decision.target.sessionId !== base.deliverySessionId
      ) {
        return { ...base, status: 'conflict' }
      }
      if (!decision.target) {
        return { ...base, status: 'refused' }
      }
      appliedFacts.decisionId = command.attentionId
    }
    const blockedAfterRead = admit()
    if (blockedAfterRead) {
      return { ...base, status: blockedAfterRead }
    }
    // Canonical bot and session operations need a key that is also unique across principals.
    const operationId = gatewayOperationId(
      base.targetGatewayId,
      principal.id,
      command.clientOperationKey
    )
    const applied = await this.options.apply(command, {
      actor: base.actor,
      channel: principal.channel,
      decision,
      operationId,
      admittedAt: base.admittedAt,
      admit: () => admit() ?? (decisionExpired() ? 'expired' : undefined)
    })
    if (applied.status !== 'applied') {
      return { ...base, ...applied }
    }
    appliedFacts.startedTask = applied.startedTask
    return {
      ...base,
      status: applied.status,
      resourceId: applied.resourceId,
      workerApproval: applied.workerApproval,
      ...(command.type === 'answerDecision'
        ? { resolution: { actor: base.actor, answer: command.answer } }
        : {})
    }
  }
}
