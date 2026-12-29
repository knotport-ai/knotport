// The event inbox's calls the bots DB worker answers, and their async shape on the main side. Each
// write is one transaction in the worker, and calls run in the order they were made.
import type { McpEventStore } from './mcp-event-store'

export const MCP_EVENT_STORE_OPS = [
  'usePrincipal',
  'source',
  'sources',
  'setSourceEnabled',
  'noteSource',
  'forgetSourceFindings',
  'beginRun',
  'tidy',
  'subscription',
  'subscriptions',
  'hold',
  'letGo',
  'settle',
  'advance',
  'pendingRows',
  'consumed'
] as const satisfies readonly (keyof McpEventStore)[]

export type McpEventStoreOp = (typeof MCP_EVENT_STORE_OPS)[number]

/** The store as the main side reaches it: every call answered by the worker. */
export type McpEventStoreRemote = {
  [K in McpEventStoreOp]: McpEventStore[K] extends (...args: infer A) => infer R
    ? (...args: A) => Promise<R>
    : never
}

export function isMcpEventStoreOp(op: string): op is McpEventStoreOp {
  return MCP_EVENT_STORE_OPS.some((entry) => entry === op)
}

/** Runs one call the client sent; `McpEventStoreRemote` gives each op its own method's arguments. */
export function callMcpEventStoreOp(
  store: McpEventStore,
  op: McpEventStoreOp,
  args: readonly unknown[]
): unknown {
  const method: (...args: never[]) => unknown = store[op]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the args crossed the worker boundary from a McpEventStoreRemote call of this same op.
  return method.apply(store, args as never[])
}
