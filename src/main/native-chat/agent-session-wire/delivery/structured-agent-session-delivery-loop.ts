import { brokerReconnectRejection } from './structured-agent-session-fresh-input-admission'
import * as Delivery from './structured-agent-session-delivery-loop-deps'
// Accept sends separately, then derive each delivery step from journal/child state. Wait outside
// serialization for startup/readiness/provider calls so acceptance and Stop stay responsive.
// Recover earlier-process queued sends before any handover; running commands block input.

import { beginStructuredAgentSessionInputHandover } from './structured-agent-session-input-handover'
import { agentSessionFailureFact } from '../../../../shared/agent-session/failures/agent-session-failure'
import type { StructuredAgentSessionProviderChildIdentity } from '../host/structured-agent-session-host-types'
import * as StartFailure from '../startup/structured-agent-session-start-failure-row'
import type { StructuredAgentSessionPendingHandover } from './structured-agent-session-handover'
import * as Opening from './structured-agent-session-opening-send'
import { structuredAgentSessionCommandRunning } from '../operations/structured-agent-session-command-turn'
import { holdRestartedStructuredAgentSessionSends } from '../termination/structured-agent-session-host-lifetime'
import { structuredAgentSessionEndedChildFailure } from '../termination/structured-agent-session-ended-child-failure'
import { waitsForCodexTurnOptions } from '../options/structured-agent-session-message-options'
import { sameProviderChild } from '../host/structured-agent-session-provider-child'
import { DeliveryProgress } from './structured-agent-session-delivery-progress'
import * as Selection from './structured-agent-session-input-selection'

export class StructuredAgentSessionDeliveryLoop {
  private readonly running = new Map<string, DeliveryProgress>()
  private readonly runs = new Map<string, Promise<void>>()
  private readonly brokerWaits = new Map<string, NodeJS.Timeout>()
  private disposed = false

  constructor(private readonly deps: Delivery.StructuredAgentSessionDeliveryLoopDeps) {}

  isRunning(sessionId: string): boolean {
    return this.running.has(sessionId)
  }

  dispose(): void {
    this.disposed = true
    for (const timer of this.brokerWaits.values()) {
      clearTimeout(timer)
    }
    this.brokerWaits.clear()
    const ids = [...this.running.keys()]
    this.running.clear()
    ids.forEach((id) => this.deps.activityChanged?.(id))
    this.deps.deliveryOrder.dispose()
  }

  /** Wake under serialization; re-read existing loops next step. Resolve when delivery parks; never reject. */
  wake(sessionId: string): Promise<void> {
    if (this.disposed) {
      return Promise.resolve()
    }
    clearTimeout(this.brokerWaits.get(sessionId))
    this.brokerWaits.delete(sessionId)
    this.running.get(sessionId)?.woke()
    if (this.running.has(sessionId)) {
      return this.runs.get(sessionId) ?? Promise.resolve()
    }
    const progress = new DeliveryProgress()
    this.running.set(sessionId, progress)
    this.deps.activityChanged?.(sessionId)
    const run = this.run(sessionId, progress).finally(() => {
      if (this.runs.get(sessionId) === run) {
        this.runs.delete(sessionId)
        if (this.running.get(sessionId) === progress) {
          this.stop(sessionId)
        }
      }
    })
    this.runs.set(sessionId, run)
    return run
  }

