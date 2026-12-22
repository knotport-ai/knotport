import { defineMethod } from '../../../core'
import { linearError } from '../../../../../linear/issues/context/linear-access-errors'
import { isLinearUuid } from '../../../../../../shared/linear/uuid'
import {
  isSameLinearIssue,
  WAKING_PLACE_REFUSAL,
  wakingLinearIssue,
  withAskedBy
} from '../../../../../bots/bot-owner-writes'
import { readBotWriteTurn } from '../../bot-write-turn'
import { enforceLinearPolicy } from './linear-policy-guard'
import {
  AgentIssueContext,
  AgentSearchIssues,
  LinearCommentDelete,
  LinearCommentEdit,
  LinearCurrentContext,
  LinearIssueAddComment,
  LinearIssueAttachLink,
  LinearIssueCreate,
  LinearIssueList,
  LinearIssueRelationWrite,
  LinearIssueSetState,
  LinearIssueUpdateTask,
  LinearProjectList,
  LinearSaveIssue,
  LinearTeamLookup,
  LinearWorkspaceRead
} from '../../../../../../shared/rpc-contract/linear/linear-agent-access-params'

function parseLinearWriteId(writeId: string | undefined): string | undefined {
  if (writeId === undefined) {
    return undefined
  }
  if (!isLinearUuid(writeId)) {
    throw linearError('linear_invalid_write_id', '--write-id must be a UUID')
  }
  return writeId
}

export const LINEAR_AGENT_ACCESS_METHODS = [
  defineMethod({
    name: 'linear.saveIssue',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearSaveIssue,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.saveIssue', params)
      return context.runtime.linearSaveIssue(
        { ...params, writeId: parseLinearWriteId(params.writeId) },
        context.signal
      )
    }
  }),
  defineMethod({
    name: 'linear.agentSearchIssues',
    permission: 'workspace',
    share: 'not-shared',
    params: AgentSearchIssues,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.agentSearchIssues')
      return context.runtime.linearSearchForAgents({
        query: params.query,
        limit: params.limit,
        workspaceId: params.workspaceId
      })
    }
  }),
  defineMethod({
    name: 'linear.issueContext',
    permission: 'workspace',
    share: 'not-shared',
    params: AgentIssueContext,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.issueContext')
      return context.runtime.linearIssueContext(params)
    }
  }),
  defineMethod({
    name: 'linear.agentTeamList',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearWorkspaceRead,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.agentTeamList')
      return context.runtime.linearTeamListForAgents(params)
    }
  }),
  defineMethod({
    name: 'linear.agentTeamMembers',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearTeamLookup,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.agentTeamMembers')
      return context.runtime.linearTeamMembersForAgents(params)
    }
  }),
  defineMethod({
    name: 'linear.agentTeamStates',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearTeamLookup,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.agentTeamStates')
      return context.runtime.linearTeamStatesForAgents(params)
    }
  }),
  defineMethod({
    name: 'linear.agentTeamLabels',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearTeamLookup,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.agentTeamLabels')
      return context.runtime.linearTeamLabelsForAgents(params)
    }
  }),
  defineMethod({
    name: 'linear.agentIssueList',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearIssueList,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.agentIssueList')
      return context.runtime.linearIssueListForAgents(params, context.signal)
    }
  }),
  defineMethod({
    name: 'linear.agentProjectList',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearProjectList,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.agentProjectList')
      return context.runtime.linearProjectListForAgents(params, context.signal)
    }
  }),
  defineMethod({
    name: 'linear.resolveCurrentIssue',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearCurrentContext,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'read', 'linear.resolveCurrentIssue')
      return context.runtime.linearResolveCurrentIssue(params)
    }
  }),
  defineMethod({
    name: 'linear.issueSetState',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearIssueSetState,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.issueSetState', params)
      return context.runtime.linearIssueSetState(params, context.signal)
    }
  }),
  defineMethod({
    name: 'linear.issueUpdateTask',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearIssueUpdateTask,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.issueUpdateTask', params)
      return context.runtime.linearIssueUpdateTask(params, context.signal)
    }
  }),
  defineMethod({
    name: 'linear.issueRelationWrite',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearIssueRelationWrite,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.issueRelationWrite', params)
      return context.runtime.linearIssueRelationWrite(params, context.signal)
    }
  }),
  defineMethod({
    name: 'linear.issueAddComment',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearIssueAddComment,
    handler: async ({ callerSessionId, ...params }, context) => {
      enforceLinearPolicy(context, 'write', 'linear.issueAddComment', params, callerSessionId)
      const { runtime, signal, pairedDeviceId } = context
      const write = await readBotWriteTurn(runtime, callerSessionId, pairedDeviceId).catch(
        (error: unknown) => {
          console.warn('[bots] could not read the turn for a Linear comment', error)
          return null
        }
      )
      // Only a run a Linear issue woke pays for this read: its answer there is `knotport bot reply`.
      const waking = wakingLinearIssue(write)
      if (waking) {
        const { issue } = await runtime.resolveLinearAgentWriteTarget(params, signal)
        if (isSameLinearIssue(waking, issue.identifier)) {
          throw linearError('linear_waking_issue', WAKING_PLACE_REFUSAL)
        }
      }
      return runtime.linearIssueAddComment(
        {
          ...params,
          body: withAskedBy(params.body, write),
          writeId: parseLinearWriteId(params.writeId)
        },
        signal
      )
    }
  }),
  defineMethod({
    name: 'linear.commentEdit',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearCommentEdit,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.commentEdit', params)
      return context.runtime.linearCommentEdit(params, context.signal)
    }
  }),
  defineMethod({
    name: 'linear.commentDelete',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearCommentDelete,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.commentDelete', params)
      return context.runtime.linearCommentDelete(params, context.signal)
    }
  }),
  defineMethod({
    name: 'linear.issueAttachLink',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearIssueAttachLink,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.issueAttachLink', params)
      return context.runtime.linearIssueAttachLink(
        { ...params, writeId: parseLinearWriteId(params.writeId) },
        context.signal
      )
    }
  }),
  defineMethod({
    name: 'linear.issueCreate',
    permission: 'workspace',
    share: 'not-shared',
    params: LinearIssueCreate,
    handler: async (params, context) => {
      enforceLinearPolicy(context, 'write', 'linear.issueCreate', params)
      return context.runtime.linearIssueCreate(
        { ...params, writeId: parseLinearWriteId(params.writeId) },
        context.signal
      )
    }
  })
]
