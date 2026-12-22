import { randomUUID } from 'node:crypto'
import type { BotConnectorPermissionMode } from '../../shared/context-adapters/types'
import type { HubToolGroup } from '../../shared/mcp-hub/hub-tool-groups'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import type { ContextIndexDb } from '../context-adapters/context-index-db'
import { getActiveRpcCaller } from '../runtime/rpc/callers/active-call'

/** Runs one change of a client's grant and records a changed mode with who changed it; when the
 *  record can't be kept, neither is the change. */
export function withGrantModeAudit(
  indexDb: ContextIndexDb,
  clientId: string,
  group: HubToolGroup,
  change: (principalKey: string) => void
): void {
  const principalKey = externalClientPrincipalKey(clientId)
  const modeNow = (): BotConnectorPermissionMode =>
    indexDb.grants.find(principalKey, group)?.mode ?? 'off'
  indexDb.grants.transact(() => {
    const before = modeNow()
    change(principalKey)
    const after = modeNow()
    if (after === before) {
      return
    }
    indexDb.recordAudit({
      id: randomUUID(),
      timestamp: Date.now(),
      botId: principalKey,
      principalType: 'external_client',
      connectorId: group,
      operation: 'write',
      decision: 'allow',
      reason: 'allowed',
      callerIsOwner: true,
      purpose: [
        'grant_mode_change',
        `caller=${getActiveRpcCaller()?.kind ?? 'unknown'}`,
        `client=${clientId}`,
        `group=${group}`,
        `mode=${before}->${after}`
      ].join(' | ')
    })
  })
}
