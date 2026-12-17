import type { RuntimeTerminalCreate } from '../../../../../shared/terminal/runtime/runtime-terminal-create-contract'
import { matchesProcessIncarnation } from '../../terminal-authority/release/worker-terminal-process-liveness'
import type { RuntimeMobileSessionCreateTerminalResult } from '../../../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import {
  sameWorkerPane,
  verifyWorkerPane,
  type WorkerCustody
} from '../launch/worker-resume-custody'
// A terminal worker whose terminal a reboot or a terminal daemon crash took keeps its Dispatch, as a cut
// chat worker does. Under "Resume work on restart" its agent resumes once in its own conversation and the
// Dispatch follows it; without it, the resume is offered to a person beside the cut chats. Only a failed
// or dismissed resume reaches the coordinator, as today's lost-worker alert.

import {
  claimLostWorkerRestart,
  claimWorkerRestartResume,
  isWorkerRestartOffered,
  openWorkerRestartStage,
  WORKER_RESTART_OFFERED_STAGE,
  WORKER_RESTART_RESUMED_STAGE
} from '../../db/worker-dispatch/worker-restart-resume'
import { RestartResumeHolds, type HeldWorker } from './restart-resume-holds'

export {
  RESTART_RESUME_REOPEN_WAIT_MS,
  type TerminalWorkerRestartResumeDeps
} from './restart-resume-holds'

/** How long a pane started again in place has to show its agent before the worker is reported lost. */
export const IN_PLACE_RESTART_RESUME_WAIT_MS = 120_000
/** Held reboot workers reopen once restored terminals are placed, or after this when no window places them. */
export const RESTART_RESUME_STARTUP_WAIT_MS = 120_000

export class TerminalWorkerRestartResume extends RestartResumeHolds {
  private startupSettled = false
  private startupDeadline: { cancel: () => void } | null = null

  /** A held worker is resuming; nothing else reports it. */
  isHeld(dispatchId: string): boolean {
    return this.held.has(dispatchId)
  }

  /** Held, resumed by this start, or waiting on a person: the restart stop report has nothing to say. */
  isResumingThisStart(dispatchId: string): boolean {
    return this.held.has(dispatchId) || this.resumed.has(dispatchId) || this.isOffered(dispatchId)
  }

  /** The terminal is gone with the run that ended: the conversation reopens in a new terminal once
   *  startup has settled. False leaves today's outcome to the caller. */
  holdForReopen(dispatchId: string, fail: () => void): boolean {
    // A pane already starting again in place resumes there; a second terminal would run it twice.
    if (this.held.get(dispatchId)?.inPlace) {
      return true
    }
    const held = this.hold(dispatchId, fail, false)
    if (!held || !this.held.has(dispatchId)) {
      return held
    }
    if (this.startupSettled) {
      void this.reopen(dispatchId)
    } else {
      // A start whose window never finishes placing terminals must not leave the coordinator waiting.
      this.startupDeadline ??= this.deps.setTimer(
        () => this.settleStartup(),
        RESTART_RESUME_STARTUP_WAIT_MS
      )
    }
    return true
  }

  /** The pane is starting again in place after its process vanished with the daemon; the window's
   *  restore resumes the conversation there, which `observePaneAgents` then binds. */
  holdInPlace(
    dispatchId: string,
    paneKey: string,
    lostIncarnation: string | null,
    fail: () => void
  ): boolean {
    if (this.held.has(dispatchId)) {
      return true
    }
    if (!this.hold(dispatchId, fail, true)) {
      return false
    }
    const worker = this.held.get(dispatchId)
    if (!worker) {
      return true
    }
    // An offer outlives a pane that never shows its agent: Resume then reopens it in a new terminal.
    const expire = () => (worker.offered ? this.forget(dispatchId) : this.giveUp(dispatchId))
    worker.inPlace = {
      paneKey,
      lostIncarnation,
      timer: this.deps.setTimer(expire, IN_PLACE_RESTART_RESUME_WAIT_MS)
    }
    // Its agent may have reported before this hold began.
    this.recheckHeldPanes()
    return true
  }

