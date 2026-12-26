// One thing a source says is so, as the projection takes it, keeps it and compares it.
import type {
  GatewayAttention,
  GatewayRecord,
  GatewayTask
} from '../../../shared/gateway/gateway-v1'

export type GatewayFact =
  | { kind: 'task'; task: GatewayTask }
  /** `alert: false`: listed like any other, but it never wakes a phone. A phone that is connected
   *  reads the same of a proposal from its own `quiet`. */
  | { kind: 'attention'; attention: GatewayAttention; alert?: false }

/** A fact as the projection keeps it, without `alert`: whether a push goes out is settled once, as
 *  the fact is written. What a connected phone goes by stays in the attention itself. */
export function recorded(fact: GatewayFact): GatewayFact {
  return fact.kind === 'task' ? fact : { kind: 'attention', attention: fact.attention }
}

export function factOfRecord(record: GatewayRecord): GatewayFact {
  return record.kind === 'task'
    ? { kind: 'task', task: record.task }
    : { kind: 'attention', attention: record.attention }
}

export function factKey(fact: GatewayFact): string {
  return JSON.stringify([fact.kind, fact.kind === 'task' ? fact.task.id : fact.attention.id])
}
