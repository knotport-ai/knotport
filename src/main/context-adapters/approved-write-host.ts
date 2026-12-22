import type { WriteApprovalRequest } from '../../shared/context-adapters/types'
import type { ApprovedWriteCaller } from '../runtime/rpc/callers/rpc-caller-identity'

/** What the approval queue needs from the runtime that owns the bots, the methods and the chats. */
export type ApprovedWriteHost = {
  /** Runs one RPC method in this process as the owner. */
  callAsOwner: (method: string, params: unknown, proof: ApprovedWriteCaller) => Promise<unknown>
  /** Posts as the bot that asked, from the chat that asked. */
  actAsAskingBot: (params: unknown, proof: ApprovedWriteCaller) => Promise<unknown>
  /** By replay method, for writes that can't run as a plain owner call. */
  replayers?: Readonly<Record<string, (request: WriteApprovalRequest) => Promise<unknown>>>
  /** Whether this host still has the bot. */
  hasBot: (botId: string) => boolean
  /** A request now waits for the owner. */
  asked: (request: WriteApprovalRequest) => void
  /** A request ended, by the owner's answer or by time. */
  settled: (request: WriteApprovalRequest) => void
}

let host: ApprovedWriteHost | null = null

export function installApprovedWriteHost(next: ApprovedWriteHost | null): void {
  host = next
}

export function approvedWriteHost(): ApprovedWriteHost | null {
  return host
}
