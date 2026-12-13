import { ensureCommittedProviderSwitchDivider } from './structured-agent-session-provider-switch-divider'
import {
  finishWorkFirst,
  idleSwitchWorkRefusal,
  replayIdleSwitch,
  readReplayedSwitchResult,
  switchProviderFields
} from './structured-agent-session-idle-switch'
export { createHostProviderSwitchHooks } from './structured-agent-session-provider-switch-hooks'

import type {
  AgentSessionPendingProviderSwitch,
  AgentSessionSwitchProviderResult
} from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type {
  AgentSessionMutationEnvelope,
  AgentSessionMutationResult
} from '../../../../shared/agent-session/agent-session-wire'
import {
  isAgentSessionRefusalError,
  refuse
} from '../../../../shared/agent-session/failures/agent-session-wire-refusals'
import type { StructuredAgentSessionCaller } from '../host/structured-agent-session-host-types'
import {
  mutateStructuredAgentSession,
  type StructuredAgentSessionMutationContext
} from './structured-agent-session-mutation-context'
import { openForWrite } from './structured-agent-session-send-preparation'
import {
  filterSupportedSwitchOptions,
  queuedPickPermissionMode,
  resolveCompatiblePermissionMode
} from './structured-agent-session-provider-handoff'
import {
  commitProviderSwitchOnRecord,
  hostSupportsTargetAgent,
  sessionOwesWorkForProviderSwitch
} from './structured-agent-session-provider-switch-commit'

export {
  commitPendingStructuredAgentSessionProviderSwitch,
  type ProviderSwitchHostContext
} from './structured-agent-session-provider-switch-commit'

export type SwitchStructuredAgentSessionProviderParams = {
  envelope: AgentSessionMutationEnvelope
  agent: StructuredAgentId
  accountHome:
    | AgentSessionAccountHome
    | ((permissionMode?: string) => Promise<AgentSessionAccountHome>)
  idleOnly?: true
  /** A Bot Home stages behind a running turn instead of refusing; `stop` is the caller's to send. */
  whenBusy?: 'after-turn' | 'stop'
  options?: Readonly<Record<string, string>>
  permissionMode?: string
}

