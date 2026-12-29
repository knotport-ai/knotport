import {
  CosActivityParams,
  CosConnectorsParams,
  CosDelegateParams,
  CosDelegationsParams,
  CosItemsParams,
  CosOverviewParams,
  CosProposalsParams,
  CosProposalsPlanParams,
  CosSessionsParams,
  CosWatermarkParams
} from '../../../../shared/rpc-contract/chief-of-staff-params'
import {
  listCosProposals,
  planCosProposals
} from '../../../bots/chief-of-staff/chief-of-staff-proposals'
import { createRuntimeChiefOfStaffService } from '../../../bots/chief-of-staff/chief-of-staff-runtime'
import {
  ChiefOfStaffAuthorizationError,
  ChiefOfStaffValidationError
} from '../../../bots/chief-of-staff/chief-of-staff-service'
import { defineMethod, InvalidArgumentError } from '../core'
import { buildCosTrustContext, resolveCosBotId } from './chief-of-staff-caller'

function rethrowRpcError(error: unknown): never {
  if (error instanceof ChiefOfStaffAuthorizationError) {
    throw Object.assign(new Error(error.message), { code: 'forbidden' })
  }
  if (error instanceof ChiefOfStaffValidationError) {
    throw new InvalidArgumentError(error.message)
  }
  throw error
}

export const COS_METHODS = [
  defineMethod({
    name: 'cos.overview',
    permission: 'workspace',
    share: 'not-shared',
    params: CosOverviewParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        return await service.getOverview({
          botId,
          trustContext,
          since: params.since,
          includeConnectorSync: params.includeConnectorSync
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.items',
    permission: 'workspace',
    share: 'not-shared',
    params: CosItemsParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        return await service.listAllBotItems({
          botId,
          trustContext,
          targetBot: params.targetBot,
          status: params.status,
          since: params.since,
          limit: params.limit
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.sessions',
    permission: 'workspace',
    share: 'not-shared',
    params: CosSessionsParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        return await service.listRecentSessions({
          botId,
          trustContext,
          since: params.since,
          query: params.query,
          agent: params.agent,
          limit: params.limit
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.activity',
    permission: 'workspace',
    share: 'not-shared',
    params: CosActivityParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        return await service.listActivity({
          botId,
          trustContext,
          since: params.since,
          limit: params.limit
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.connectors',
    permission: 'workspace',
    share: 'not-shared',
    params: CosConnectorsParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        return await service.getConnectorUpdates({
          botId,
          trustContext,
          since: params.since,
          provider: params.provider,
          sync: params.sync,
          limit: params.limit
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.delegate',
    permission: 'workspace',
    share: 'not-shared',
    params: CosDelegateParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        return await service.delegate({
          botId,
          trustContext,
          toBot: params.toBot,
          subject: params.subject,
          body: params.body,
          type: params.type,
          chat: params.chat,
          item: params.item
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.delegations',
    permission: 'workspace',
    share: 'not-shared',
    params: CosDelegationsParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        return await service.listDelegations({
          botId,
          trustContext,
          status: params.status,
          limit: params.limit
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.watermark',
    permission: 'workspace',
    share: 'not-shared',
    params: CosWatermarkParams,
    handler: async (params, ctx) => {
      try {
        const botId = resolveCosBotId(params, ctx)
        const trustContext = buildCosTrustContext(ctx, params.callerSessionId)
        const service = createRuntimeChiefOfStaffService(ctx.runtime, ctx)
        if (params.advance) {
          return service.advanceWatermark({
            botId,
            trustContext,
            seenKeys: params.seenKeys,
            at: params.at
          })
        }
        return service.getWatermark({ botId, trustContext })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.proposals',
    permission: 'workspace',
    share: 'not-shared',
    params: CosProposalsParams,
    handler: async (params, ctx) => {
      try {
        return await listCosProposals(ctx.runtime, {
          botId: resolveCosBotId(params, ctx),
          trustContext: buildCosTrustContext(ctx, params.callerSessionId)
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  }),
  defineMethod({
    name: 'cos.proposals.plan',
    permission: 'workspace',
    share: 'not-shared',
    params: CosProposalsPlanParams,
    handler: async ({ accept, notNow, snooze, snoozeUntil, ...params }, ctx) => {
      try {
        const callerSessionId = ctx.agentPrincipal?.sessionId ?? params.callerSessionId
        return await planCosProposals(ctx.runtime, {
          botId: resolveCosBotId(params, ctx),
          trustContext: buildCosTrustContext(ctx, params.callerSessionId),
          ...(callerSessionId ? { callerSessionId } : {}),
          ids: { accept, not_now: notNow, snooze },
          ...(snoozeUntil === undefined ? {} : { snoozeUntil })
        })
      } catch (error) {
        rethrowRpcError(error)
      }
    }
  })
] as const