  private async run(sessionId: string, progress: DeliveryProgress): Promise<void> {
    // Only this run's current owner may act; a stopped or replaced run reads 'stop'.
    const owned = <T>(task: () => Promise<T>) =>
      this.deps.serialize(sessionId, async () =>
        this.running.get(sessionId) === progress ? task() : ('stop' as const)
      )
    try {
      for (;;) {
        const prepared = await this.deps.trackStart(owned(() => this.prepare(sessionId, progress)))
        if (prepared === 'stop') {
          return
        }
        if (prepared === 'continue') {
          continue
        }
        if ('start' in prepared) {
          // Outside the serialize: sends are accepted while the agent starts.
          const completed = await prepared.start.outcome.then(
            () => true,
            (error: unknown) => {
              this.deps.logger.warn('waiting for an agent start failed', {
                scope: 'delivery-loop-start',
                sessionId,
                error
              })
              return false
            }
          )
          if (!completed) {
            await owned(async () => this.stop(sessionId)).catch((error: unknown) =>
              this.deps.logger.warn('parking delivery after a failed start failed', {
                scope: 'delivery-loop-start',
                sessionId,
                error
              })
            )
            return
          }
          // The flight settled its requester; joiners rederive their own work.
          continue
        }
        if (prepared.readiness) {
          await prepared.readiness.wait()
        }
        await prepared.before
        const handed = await owned(() =>
          this.handOver(
            sessionId,
            prepared.awaited,
            prepared.clientMessageId,
            prepared.readiness !== null
          )
        )
        if (handed === 'stop') {
          return
        }
        if (handed !== 'continue') {
          // Track the external provider call and settlement so quit waits after abort.
          await this.deps.trackStart(
            handed.run((resolve) => this.deps.serialize(sessionId, resolve))
          )
        }
      }
    } catch (error) {
      this.deps.logger.warn('delivering a queued message failed', {
        scope: 'delivery-loop',
        sessionId,
        error
      })
      const cause = { hostFault: true } as const
      await owned(async () => {
        try {
          const session = this.deps.sessions.get(sessionId)
          const selected = session && (await StartFailure.oldestQueuedSubmission(session))
          await Delivery.failStructuredAgentSessionDelivery(
            this.deps,
            sessionId,
            { startKey: null, cause },
            selected?.clientMessageId ?? null
          )
        } finally {
          this.stop(sessionId)
        }
      }).catch((failure: unknown) => {
        // Keep failed-settlement leftovers for the next accept/open recovery.
        this.deps.logger.warn('recording a failed delivery failed', {
          scope: 'delivery-loop-fail',
          sessionId,
          error: failure
        })
      })
    }
  }

  private async prepare(
    sessionId: string,
    progress: DeliveryProgress
  ): Promise<Delivery.StructuredAgentSessionPreparedDelivery> {
    const session = this.deps.sessions.get(sessionId)
    await this.deps.deliveryOrder.reconcile(sessionId, session?.journal)
    // A step that proved no change since the last one would repeat forever; park until a commit or wake.
    if (!session || this.disposed || progress.decide(sessionId, this.deps).kind === 'park') {
      return this.stop(sessionId)
    }
    // Retry failed open recovery before delivery; never hand over earlier-process sends.
    await holdRestartedStructuredAgentSessionSends(
      this.deps.logger,
      sessionId,
      session.journal,
      this.deps.conversationFence(sessionId)
    )
    if (!(await this.deps.closeWhatTheUserClosed(sessionId))) {
      return this.stop(sessionId)
    }
    // Commands block while their child lives; ended command commits wake delivery again.
    const work = await this.deps.currentWork(sessionId)
    const oldest = await Selection.selectableStructuredSubmission(session.journal, work)
    if (!oldest || (session.child && work && structuredAgentSessionCommandRunning(work))) {
      return this.stop(sessionId)
    }
    const failedStart = await StartFailure.startThatFailedWhileQueued(session, oldest)
    if (failedStart) {
      return Delivery.failStructuredAgentSessionDelivery(
        this.deps,
        sessionId,
        failedStart,
        oldest.clientMessageId
      )
    }
    if (
      (await this.deps.commitPendingProviderSwitch?.(sessionId)) ||
      (this.deps.record(sessionId)?.pendingProviderSwitch &&
        this.deps.sessions.get(sessionId)?.child)
    ) {
      return this.stop(sessionId)
    }
    if ((await this.deps.enforceQueuedPermission?.(sessionId, oldest)) === false) {
      return this.stop(sessionId)
    }
    if (this.deps.startFlights?.get(sessionId)) {
      return { start: await progress.claim(sessionId, this.deps, oldest.clientMessageId) }
    }
    if (session.child && !session.child.close && this.deps.adapter.brokerRefresh?.(sessionId)) {
      const refresh = await this.deps.launchToolsRefreshDue?.(sessionId, oldest.clientMessageId)
      if (refresh === 'reconnect' || oldest.steerIntoTurnItemId) {
        await session.journal.resolveDispatch({
          clientMessageId: oldest.clientMessageId,
          fence: session.child.fence,
          ...brokerReconnectRejection()
        })
        return 'continue'
      }
      if (refresh === 'busy') {
        // Leave the submission on disk, before handover. Journal wakes resume immediately.
        // Some providers finish background work without committing a journal event.
        const timer = setTimeout(() => void this.wake(sessionId), 500)
        timer.unref()
        this.brokerWaits.set(sessionId, timer)
        return this.stop(sessionId)
      }
    }
    await this.deps.retireOutgrownChild(sessionId, undefined, oldest)
    const child = this.deps.sessions.get(sessionId)?.child
    if (!child || child.close) {
      return { start: await progress.claim(sessionId, this.deps, oldest.clientMessageId) }
    }
    return Opening.preparedStructuredSessionHandover(this.deps, sessionId, child, oldest)
  }

