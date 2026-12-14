import {
  appendHarnessSwitchDivider,
  ensureCommittedProviderSwitchDivider
} from './structured-agent-session-provider-switch-divider'
// Commit a staged or immediate in-chat harness switch once the outgoing harness owes no work.

import { IDLE_PROVIDER_SWITCH_DIVIDER_PREFIX } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { isAgentSessionProviderSwitchReleased } from '../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { StructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  attachParamsForRecord,
  resettleOpenStructuredAgentSessionConversation
} from '../host/structured-agent-session-conversation-open'
import type {
  StructuredAgentSessionHostDeps,
  StructuredAgentSessionHostSession
} from '../host/structured-agent-session-host-types'
import { adapterSupportsCreateIfDeclared } from '../providers/structured-agent-session-provider-support'
import { readHostStructuredAgentSessionWork } from '../observations/structured-agent-session-read-work'
import { structuredAgentSessionChildOwesWork } from '../recovery/structured-agent-session-outgrown-child'
import { stopIsAPersons } from '../../agent-session-journal/context-epochs/journal-stop-turn-end'
import { bindOrdinaryOwnerQueuedDestination } from '../delivery/structured-agent-session-owner-queue'
import type { StructuredAgentSessionMutationContext } from './structured-agent-session-mutation-context'
import * as switchRecord from '../../../runtime/agent-session/records/agent-session-record-provider-switch'
import {
  holdProviderSwitchQueuedTurns,
  pickedSendTakenBack
} from '../delivery/structured-agent-session-queued-pause'
import {
  buildProviderSwitchHandoff,
  hasConversationHistorySinceClear,
  queuedPickPermissionMode
} from './structured-agent-session-provider-handoff'

export type ProviderSwitchHostContext = Pick<
  StructuredAgentSessionMutationContext,
  | 'deps'
  | 'sessions'
  | 'serialize'
  | 'openConversation'
  | 'publish'
  | 'advanceSubscriberFence'
  | 'publishWorkChanged'
  | 'readChildWork'
  | 'childWorkOpen'
  | 'readStopping'
  | 'stopAgent'
  | 'now'
> & {
  startFlights?: StructuredAgentSessionMutationContext['startFlights']
  reconcileLeases?: (sessionId?: string) => Promise<unknown>
}

export function hostSupportsTargetAgent(
  deps: Pick<StructuredAgentSessionHostDeps, 'agents' | 'adapter'>,
  record: AgentSessionRecord,
  agent: StructuredAgentId
): boolean {
  return (
    deps.agents.definition(agent) !== null &&
    adapterSupportsCreateIfDeclared(deps.adapter, record.location, agent)
  )
}

export async function sessionOwesWorkForProviderSwitch(
  context: ProviderSwitchHostContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  idleOnly?: true
): Promise<boolean> {
  if (
    context.startFlights?.get(sessionId) ||
    (!idleOnly && (await context.readStopping(sessionId))) ||
    session.child?.phase === 'starting' ||
    session.child?.close
  ) {
    return true
  }
  if (idleOnly) {
    // An idle switch can use live work and stop settlement without projecting transcript previews.
    const stop = await session.journal.stopMarks.latest()
    if (stop?.settle?.settling && stopIsAPersons(stop.event.reason)) {
      return true
    }
  }
  const workHost = { store: context.deps.store, sessions: context.sessions }
  const { state } = await readHostStructuredAgentSessionWork(workHost, sessionId, { kind: 'state' })
  if (
    state.activeTurn !== null ||
    state.owedEnteredSubmissions.length > 0 ||
    state.commandAdmission.promptPending
  ) {
    return true
  }
  return structuredAgentSessionChildOwesWork({
    currentWork: () =>
      readHostStructuredAgentSessionWork(workHost, sessionId, { kind: 'child-work' }),
    childWork: () => context.readChildWork(sessionId),
    childWorkOpen: () => context.childWorkOpen(sessionId),
    // A worker's open Dispatch survives the switch, as it survives idle-child eviction: only live
    // child work holds the agent. Counted, a worker could never switch until it reported.
    providerHoldsDispatch: () =>
      context.deps.adapter.holdsDispatch?.(sessionId) === true ||
      (session.child?.heldSends?.()?.size ?? 0) > 0
  })
}