  /** The create can finish after dismissal. Its signal survives removal of the hold.
   * Only a fresh PTY belongs to this launch, even when a reattachment has the same handle. */
  trackRestoredPty(custody: WorkerCustody, paneKey: string, result: RuntimeTerminalCreate) {
    if (
      custody.kind !== 'restart' ||
      result.isReattach ||
      result.agentSessionDisposition === 'adopted' ||
      !result.ptyId
    ) {
      return
    }
    const { signal, db, dispatchId } = custody
    const { handle } = result
    const pane = this.deps.terminalAuthority(handle)
    if (
      pane?.paneKey !== paneKey ||
      (result.paneKey && result.paneKey !== paneKey) ||
      (result.incarnationId &&
        !matchesProcessIncarnation(result.ptyId, result.incarnationId, pane.processIncarnation))
    ) {
      return
    }
    const worker = this.held.get(dispatchId)
    if (worker?.controller.signal === signal) {
      if (worker.inPlace?.lostIncarnation === pane.processIncarnation) {
        return
      }
      worker.pinnedPane ??= pane
    }
    const discard = () => {
      if (this.deps.getDb() !== db) {
        return
      }
      void this.closeOwnedPane(dispatchId, handle, pane)
    }
    if (signal.aborted) {
      discard()
    } else {
      signal.addEventListener('abort', discard, { once: true })
    }
  }

  /** A hook may bind before the create resolves. Otherwise check the exact live process here,
   * then fence the later hook to that process so it cannot claim a replacement. */
  async checkRestoredPane(
    custody: WorkerCustody,
    paneKey: string,
    tab: Pick<
      RuntimeMobileSessionCreateTerminalResult['tab'],
      'terminal' | 'parentTabId' | 'leafId'
    >
  ) {
    const worker = this.held.get(custody.dispatchId)
    const handle = tab.terminal
    try {
      if (
        custody.kind !== 'restart' ||
        custody.signal.aborted ||
        !handle ||
        makePaneKey(tab.parentTabId, tab.leafId) !== paneKey
      ) {
        throw new Error('worker_pane_changed')
      }
      if (worker?.inPlace) {
        const authority = this.deps.terminalAuthority(handle)
        if (
          authority?.paneKey !== paneKey ||
          authority.processIncarnation === worker.inPlace.lostIncarnation
        ) {
          throw new Error('worker_pane_changed')
        }
        worker.pinnedPane ??= authority
        if (!sameWorkerPane(worker.pinnedPane, authority)) {
          throw new Error('worker_pane_changed')
        }
        verifyWorkerPane(this.deps.runtime, custody, worker.claim.worktreeId, paneKey)
      }
    } catch (error) {
      this.giveUp(custody.dispatchId)
      if (handle && worker) {
        await this.closePinned(worker, handle)
      }
      throw error
    }
  }

  /** A person chose Resume on an offered worker: the same once-only resume Resume work on restart runs.
   *  True once its agent is back and owns the Dispatch. */
  async resumeOffered(dispatchId: string, fail: () => void): Promise<boolean> {
    const db = this.deps.getDb()
    const pending = this.held.get(dispatchId)
    // Already resuming from another Resume: that one decides.
    if (!db || (pending && !pending.offered)) {
      return pending?.answer ?? pending !== undefined
    }
    const claim = claimWorkerRestartResume(db, dispatchId, 'accept')
    if (!claim) {
      return openWorkerRestartStage(db, dispatchId) === WORKER_RESTART_RESUMED_STAGE
    }
    if (pending) {
      // Its pane has not shown the agent yet: the answer waits until it does, or it is reported lost.
      delete pending.offered
      pending.answer = new Promise((resolve) => (pending.settled = resolve))
      return pending.answer
    }
    const worker: HeldWorker = { claim, fail, controller: new AbortController() }
    this.held.set(dispatchId, worker)
    const dispatch = db.getDispatchContextById(dispatchId)
    const paneKey = dispatch?.assignee_pane_key ?? ''
    const handle = paneKey ? this.deps.handleForPane(paneKey) : null
    const live = handle ? this.deps.terminalAuthority(handle)?.processIncarnation : undefined
    const bound = live !== undefined && live === dispatch?.process_incarnation
    // Its pane runs its own conversation, bound or restored late: never a second copy, nor another's.
    const inPane = this.deps.paneConversation(paneKey, claim.session.providerSession.id)
    const own = inPane === 'own' || (bound && inPane === 'unknown')
    // A repeat Resume while this one runs shares its answer.
    worker.answer =
      handle && live !== undefined && own
        ? this.bind(dispatchId, worker, handle, { rebind: !bound }).catch(() => {
            this.giveUp(dispatchId)
            return false
          })
        : this.reopen(dispatchId)
    return worker.answer
  }