  private async handOver(
    sessionId: string,
    awaited: StructuredAgentSessionProviderChildIdentity,
    clientMessageId: string,
    waited: boolean
  ): Promise<'continue' | 'stop' | StructuredAgentSessionPendingHandover> {
    const session = this.deps.sessions.get(sessionId)
    if (!session || this.disposed) {
      return this.stop(sessionId)
    }
    // Child identity may change during external readiness waits.
    const { child } = session
    const awaitedChild = child && sameProviderChild(child, awaited) ? child : null
    if (!awaitedChild) {
      const ended = session.lastEndedChild
      const endedFailure = ended ? structuredAgentSessionEndedChildFailure(ended) : undefined
      // User Stop/close is not start failure; re-derive after closed-send settlement.
      if (endedFailure === null) {
        return 'continue'
      }
      return Delivery.failStructuredAgentSessionDelivery(
        this.deps,
        sessionId,
        {
          startKey: awaited.generation,
          cause: endedFailure ??
            // Gone with no end observed: nothing says the provider stopped.
            { failure: agentSessionFailureFact('startFailed') }
        },
        clientMessageId
      )
    }
    // Stop may take the lane during readiness; recheck before steering into work it is ending.
    // A kept agent that ended before this acquisition takes no send: its exit wakes a fresh start.
    if (
      (await this.deps.stopping(sessionId)) ||
      awaitedChild.phase !== 'ready' ||
      (awaitedChild.generation !== null &&
        this.deps.adapter.endedBeforeAcquire?.(sessionId, awaitedChild.generation))
    ) {
      return this.stop(sessionId)
    }
    // Opening turns must exist before follow-ups join them.
    const work = await this.deps.currentWork(sessionId)
    const { fence } = awaitedChild
    const next = await Opening.structuredAgentSessionNextHandover(
      session,
      fence,
      this.deps.readWork(sessionId),
      sessionId,
      work
    )
    if (!next) {
      return this.stop(sessionId)
    }
    if ((await this.deps.enforceQueuedPermission?.(sessionId, next)) === false) {
      return this.stop(sessionId)
    }
    if (waited || (await this.deps.childOnOtherAccount?.(sessionId))) {
      // Verify awaited-child identity before rechecking launch permissions or account selection.
      await this.deps.retireOutgrownChild(sessionId, undefined, next)
      if (session.child !== awaitedChild || awaitedChild.close) {
        return 'continue'
      }
    }
    if (
      await waitsForCodexTurnOptions(
        this.deps.record(sessionId),
        session.journal,
        next,
        awaitedChild,
        this.deps.adapter
      )
    ) {
      return this.stop(sessionId)
    }
    if (session.child !== awaitedChild || awaitedChild.close) {
      return 'continue'
    }
    const pending = await beginStructuredAgentSessionInputHandover(
      this.deps,
      sessionId,
      session,
      awaitedChild,
      next,
      () => this.disposed
    )
    return pending ?? 'continue'
  }

  /** Clear under serialization so the next accept can wake a new loop. */
  private stop(sessionId: string): 'stop' {
    this.running.delete(sessionId)
    this.deps.activityChanged?.(sessionId)
    this.deps.deliveryOrder.parkSends(sessionId)
    return 'stop'
  }
}