export async function commitProviderSwitchOnRecord(
  context: ProviderSwitchHostContext,
  sessionId: string,
  session: StructuredAgentSessionHostSession,
  record: AgentSessionRecord,
  target: {
    provider: StructuredAgentId
    accountHome: AgentSessionAccountHome
    options?: Record<string, string>
    permissionMode?: string
    operationId?: string
    /** Holds pre-switch sends at the boundary even for a receipted switch. */
    holdQueued?: true
  }
): Promise<AgentSessionRecord> {
  const now = context.now()
  const hasHistory = await hasConversationHistorySinceClear(
    session.journal,
    record.lease.runtimeFence
  )
  const previousHandoff =
    !target.operationId && switchRecord.isProviderHandoffBoundaryIntact(record)
      ? record.providerHandoff
      : undefined
  const fromProvider = previousHandoff?.fromProvider ?? record.provider
  const restorePrevious =
    !target.operationId &&
    switchRecord.canRestorePreviousProviderHandleChain(record, target.provider, target.accountHome)
  const hadDividerId = previousHandoff?.dividerItemId
  const dividerItemId = target.operationId
    ? `${IDLE_PROVIDER_SWITCH_DIVIDER_PREFIX}${record.lease.runtimeFence}`
    : hasHistory && fromProvider !== target.provider
      ? (hadDividerId ?? `harness-switch:${session.journal.cursor().sequence}`)
      : undefined
  const switchBoundaryOperationId = target.operationId ?? `switch:${now}:${target.provider}`
  const handoff =
    hasHistory && !restorePrevious
      ? buildProviderSwitchHandoff({
          record,
          previousHandoff,
          fromProvider,
          targetProvider: target.provider,
          dividerItemId,
          switchBoundaryOperationId,
          now
        })
      : undefined
  // Hold pre-switch queued submissions/cards before committing the switch so a failed hold never leaves them runnable on the new provider.
  const heldQueuedTurns =
    (!target.operationId || target.holdQueued === true) &&
    (await holdProviderSwitchQueuedTurns(session.journal, record))
  // Use physicalCursor so imported transcripts match the physical epoch stored on queued cards.
  const switchedAtPosition = session.journal.physicalCursor()
  const updated = await context.deps.store.updateRecord(sessionId, {
    kind: 'commit-provider-switch',
    commit: {
      provider: target.provider,
      accountHome: target.accountHome,
      options: target.options,
      permissionMode: target.permissionMode,
      handoff,
      ...(restorePrevious ? { restorePrevious: true } : { switchBoundaryOperationId }),
      switchedAtPosition,
      ...(target.operationId && dividerItemId
        ? {
            idleSwitch: {
              operationId: target.operationId,
              dividerItemId,
              position: switchedAtPosition
            }
          }
        : {}),
      now
    }
  })
  if (target.operationId) {
    context.advanceSubscriberFence?.(sessionId, updated.lease.runtimeFence)
  }
  const conversation = context.deps.store.getConversation(sessionId)
  if (conversation) {
    session.params = attachParamsForRecord(conversation, {
      clientOperationId: session.params.envelope.clientOperationId,
      expectedRuntimeFence: updated.lease.runtimeFence
    })
  }
  let publishedJournal = heldQueuedTurns
  if (dividerItemId) {
    await appendHarnessSwitchDivider(session.journal, {
      dividerItemId,
      fromProvider,
      toProvider: target.provider,
      toModel: target.options?.model,
      fence: updated.lease.runtimeFence
    })
    publishedJournal = true
  } else if (hadDividerId && fromProvider === target.provider) {
    await session.journal.appendTombstone(
      { provider: 'knotport', clientMessageId: hadDividerId },
      { fence: updated.lease.runtimeFence }
    )
    publishedJournal = true
  }
  if (publishedJournal) {
    context.publish(sessionId, session.journal)
  }
  context.publishWorkChanged(sessionId)
  return updated
}