  /** Startup restoration is done: held terminals reopen now, later ones at once. */
  settleStartup(): void {
    this.startupSettled = true
    this.startupDeadline?.cancel()
    this.startupDeadline = null
    for (const [dispatchId, worker] of this.held) {
      if (!worker.inPlace) {
        void this.reopen(dispatchId)
      }
    }
  }

  /** A pane's process changed: an agent that reported its conversation before then is bound now,
   *  since its hooks report a conversation only when it changes. */
  recheckHeldPanes(): void {
    // Runs on every PTY registration and graph sync; nearly always nothing waits.
    if (this.held.size === 0) {
      return
    }
    const panes = new Set(
      [...this.held.values()].flatMap((worker) => worker.inPlace?.paneKey ?? [])
    )
    this.observePaneAgents(
      [...panes].flatMap((paneKey) =>
        this.deps.paneSessions(paneKey).map((sessionId) => ({ paneKey, sessionId }))
      )
    )
  }

  /** Panes whose agent reported its conversation; a held pane's new process takes its Dispatch. */
  observePaneAgents(sessions: readonly { paneKey: string; sessionId: string }[]): void {
    // Runs on every hook status change; nearly always nothing waits.
    if (this.held.size === 0) {
      return
    }
    const reported = new Set(sessions.map(({ paneKey, sessionId }) => `${paneKey}\0${sessionId}`))
    for (const [dispatchId, worker] of this.held) {
      const inPlace = worker.inPlace
      // Only the worker's own conversation in its own pane takes the Dispatch, not another agent there.
      const own = inPlace && `${inPlace.paneKey}\0${worker.claim.session.providerSession.id}`
      if (!inPlace || !own || !reported.has(own)) {
        continue
      }
      const handle = this.deps.handleForPane(inPlace.paneKey)
      const authority = handle ? this.deps.terminalAuthority(handle) : null
      if (!handle || !authority || authority.processIncarnation === inPlace.lostIncarnation) {
        continue
      }
      inPlace.timer.cancel()
      if (authority.paneKey === inPlace.paneKey) {
        worker.pinnedPane ??= authority
      }
      void this.bind(dispatchId, worker, handle).catch(() => {
        this.giveUp(dispatchId)
        void this.closePinned(worker, handle)
      })
    }
  }

  private isOffered(dispatchId: string): boolean {
    const db = this.deps.getDb()
    return db !== null && isWorkerRestartOffered(db, dispatchId)
  }

  private hold(dispatchId: string, fail: () => void, inPlace: boolean): boolean {
    if (this.held.has(dispatchId)) {
      return true
    }
    const stage = this.deps.resumeWorkOnRestart()
      ? WORKER_RESTART_RESUMED_STAGE
      : WORKER_RESTART_OFFERED_STAGE
    const claim = claimLostWorkerRestart(this.deps.getDb(), dispatchId, stage)
    if (!claim) {
      return false
    }
    if (claim.offered && !claim.previouslyOffered) {
      this.deps.offersChanged()
    }
    // Historical transcripts wait for explicit recovery, even when the old pane rematerializes.
    if (!claim.offered || (inPlace && claim.recovery === 'automatic')) {
      this.held.set(dispatchId, {
        claim,
        fail,
        controller: new AbortController(),
        ...(claim.offered ? { offered: true as const } : {})
      })
    }
    return true
  }
}
