import type {
  BotConnectorPermissionMode,
  ConnectorPrincipalType,
  ContextAccessReason,
  ContextConnectorId,
  ContextOperation,
  WriteApprovalReplay,
  WriteApprovalRequest
} from '../../shared/context-adapters/types'
import { externalClientPrincipalKey } from './connector-grant-store'
import type { GrantBot } from './connector-grants'
import type { ConnectorPolicyStore } from './connector-policy-store'

export type LiveConnectorPolicyInput = {
  botId: string
  connector: ContextConnectorId
  operation: ContextOperation
  actionKind: string
  targetRepo?: string | null
  actsFor: 'owner' | 'non_owner'
  tainted?: boolean
  accountId?: string
  payload?: Record<string, unknown>
  summary?: string
  /** The bot's record when the caller holds it; otherwise the host's bots are asked. */
  bot?: GrantBot
  contextRuntime?: ConnectorPolicyStore
  /** Whose rows judge the call; a bot's own id unless `principalType` says otherwise. */
  principalKey?: string
  principalType?: ConnectorPrincipalType
  /** The asker's name on the approval card. A bot's record supplies its own. */
  requesterLabel?: string
  /** The chat to tell how an approval ended. */
  originSessionId?: string
  /** What an approval of this write runs. A write without one can't be asked for. */
  replay?: WriteApprovalReplay
  /** The write needs the owner's yes even under Auto write. */
  alwaysAsk?: boolean
}

/** The policy input of an external client's tool call, which never names a principal by hand. */
export function externalClientPolicyInput(
  client: { id: string; label: string },
  call: Omit<
    LiveConnectorPolicyInput,
    'botId' | 'bot' | 'principalKey' | 'principalType' | 'requesterLabel' | 'actsFor' | 'tainted'
  >
): LiveConnectorPolicyInput {
  const principalKey = externalClientPrincipalKey(client.id)
  return {
    ...call,
    botId: principalKey,
    principalKey,
    principalType: 'external_client',
    requesterLabel: client.label,
    actsFor: 'owner',
    tainted: false
  }
}

export type LiveConnectorPolicyResult =
  | {
      allowed: true
      decision: 'allow'
      reason: 'allowed'
      mode: BotConnectorPermissionMode
    }
  | {
      allowed: false
      decision: 'requires_approval'
      reason: 'requires_write_approval'
      mode: 'ask_on_write'
      approvalRequest: WriteApprovalRequest
    }
  | {
      allowed: false
      decision: 'deny'
      reason: Exclude<ContextAccessReason, 'allowed' | 'requires_write_approval'>
      mode: BotConnectorPermissionMode
      /** The write needed an approval no build could run, so nothing was asked. */
      unaskable?: true
      /** Auto write on GitHub with no repository listed yet. */
      needsRepoAllowlist?: true
    }
