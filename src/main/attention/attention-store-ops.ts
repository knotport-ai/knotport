// The attention store's calls the bots DB worker answers, and their async shape on the main side. Each
// write is one transaction in the worker, and calls run in the order they were made.
import type { AttentionStore } from './attention-store'

export const ATTENTION_STORE_OPS = [
  'state',
  'learn',
  'reckon',
  'forgetLearned',
  'notePresence',
  'forgetPresence',
  'recordAlerts',
  'recordPastAlerts',
  'preview',
  'quietHours',
  'hold',
  'takeBack',
  'settleAnswered',
  'giveOut',
  'delivered',
  'settle',
  'close'
] as const satisfies readonly (keyof AttentionStore)[]

export type AttentionStoreOp = (typeof ATTENTION_STORE_OPS)[number]

/** The store as the main side reaches it: every call answered by the worker. */
export type AttentionStoreRemote = {
  [K in AttentionStoreOp]: AttentionStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function isAttentionStoreOp(op: string): op is AttentionStoreOp {
  return ATTENTION_STORE_OPS.some((entry) => entry === op)
}

/** Runs one call the client sent; `AttentionStoreRemote` gives each op its own method's arguments. */
export function callAttentionStoreOp(
  store: AttentionStore,
  op: AttentionStoreOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the args crossed the worker boundary from an AttentionStoreRemote call of this same op.
  return method.apply(store, args as never[])
}