/** Applies a staged pendingProviderSwitch once the previous harness's turn has finished. */
export async function commitPendingStructuredAgentSessionProviderSwitch(
  context: ProviderSwitchHostContext,
  sessionId: string,
  options?: { reconcile?: boolean }
): Promise<boolean> {
  let record = context.deps.store.getRecord(sessionId)
  const session = context.sessions.get(sessionId)
  if (record && session && (await ensureCommittedProviderSwitchDivider(session.journal, record))) {
    context.publish(sessionId, session.journal)
  }
  if (!record?.pendingProviderSwitch || !session) {
    return false
  }
  // Unreleased, a switch staged by an earlier build is dropped and the chat stays on its agent, as
  // it does when a Stop, restart or failure took a picked send back.
  // An owner's receipted in-place switch commits under its own release; picks need the broad one.
  if (
    (!record.pendingProviderSwitch.operationId &&
      !(context.deps.isProviderSwitchReleased?.() ?? isAgentSessionProviderSwitchReleased())) ||
    !hostSupportsTargetAgent(context.deps, record, record.pendingProviderSwitch.provider) ||
    (await pickedSendTakenBack(session.journal, record.pendingProviderSwitch))
  ) {
    await context.deps.store.updateRecord(sessionId, {
      kind: 'clear-pending-provider-switch',
      now: context.now()
    })
    context.publishWorkChanged(sessionId)
    return false
  }
  // After a crash during a running turn, reconcile the dead live lease and resettle interrupted
  // sends before checking whether work is still owed so the staged switch can commit cleanly.
  if (
    options?.reconcile &&
    !session.child &&
    record.lease.unreconciled &&
    context.reconcileLeases
  ) {
    await context.reconcileLeases(sessionId)
    await resettleOpenStructuredAgentSessionConversation(context.deps, sessionId, session)
    record = context.deps.store.getRecord(sessionId)
    if (!record?.pendingProviderSwitch) {
      return false
    }
  }
  if (await sessionOwesWorkForProviderSwitch(context, sessionId, session)) {
    return false
  }
  if (session.child) {
    await context.stopAgent(sessionId, { cause: 'evict', resting: true })
  }
  const latest = context.deps.store.getRecord(sessionId)
  const pending = latest?.pendingProviderSwitch
  if (
    !latest ||
    !pending ||
    latest.rewind?.phase === 'prepared' ||
    latest.rewind?.phase === 'provider-succeeded' ||
    session.child !== null ||
    latest.lease.ownerProcess !== null ||
    latest.lease.claimStatus !== 'released' ||
    (await sessionOwesWorkForProviderSwitch(context, sessionId, session))
  ) {
    return false
  }
  if (pending.forSubmission) {
    const selection = await session.journal.reads.submission(pending.forSubmission)
    const queuedId = selection?.queuedMessageId
    const card = queuedId ? await session.journal.queuedMessages.get(queuedId) : undefined
    if (card) {
      await bindOrdinaryOwnerQueuedDestination(
        latest,
        session.journal.cursor().epoch,
        card,
        pending
      )
    }
  }
  await commitProviderSwitchOnRecord(context, sessionId, session, latest, {
    provider: pending.provider,
    accountHome: pending.accountHome,
    options: pending.options,
    ...(pending.operationId ? { operationId: pending.operationId, holdQueued: true as const } : {}),
    // A live downgrade after a queued pick staged holds through its commit.
    permissionMode: pending.forSubmission
      ? queuedPickPermissionMode(pending.provider, pending.permissionMode, latest.permissionMode)
      : pending.permissionMode
  })
  return true
}
