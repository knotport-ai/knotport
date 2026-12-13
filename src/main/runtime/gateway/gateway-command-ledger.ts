import { randomUUID } from 'node:crypto'
import {
  GatewayCommandReceiptSchema,
  type GatewayChange,
  type GatewayCommand,
  type GatewayCommandReceipt,
  type GatewayDecisionResolution,
  type GatewayTask
} from '../../../shared/gateway/gateway-v1'
import type Database from '../../sqlite/sync-database'

export type GatewayCommandKey = {
  principalId: string
  clientOperationKey: string
}
export type GatewayCommandClaim = GatewayCommandKey & {
  fingerprint: string
  authorityInstance: string
  receipt: GatewayCommandReceipt
}
export type GatewayClaimResult = { receipt: GatewayCommandReceipt; acquired: boolean }
export type GatewayCommandFinish = GatewayCommandKey & {
  authorityInstance: string
  type: GatewayCommand['type']
  receipt: GatewayCommandReceipt
  settledAt: number
  decisionId?: string
  pendingOperationKey?: string
  startedTask?: GatewayStartedTask
}

export type GatewayStartedTask = {
  sessionId: string
  clientMessageId: string
  fingerprint: string
  task: GatewayTask
}

export class GatewayCommandLedger {
  constructor(private readonly db: Database) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS gateway_commands (
        principal_id TEXT NOT NULL,
        operation_key TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        authority_instance TEXT NOT NULL,
        receipt TEXT NOT NULL,
        PRIMARY KEY (principal_id, operation_key)
      );
      CREATE TABLE IF NOT EXISTS gateway_decisions (
        id TEXT PRIMARY KEY,
        resolution TEXT NOT NULL
      );
    `)
  }

  claim(input: GatewayCommandClaim): GatewayClaimResult {
    const { principalId, clientOperationKey, fingerprint, authorityInstance } = input
    const existing = this.get(input)
    if (existing && existing.fingerprint !== fingerprint) {
      return { receipt: { ...input.receipt, status: 'conflict' }, acquired: false }
    }
    const prior = existing?.receipt
    if (prior?.status === 'accepted') {
      // The canonical effect and this ledger use different stores. Never repeat an interrupted
      // effect, even if we cannot tell whether the previous authority reached the canonical write.
      return { receipt: this.save(input, { ...prior, status: 'outcomeUnknown' }), acquired: false }
    }
    if (prior?.status === 'pending' && prior.actor.deviceId !== input.receipt.actor.deviceId) {
      return { receipt: { ...input.receipt, status: 'refused' }, acquired: false }
    }
    if (prior && (prior.status !== 'pending' || input.receipt.status === 'pending')) {
      return { receipt: prior, acquired: false }
    }
    const receipt = { ...input.receipt, actor: prior?.actor ?? input.receipt.actor }
    this.db
      .prepare(`INSERT INTO gateway_commands VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (principal_id, operation_key) DO UPDATE SET
          authority_instance = excluded.authority_instance, receipt = excluded.receipt`)
      .run(principalId, clientOperationKey, fingerprint, authorityInstance, JSON.stringify(receipt))
    return { receipt, acquired: receipt.status === 'accepted' }
  }

  finish(
    input: GatewayCommandFinish,
    emit: (change: GatewayChange, eventId: string) => void
  ): GatewayCommandReceipt {
    const current = this.get(input)
    if (
      current?.receipt.status !== 'accepted' ||
      current.authorityInstance !== input.authorityInstance
    ) {
      throw new Error('Gateway command is no longer held by this authority')
    }
    let receipt = input.receipt
    if (receipt.status !== 'applied' || !receipt.resourceId) {
      return this.save(input, receipt)
    }
    if (input.pendingOperationKey) {
      const target = { ...input, clientOperationKey: input.pendingOperationKey }
      const pending = this.get(target)?.receipt
      if (pending?.status !== 'pending') {
        return this.save(input, { ...receipt, status: 'conflict' })
      }
      if (pending.expiresAt <= input.settledAt) {
        this.save(target, { ...pending, status: 'expired' })
        return this.save(input, { ...receipt, status: 'expired' })
      }
      this.save(target, { ...pending, status: 'cancelled' })
    }
    const eventId = randomUUID()
    emit(
      {
        type: 'commandApplied',
        command: input.type,
        clientOperationKey: receipt.clientOperationKey,
        resourceId: receipt.resourceId,
        actor: receipt.actor
      },
      eventId
    )
    receipt = { ...receipt, eventId }
    if (input.decisionId && receipt.resolution) {
      this.db
        .prepare('INSERT INTO gateway_decisions (id, resolution) VALUES (?, ?)')
        .run(input.decisionId, JSON.stringify(receipt.resolution))
    }
    return this.save(input, receipt)
  }

  resolution(id: string): GatewayDecisionResolution | undefined {
    const row = this.db.prepare('SELECT resolution FROM gateway_decisions WHERE id = ?').get(id)
    return row
      ? GatewayCommandReceiptSchema.shape.resolution.parse(JSON.parse(String(row.resolution)))
      : undefined
  }

  private get(key: GatewayCommandKey) {
    const row = this.db
      .prepare('SELECT * FROM gateway_commands WHERE principal_id = ? AND operation_key = ?')
      .get(key.principalId, key.clientOperationKey)
    return (
      row && {
        receipt: GatewayCommandReceiptSchema.parse(JSON.parse(String(row.receipt))),
        fingerprint: String(row.fingerprint),
        authorityInstance: String(row.authority_instance)
      }
    )
  }

  private save(key: GatewayCommandKey, receipt: GatewayCommandReceipt): GatewayCommandReceipt {
    this.db
      .prepare(
        'UPDATE gateway_commands SET receipt = ? WHERE principal_id = ? AND operation_key = ?'
      )
      .run(JSON.stringify(receipt), key.principalId, key.clientOperationKey)
    return receipt
  }
}
