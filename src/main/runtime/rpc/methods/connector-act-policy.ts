import type { z } from 'zod'
import type { Bot } from '../../../../shared/bot-types'
import type { ContextConnectorId } from '../../../../shared/context-adapters/types'
import type { ConnectorTurnFor } from '../../../../shared/connectors/connector-cloud-contract'
import type { ConnectorAct } from '../../../../shared/rpc-contract/connectors/connector-params'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { sameSession } from '../../orchestration/addressing/session-lineage/canonical-knotport-session-id'
import { CONNECTOR_ACT_REPLAY_METHOD } from '../../../context-adapters/approved-write-executor'
import {
  enforceLiveConnectorPermission,
  hasExplicitBotConnectorPermission,
  LiveConnectorPolicyError,
  parseGitHubTargetRepo
} from '../../../context-adapters/live-connector-policy-gate'
import { UNAUTHORIZED_AGENT_CALLER_CODE } from '../../../security/session-capability-token'
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import type { RpcContext } from '../core'
import { ConnectorActError } from './connector-act-error'

const CONNECTOR_READ_VERBS: ReadonlySet<string> = new Set([
  'read',
  'find',
  'check',
  'places',
  'capabilities'
])

function resolveConnectorId(input: {
  ref?: string
  conversationSource?: string
}): ContextConnectorId {
  const ref = input.ref?.trim().toLowerCase() ?? ''
  if (ref.startsWith('github:') || ref.includes('github.com/')) {
    return 'github'
  }
  if (ref.startsWith('linear:') || ref.includes('linear.app/')) {
    return 'linear'
  }
  if (ref.startsWith('slack:')) {
    return 'slack'
  }
  if (
    input.conversationSource === 'github' ||
    input.conversationSource === 'linear' ||
    input.conversationSource === 'slack'
  ) {
    return input.conversationSource
  }
  return 'slack'
}

/** Verifies session capability binding and blocks cross-bot impersonation before acting. */
export function resolveConnectorActBot(sessionId: string, context: RpcContext) {
  const { runtime } = context
  if (context.agentBrokerChannel === true && !context.agentPrincipal) {
    throw new ConnectorActError(
      'connector_refused',
      `${UNAUTHORIZED_AGENT_CALLER_CODE}: Missing or invalid agent session capability token.`
    )
  }
  if (context.agentPrincipal && !sameSession(context.agentPrincipal.sessionId, sessionId)) {
    throw new ConnectorActError(
      'FORBIDDEN_CROSS_BOT_IMPERSONATION',
      'FORBIDDEN_CROSS_BOT_IMPERSONATION: Session capability token does not match requested sessionId.'
    )
  }
  const bot = runtime.bots.enabled() ? botOfSession(runtime.bots, sessionId) : null
  if (!bot) {
    throw new ConnectorActError(
      'not_a_bot_session',
      "This isn't a bot's chat. Connector actions act as a bot: run them from a bot's chat or one of its automation runs."
    )
  }
  if (context.agentPrincipal && bot.id !== context.agentPrincipal.botId) {
    throw new ConnectorActError(
      'FORBIDDEN_CROSS_BOT_IMPERSONATION',
      'FORBIDDEN_CROSS_BOT_IMPERSONATION: Session capability token belongs to a different bot.'
    )
  }
  const verifiedCallerSessionId = sessionCallerOf(context.orchestrationCaller)?.sessionId
  if (!context.agentPrincipal && verifiedCallerSessionId && runtime.bots.enabled()) {
    const callerBot = botOfSession(runtime.bots, verifiedCallerSessionId)
    if (callerBot && callerBot.id !== bot.id) {
      throw new ConnectorActError(
        'FORBIDDEN_CROSS_BOT_IMPERSONATION',
        'FORBIDDEN_CROSS_BOT_IMPERSONATION: Cannot invoke connector actions on behalf of another bot.'
      )
    }
  }
  return bot
}

/** A file's bytes go from the calling CLI in later steps, so nothing here could send them again. */
function movesFileBytes(args: z.infer<typeof ConnectorAct>['args']): boolean {
  return Boolean(args.upload || args.stream || args.stage || args.files)
}

/** Enforces the 4-pill connector policy and GitHub `allowedRepos` allowlist on `connector.act`. */
export function enforceConnectorActPolicy(input: {
  bot: Bot
  sessionId: string
  verb: z.infer<typeof ConnectorAct>['verb']
  args: z.infer<typeof ConnectorAct>['args']
  place?: string
  ref?: string
  conversation: { source: string; externalId?: string } | null
  actsFor: ConnectorTurnFor | undefined
  context: RpcContext
}): void {
  const connector = resolveConnectorId({
    ref: input.place ?? input.ref,
    conversationSource: input.conversation?.source
  })
  const isRead =
    CONNECTOR_READ_VERBS.has(input.verb) ||
    (input.verb === 'scheduled' && input.args.cancel === undefined)
  const targetRepo =
    connector === 'github'
      ? parseGitHubTargetRepo(input.place ?? input.ref ?? input.conversation?.externalId)
      : undefined
  const explicitConfigured = hasExplicitBotConnectorPermission(input.bot, connector)
  const sameWakingConnector = input.conversation?.source === connector
  const policyActsFor: 'owner' | 'non_owner' = input.context.agentPrincipal
    ? input.context.agentPrincipal.actsFor
    : input.actsFor === 'owner'
      ? 'owner'
      : explicitConfigured || (input.conversation !== null && !sameWakingConnector)
        ? 'non_owner'
        : 'owner'
  try {
    enforceLiveConnectorPermission({
      botId: input.bot.id,
      bot: input.bot,
      connector,
      operation: isRead ? 'read' : 'write',
      actionKind: `connector.${input.verb}`,
      targetRepo,
      actsFor: policyActsFor,
      tainted: input.context.agentPrincipal?.tainted === true,
      payload: {
        verb: input.verb,
        ...(input.place ? { ref: input.place } : {}),
        ...(input.args.text ? { text: input.args.text } : {}),
        ...(targetRepo ? { repo: targetRepo } : {})
      },
      originSessionId: input.sessionId,
      ...(movesFileBytes(input.args)
        ? {}
        : {
            replay: {
              method: CONNECTOR_ACT_REPLAY_METHOD,
              params: {
                sessionId: input.sessionId,
                verb: input.verb,
                ...(input.ref ? { ref: input.ref } : {}),
                args: input.args
              }
            }
          })
    })
  } catch (error) {
    if (error instanceof LiveConnectorPolicyError) {
      throw new ConnectorActError(error.code, error.message)
    }
    throw error
  }
}
