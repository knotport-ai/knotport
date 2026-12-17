// A resumed worker its restart cut mid-turn is asked, once, to go on with what it was doing.

import { AGENT_SESSION_RESTART_CONTINUATION_MESSAGE } from '../../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import {
  sameWorkerPane,
  verifyWorkerPane,
  type WorkerCustody,
  type WorkerPane
} from '../launch/worker-resume-custody'
import { isWorkerRestartResumeOpen } from '../../db/worker-dispatch/worker-restart-resume'
import type { TerminalWorkerRestartResumeDeps } from './restart-resume-holds'

/** How long a resumed worker cut mid-turn has to take its continue prompt. */
const RESTART_CONTINUE_BUDGET_MS = 60_000
const RESTART_CONTINUE_RETRY_MS = 2_000

export type ResumedWorker = {
  handle: string
  pane: WorkerPane
  custody: WorkerCustody
  worktreeId: string
  /** Its composer was seen up already, so the prompt goes now. */
  agentReady: boolean
}

/** Sends the continue prompt; a worker that does not take it is reported resting, so mail continues it. */
export async function continueResumedWorker(
  deps: Pick<
    TerminalWorkerRestartResumeDeps,
    | 'getDb'
    | 'terminalAuthority'
    | 'runtime'
    | 'paneConversation'
    | 'waitForAgentReady'
    | 'sendPrompt'
    | 'reportResting'
    | 'reportContinueWithheld'
    | 'setTimer'
  >,
  worker: ResumedWorker
): Promise<void> {
  try {
    const sent = await continueWhenReady(deps, worker)
    if (sent === undefined) {
      return
    }
    if (typeof sent === 'object') {
      // Enter would answer a dialog or submit someone's typing: the coordinator is told to clear it.
      await deps.reportContinueWithheld(worker.custody.dispatchId, worker.handle, sent.withheldFor)
      return
    }
    if (!sent) {
      throw new Error('restart_resume_continue_not_taken')
    }
  } catch (error) {
    console.warn('[orchestration] continuing a resumed terminal worker failed', {
      dispatchId: worker.custody.dispatchId,
      error
    })
    // Its agent is alive in the rebound terminal: the coordinator hears it rests, and mail continues it.
    await deps.reportResting(worker.pane.paneKey).catch(() => undefined)
  }
}

/** A pane started again in place takes input only once its new process is attached and its agent up. */
async function continueWhenReady(
  deps: Parameters<typeof continueResumedWorker>[0],
  { handle, agentReady, pane, custody, worktreeId }: ResumedWorker
): Promise<Awaited<ReturnType<typeof deps.sendPrompt>> | undefined> {
  const { dispatchId, session } = custody
  const deadline = Date.now() + RESTART_CONTINUE_BUDGET_MS
  while (!agentReady && !(await deps.waitForAgentReady(handle, session.agent))) {
    if (Date.now() >= deadline) {
      throw new Error('restart_resume_agent_not_ready')
    }
    await new Promise<void>((resolve) => deps.setTimer(resolve, RESTART_CONTINUE_RETRY_MS))
  }
  // The composer wait can outlive the process, the parent permission or the dispatch.
  // A withdrawn launch is not a failed send to report against a different process.
  if (
    deps.getDb() !== custody.db ||
    !sameWorkerPane(pane, deps.terminalAuthority(handle)) ||
    deps.paneConversation(pane.paneKey, session.providerSession.id) === 'other'
  ) {
    return
  }
  if (agentReady) {
    if (!isWorkerRestartResumeOpen(custody.db, dispatchId)) {
      return
    }
  } else {
    try {
      verifyWorkerPane(deps.runtime, custody, worktreeId, pane.paneKey)
    } catch {
      return
    }
  }
  // Sent once, even when it fails: a send can fail after writing, and a second paste could stack
  // a duplicate turn or double the composer text.
  return deps.sendPrompt(
    handle,
    AGENT_SESSION_RESTART_CONTINUATION_MESSAGE,
    `${dispatchId}:restart-continue`
  )
}