export async function switchStructuredAgentSessionProvider(
  context: StructuredAgentSessionMutationContext,
  caller: StructuredAgentSessionCaller,
  params: SwitchStructuredAgentSessionProviderParams
): Promise<AgentSessionMutationResult<AgentSessionSwitchProviderResult>> {
  const { sessionId } = params.envelope
  return mutateStructuredAgentSession<AgentSessionSwitchProviderResult>(
    context,
    caller,
    params.envelope,
    {
      method: 'agentSession.switchProvider',
      fields: switchProviderFields(params),
      conversationWrite: true,
      settledOutcome: (value) => ({
        status: 'succeeded',
        sessionId,
        optionResult: value
      }),
      recoverUnknownFromDurableState: params.idleOnly === true,
      replay: async (_ctx, outcome) => {
        if (params.idleOnly) {
          const replayed = await replayIdleSwitch(context, params.envelope)
          if (replayed) {
            return replayed
          }
        }
        return outcome.status === 'succeeded'
          ? readReplayedSwitchResult(outcome.optionResult, params.agent)
          : null
      },
      run: async () => {
        const record = context.deps.store.getRecord(sessionId)
        if (!record) {
          return {
            ok: false,
            refusal: refuse(
              'agent_session_identity_required',
              { reason: 'recordMissing' },
              'No structured session exists by that id.'
            )
          }
        }
        if (!hostSupportsTargetAgent(context.deps, record, params.agent)) {
          return {
            ok: false,
            refusal: refuse(
              'structured_agent_session_unsupported',
              { reason: 'hostUnsupported' },
              `This execution host cannot run ${params.agent} in native chat.`
            )
          }
        }
        const session = context.sessions.get(sessionId)
        if (!session) {
          return {
            ok: false,
            refusal: refuse(
              'agent_session_identity_required',
              { reason: 'recordMissing' },
              'No structured session exists by that id.'
            )
          }
        }
        if (record.rewind?.phase === 'prepared' || record.rewind?.phase === 'provider-succeeded') {
          return {
            ok: false,
            refusal: refuse(
              'agent_session_operation_invalid',
              { reason: 'rewindUnconfirmed' },
              'Finish the pending rewind before switching agents.'
            )
          }
        }
        if (
          record.conversationCommand?.command === 'clear' &&
          (record.conversationCommand.phase === 'prepared' ||
            record.conversationCommand.state === 'unknown')
        ) {
          return {
            ok: false,
            refusal: refuse(
              'agent_session_operation_invalid',
              { reason: 'conversationCommandInFlight' },
              'Wait for the clear to finish before switching agents.'
            )
          }
        }
        if (
          params.idleOnly &&
          (await ensureCommittedProviderSwitchDivider(session.journal, record))
        ) {
          context.publish(sessionId, session.journal)
        }
        const cleanOptions = filterSupportedSwitchOptions(
          context.deps.agents,
          params.agent,
          params.options
        )
        const permissionMode = params.idleOnly
          ? queuedPickPermissionMode(params.agent, params.permissionMode, record.permissionMode)
          : resolveCompatiblePermissionMode(
              params.agent,
              params.permissionMode,
              record.permissionMode
            )
        const now = context.now()
        const stagesWhenBusy = params.idleOnly === true && params.whenBusy !== undefined
        if (params.agent === record.provider) {
          if (params.idleOnly && !stagesWhenBusy) {
            return {
              ok: true,
              value: { agent: record.provider, applied: 'unchanged', options: record.options ?? {} }
            }
          }
          const hadPending = Boolean(record.pendingProviderSwitch)
          let current = hadPending
            ? await context.deps.store.updateRecord(sessionId, {
                kind: 'clear-pending-provider-switch',
                now
              })
            : record
          for (const [key, value] of Object.entries(cleanOptions ?? {})) {
            current = await context.deps.store.updateRecord(sessionId, {
              kind: 'pick-option',
              args: {
                sessionId,
                fence: current.lease.runtimeFence,
                key,
                value,
                models: undefined,
                now
              }
            })
          }
          if (hadPending || cleanOptions) {
            context.publishWorkChanged(sessionId)
          }
          return {
            ok: true,
            value: {
              agent: current.provider,
              applied: hadPending ? 'immediate' : 'unchanged',
              options: current.options ?? {}
            }
          }
        }
        if (params.idleOnly) {
          const refusal = await idleSwitchWorkRefusal(
            context,
            sessionId,
            session,
            record,
            params.agent,
            stagesWhenBusy
          )
          if (refusal) {
            return refusal
          }
        }
        let accountHome: AgentSessionAccountHome
        try {
          accountHome =
            typeof params.accountHome === 'function'
              ? await params.accountHome(permissionMode)
              : params.accountHome
        } catch (error) {
          if (isAgentSessionRefusalError(error)) {
            return { ok: false, refusal: error.refusal }
          }
          throw error
        }
        const stagePending = async (latest: AgentSessionRecord) => {
          const pending: AgentSessionPendingProviderSwitch = {
            provider: params.agent,
            accountHome,
            ...(cleanOptions ? { options: cleanOptions } : {}),
            ...(permissionMode ? { permissionMode } : {}),
            fromProvider: latest.provider,
            requestedAt: now,
            ...(stagesWhenBusy ? { operationId: params.envelope.clientOperationId } : {})
          }
          await context.deps.store.updateRecord(sessionId, {
            kind: 'stage-provider-switch',
            pending,
            now
          })
          context.publishWorkChanged(sessionId)
          return {
            ok: true as const,
            value: { agent: params.agent, applied: 'pending' as const, options: cleanOptions ?? {} }
          }
        }
        if (
          (!params.idleOnly || session.child) &&
          (await sessionOwesWorkForProviderSwitch(context, sessionId, session, params.idleOnly))
        ) {
          return params.idleOnly && !stagesWhenBusy ? finishWorkFirst() : stagePending(record)
        }
        if (session.child) {
          await context.stopAgent(sessionId, { cause: 'evict', resting: true })
        }
        const latest = context.deps.store.getRecord(sessionId)
        if (!latest) {
          return {
            ok: false,
            refusal: refuse(
              'agent_session_identity_required',
              { reason: 'recordMissing' },
              'No structured session exists by that id.'
            )
          }
        }
        if (
          session.child !== null ||
          latest.lease.ownerProcess !== null ||
          latest.lease.claimStatus !== 'released' ||
          (await sessionOwesWorkForProviderSwitch(context, sessionId, session, params.idleOnly))
        ) {
          return params.idleOnly && !stagesWhenBusy ? finishWorkFirst() : stagePending(latest)
        }
        const committed = await commitProviderSwitchOnRecord(context, sessionId, session, latest, {
          provider: params.agent,
          accountHome,
          options: cleanOptions,
          permissionMode,
          ...(params.idleOnly ? { operationId: params.envelope.clientOperationId } : {}),
          ...(stagesWhenBusy ? { holdQueued: true as const } : {})
        })
        const { provider: agent, options = {} } = committed
        return { ok: true, value: { agent, applied: 'immediate', options } }
      }
    },
    openForWrite(context, params.envelope)
  )
}
