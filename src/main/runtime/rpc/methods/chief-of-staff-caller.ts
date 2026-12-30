import { isBotGroupMemberSession } from '../../../../shared/bots/bot-group'
import {
  isChiefOfStaffBot,
  type ChiefOfStaffTrustContext
} from '../../../../shared/bots/chief-of-staff-policy'
import { botOfSession } from '../../../bots/bot-session-tabs'
import { sameSession } from '../../orchestration/addressing/session-lineage/canonical-knotport-session-id'
import { UNAUTHORIZED_AGENT_CALLER_CODE } from '../../../security/session-capability-token'
import { InvalidArgumentError, type RpcContext } from '../core'

export type CosTrustRpcContext = Pick<
  RpcContext,
  | 'caller'
  | 'callerScope'
  | 'pairedDeviceId'
  | 'plugin'
  | 'runtime'
  | 'agentPrincipal'
  | 'agentBrokerChannel'
>

export type CosResolveRpcContext = Pick<
  RpcContext,
  'runtime' | 'pairedDeviceId' | 'caller' | 'agentPrincipal' | 'agentBrokerChannel'
>

export function buildCosTrustContext(
  ctx: CosTrustRpcContext,
  callerSessionId?: string
): ChiefOfStaffTrustContext {
  const isTeammateOrScoped = ctx.callerScope !== undefined && ctx.callerScope.kind !== 'owner'
  const isPaired = ctx.pairedDeviceId !== undefined || ctx.caller?.kind === 'paired-device'
  const isPlugin = ctx.plugin !== undefined
  const isAgentContext = ctx.agentBrokerChannel === true || ctx.caller?.kind === 'agent-session'
  const isMissingAgentPrincipal = isAgentContext && !ctx.agentPrincipal
  const isNonOwnerAgentPrincipal =
    ctx.agentPrincipal !== undefined && ctx.agentPrincipal.actsFor !== 'owner'
  const isTaintedAgentPrincipal = ctx.agentPrincipal?.tainted === true

  const candidateSessionIds = [ctx.agentPrincipal?.sessionId, callerSessionId].filter(
    (id): id is string => typeof id === 'string' && id.length > 0
  )
  const isGroup = candidateSessionIds.some((sessionId) => isBotGroupMemberSession(sessionId))

  // Sessions linked to external channels (Slack/Linear/GitHub/webhook threads) are never owner-trusted.
  let isExternalThread = false
  if (candidateSessionIds.length > 0 && !isGroup) {
    isExternalThread = ctx.runtime
      .listFolderWorkspaces()
      .some((folder) =>
        (folder.externalConversations ?? []).some((link) =>
          candidateSessionIds.some((sessionId) => sameSession(link.sessionId, sessionId))
        )
      )
  }

  const isOwner =
    !isTeammateOrScoped &&
    !isPaired &&
    !isPlugin &&
    !isMissingAgentPrincipal &&
    !isNonOwnerAgentPrincipal &&
    !isTaintedAgentPrincipal &&
    !isGroup &&
    !isExternalThread

  return {
    isOwner,
    isSharedGroup: isGroup,
    isExternalPeer: isTeammateOrScoped || isPaired || isExternalThread || isNonOwnerAgentPrincipal,
    isUntrustedWebhook: isTaintedAgentPrincipal,
    isExternalSandbox: isPlugin || isMissingAgentPrincipal
  }
}

export function resolveCosBotId(
  params: { botId?: string; callerSessionId?: string },
  ctx: CosResolveRpcContext
): string {
  const { runtime } = ctx
  runtime.bots.assertEnabled()
  const bots = runtime.bots.list()

  const isAgentContext = ctx.agentBrokerChannel === true || ctx.caller?.kind === 'agent-session'
  if (isAgentContext && !ctx.agentPrincipal) {
    throw Object.assign(
      new Error(
        `${UNAUTHORIZED_AGENT_CALLER_CODE}: Missing or invalid agent session capability token.`
      ),
      { code: UNAUTHORIZED_AGENT_CALLER_CODE }
    )
  }

  if (ctx.agentPrincipal) {
    const principalBot = bots.find((bot) => bot.id === ctx.agentPrincipal!.botId)
    if (!principalBot) {
      throw Object.assign(new Error('This bot run’s Knotport token has ended.'), {
        code: 'forbidden'
      })
    }
    if (params.botId) {
      const requested =
        bots.find((bot) => bot.id === params.botId) ??
        bots.find((bot) => bot.name.toLowerCase() === params.botId!.toLowerCase())
      if (!requested || requested.id !== principalBot.id) {
        throw Object.assign(
          new Error(
            'FORBIDDEN_CROSS_BOT_IMPERSONATION: Session capability token does not match requested Chief of Staff bot.'
          ),
          { code: 'forbidden' }
        )
      }
    }
    if (
      params.callerSessionId &&
      !sameSession(ctx.agentPrincipal.sessionId, params.callerSessionId)
    ) {
      throw Object.assign(
        new Error(
          'FORBIDDEN_CROSS_BOT_IMPERSONATION: Session capability token does not match callerSessionId.'
        ),
        { code: 'forbidden' }
      )
    }
    return principalBot.id
  }

  if (params.botId) {
    const byIdOrName =
      bots.find((bot) => bot.id === params.botId) ??
      bots.find((bot) => bot.name.toLowerCase() === params.botId!.toLowerCase())
    if (!byIdOrName) {
      throw new InvalidArgumentError(`No bot matching "${params.botId}".`)
    }
    return byIdOrName.id
  }

  if (ctx.pairedDeviceId === undefined && params.callerSessionId) {
    const callerBot = botOfSession(runtime.bots, params.callerSessionId)
    if (callerBot) {
      return callerBot.id
    }
  }

  const cosBots = bots.filter((bot) => isChiefOfStaffBot(bot))
  if (cosBots.length === 1) {
    return cosBots[0]!.id
  }
  if (cosBots.length > 1) {
    throw new InvalidArgumentError(
      `Multiple Chief of Staff bots exist (${cosBots.map((bot) => bot.name).join(', ')}). Specify --cos-bot <name>.`
    )
  }
  throw new InvalidArgumentError(
    'No Chief of Staff bot found. Create Tomorrow from the Chief of Staff template or pass --cos-bot <name>.'
  )
}
