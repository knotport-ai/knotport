import { createHash } from 'node:crypto'
import {
  AGENT_CAPABILITY_TOKEN_ENV,
  AGENT_RPC_ENDPOINT_ENV
} from '../../../../shared/security/agent-capability-env'
import type { ToolRelayFrontCaller } from '../../../daemon/protocol/daemon-tool-relay-front-protocol'

export const callers = new Map<string, Readonly<Record<string, string>>>()

/** Each kept chat's caller, the one its daemon start holds for its agent's tools. */
export const keptCallers = new Map<string, ToolRelayFrontCaller>()

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

/** A kept agent's caller, as its daemon start handed it back to this run. */
export function restoreKeptSharedToolCaller(chatKey: string, kept: ToolRelayFrontCaller): void {
  const replaced = keptCallers.get(chatKey)
  if (replaced && replaced.token !== kept.token) {
    callers.delete(hashToken(replaced.token))
  }
  const refreshedCaller = { ...kept.caller }
  delete refreshedCaller[AGENT_CAPABILITY_TOKEN_ENV]
  delete refreshedCaller[AGENT_RPC_ENDPOINT_ENV]
  const restored: ToolRelayFrontCaller = { ...kept, caller: refreshedCaller }
  keptCallers.set(chatKey, restored)
  callers.set(hashToken(restored.token), restored.caller)
}

/**
 * The chat's kept caller names no one from now on: its agent's relay was closed, or the daemon
 * start no longer holds it. With `token`, only while the chat's kept caller is still that one.
 */
export function forgetKeptSharedToolChat(chatKey: string, token?: string): void {
  const kept = keptCallers.get(chatKey)
  if (kept && (token === undefined || kept.token === token)) {
    keptCallers.delete(chatKey)
    callers.delete(hashToken(kept.token))
  }
}

/** The owner's grant was revoked: its kept chats' callers name no one from now on. */
export function forgetKeptSharedToolCallers(owner: string): void {
  for (const [chatKey, kept] of keptCallers) {
    if (kept.owner === owner) {
      keptCallers.delete(chatKey)
      callers.delete(hashToken(kept.token))
    }
  }
}

/** The caller identity a token was issued for; null for a token this run never issued or ended. */
export function sharedToolProcessCaller(token: string): Readonly<Record<string, string>> | null {
  return callers.get(hashToken(token)) ?? null
}
