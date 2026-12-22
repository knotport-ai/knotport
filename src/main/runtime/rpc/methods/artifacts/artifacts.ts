import { defineMethod, InvalidArgumentError, type RpcContext } from '../../core'
import { botOfCaller, BOT_TOKEN_UNAUTHORIZED } from '../../../../bots/bot-of-caller'
import {
  enforceLiveConnectorPermission,
  LiveConnectorPolicyError
} from '../../../../context-adapters/live-connector-policy-gate'
import { sessionCallerOf } from '../../../orchestration/addressing/orchestration-caller-identity'
import {
  ArtifactsDeleteParams,
  ListOptions,
  SourceRequest,
  WriteRequest
} from '../../../../../shared/rpc-contract/artifacts/artifacts-params'

function enforceArtifactPublishPolicy(
  context: RpcContext,
  actionKind: string,
  params: Record<string, unknown>
): void {
  if (context.agentBrokerChannel === true && !context.agentPrincipal) {
    throw new InvalidArgumentError(BOT_TOKEN_UNAUTHORIZED)
  }
  const resolvedSessionId =
    context.agentPrincipal?.sessionId ?? sessionCallerOf(context.orchestrationCaller)?.sessionId
  const bot =
    context.agentPrincipal !== undefined
      ? { id: context.agentPrincipal.botId }
      : resolvedSessionId && context.runtime.bots && context.runtime.lookAround
        ? botOfCaller(context.runtime, resolvedSessionId, context.pairedDeviceId)
        : null
  if (!bot) {
    return
  }
  const { content: _content, ...payload } = params
  try {
    enforceLiveConnectorPermission({
      botId: bot.id,
      connector: 'network',
      operation: 'write',
      actionKind,
      actsFor: context.agentPrincipal?.actsFor ?? 'owner',
      tainted: context.agentPrincipal?.tainted === true,
      ...(resolvedSessionId ? { originSessionId: resolvedSessionId } : {}),
      // The card names the file; its content, up to megabytes, is stored once, in the replay.
      payload,
      replay: { method: actionKind, params }
    })
  } catch (error) {
    if (error instanceof LiveConnectorPolicyError) {
      throw new InvalidArgumentError(error.message)
    }
    throw error
  }
}

export const ARTIFACT_METHODS = [
  defineMethod({
    name: 'artifacts.list',
    permission: 'workspace',
    share: 'not-shared',
    params: ListOptions,
    handler: (params, { runtime }) => runtime.listArtifacts(params)
  }),
  defineMethod({
    name: 'artifacts.getPublishedLink',
    permission: 'workspace',
    share: 'not-shared',
    params: SourceRequest,
    handler: (params, { runtime }) => runtime.getPublishedArtifactLink(params)
  }),
  defineMethod({
    name: 'artifacts.share',
    permission: 'workspace',
    share: 'not-shared',
    params: WriteRequest,
    handler: (params, context) => {
      enforceArtifactPublishPolicy(context, 'artifacts.share', params)
      return context.runtime.shareArtifact(params)
    }
  }),
  defineMethod({
    name: 'artifacts.publish',
    permission: 'workspace',
    share: 'not-shared',
    params: WriteRequest,
    handler: (params, context) => {
      enforceArtifactPublishPolicy(context, 'artifacts.publish', params)
      return context.runtime.publishArtifact(params)
    }
  }),
  defineMethod({
    name: 'artifacts.update',
    permission: 'workspace',
    share: 'not-shared',
    params: WriteRequest,
    handler: (params, context) => {
      enforceArtifactPublishPolicy(context, 'artifacts.update', params)
      return context.runtime.updateArtifact(params)
    }
  }),
  defineMethod({
    name: 'artifacts.unshare',
    permission: 'workspace',
    share: 'not-shared',
    params: SourceRequest,
    handler: (params, context) => {
      enforceArtifactPublishPolicy(context, 'artifacts.unshare', params)
      return context.runtime.unshareArtifact(params)
    }
  }),
  defineMethod({
    name: 'artifacts.delete',
    permission: 'workspace',
    share: 'not-shared',
    params: ArtifactsDeleteParams,
    handler: (params, context) => {
      enforceArtifactPublishPolicy(context, 'artifacts.delete', params)
      return context.runtime.deleteArtifact(params.id, params)
    }
  })
]
