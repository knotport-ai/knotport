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
import { GATEWAY_RECEIPT_MIN_RETENTION_MS } from '../../../shared/gateway/gateway-network-v1'

export type GatewayCommandKey = {
  principalId: string
  clientOperationKey: string
}
export type GatewayCommandClaim = GatewayCommandKey & {
  fingerprint: string
  authorityInstance: string
  receipt: GatewayCommandReceipt
  publishReceipt?: boolean
}
export type GatewayClaimResult = {
  receipt: GatewayCommandReceipt
  acquired: boolean
  changed?: boolean
}
export type GatewayCommandFinish = GatewayCommandKey & {
  authorityInstance: string
  type: GatewayCommand['type']
  receipt: GatewayCommandReceipt
  settledAt: number
  decisionId?: string
  pendingOperationKey?: string
  startedTask?: GatewayStartedTask
  publishReceipt?: boolean
  recovered?: true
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
      CREATE TABLE IF NOT EXISTS gateway_cancelled_operations (
        principal_id TEXT NOT NULL,
        operation_key TEXT NOT NULL,
        cancelled_at INTEGER NOT NULL,
        PRIMARY KEY (principal_id, operation_key)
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
      return {
        receipt: this.save(input, { ...prior, status: 'outcomeUnknown' }),
        acquired: false,
        changed: input.publishReceipt || undefined
      }
    }
    if (prior?.status === 'pending' && prior.actor.deviceId !== input.receipt.actor.deviceId) {
      return { receipt: { ...input.receipt, status: 'refused' }, acquired: false }
    }
    if (prior && (prior.status !== 'pending' || input.receipt.status === 'pending')) {
      return { receipt: prior, acquired: false }
    }
    const cancelled =
      !existing &&
      !!this.db
        .prepare(
          'SELECT 1 FROM gateway_cancelled_operations WHERE principal_id = ? AND operation_key = ?'
        )
        .get(principalId, clientOperationKey)
    const receipt: GatewayCommandReceipt = {
      ...input.receipt,
      actor: prior?.actor ?? input.receipt.actor,
      status: cancelled ? 'cancelled' : input.receipt.status
    }
    this.db
      .prepare(`INSERT INTO gateway_commands VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (principal_id, operation_key) DO UPDATE SET
          authority_instance = excluded.authority_instance, receipt = excluded.receipt`)
      .run(principalId, clientOperationKey, fingerprint, authorityInstance, JSON.stringify(receipt))
    return {
      receipt,
      acquired: receipt.status === 'accepted',
      ...(input.publishReceipt ? { changed: true } : {})
    }
  }

  finish(
    input: GatewayCommandFinish,
    emit: (change: GatewayChange, eventId: string) => void
  ): GatewayCommandReceipt {
    const current = this.get(input)
    const canFinish =
      current?.receipt.status === 'accepted' &&
      current.authorityInstance === input.authorityInstance
    const canRecover =
      input.recovered &&
      current?.receipt.status === 'outcomeUnknown' &&
      input.receipt.status === 'applied'
    if (!canFinish && !canRecover) {
      throw new Error('Gateway command is no longer held by this authority')
    }
    let receipt = input.receipt
    if (receipt.status !== 'applied' || !receipt.resourceId) {
      return this.save(input, receipt)
    }
    if (input.pendingOperationKey) {
      const target = { ...input, clientOperationKey: input.pendingOperationKey }
      const pending = this.get(target)?.receipt
      if (
        !pending &&
        input.publishReceipt &&
        input.pendingOperationKey !== input.clientOperationKey
      ) {
        this.db
          .prepare('INSERT OR IGNORE INTO gateway_cancelled_operations VALUES (?, ?, ?)')
          .run(target.principalId, target.clientOperationKey, input.settledAt)
      } else if (pending?.status !== 'pending') {
        return this.save(input, { ...receipt, status: 'conflict' })
      } else if (pending.expiresAt <= input.settledAt) {
        const expired = this.save(target, { ...pending, status: 'expired' })
        if (input.publishReceipt) {
          emit(commandReceiptChange(expired), randomUUID())
        }
        return this.save(input, { ...receipt, status: 'expired' })
      } else {
        const cancelled = this.save(target, { ...pending, status: 'cancelled' })
        if (input.publishReceipt) {
          emit(commandReceiptChange(cancelled), randomUUID())
        }
      }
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
        .prepare('INSERT OR IGNORE INTO gateway_decisions (id, resolution) VALUES (?, ?)')
        .run(input.decisionId, JSON.stringify(receipt.resolution))
    }
    return this.save(input, receipt)
  }

  pruneCancellationMarkers(now: number): void {
    const cutoff = now - GATEWAY_RECEIPT_MIN_RETENTION_MS
    // The count-based event log can keep old events on a quiet host. Keep the receipt ledger
    // for the life of the installation, independently of cancellation marker and event expiry.
    this.db.prepare('DELETE FROM gateway_cancelled_operations WHERE cancelled_at < ?').run(cutoff)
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

export function commandReceiptChange(receipt: GatewayCommandReceipt): GatewayChange {
  return {
    type: 'commandReceipt',
    clientOperationKey: receipt.clientOperationKey,
    deviceId: receipt.actor.deviceId,
    status: receipt.status,
    resourceId: receipt.resourceId,
    appliedEventId: receipt.eventId
  }
}
