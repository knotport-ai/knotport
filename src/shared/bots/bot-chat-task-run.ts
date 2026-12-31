// Whether an open item's work is live, and why not when it ended: an item stays In progress until its
// bot moves it, so its row spins only while one of its workers runs (its chat's own row says when the
// chat replies), and says what stopped it once nothing does.
import type { AgentSessionStatusSummary } from '../agent-session/agent-session-wire'
import type { AgentSessionFailureKind } from '../agent-session/failures/agent-session-failure'
import { formatUsageLimitResetClock } from '../agent-session/failures/agent-session-usage-limit'
import type { AgentTurnOutcome } from '../agent-status/lifecycle/agent-turn-outcome'
import { formatAgentTypeLabel } from '../agent-status/presentation/agent-type-label'
import {
  botChatTreeWorkerIsWorking,
  type BotChatTranslate,
  type BotChatTreeChat,
  type BotChatTreeWorker
} from './bot-chat-tree'
import type { ChatTask } from './bot-chat-tasks'
import { usageLimitStopOf, usageLimitStopText, type UsageLimitStop } from './bot-usage-limit-stop'

/** How a session's latest turn stands, as its host's status feed says. */
export type ChatTaskSessionFacts = {
  agent: string
  /** Its turn runs or waits on a prompt. */
  live: boolean
  /** The settled turn's verdict; absent while live or when unknown. */
  outcome?: AgentTurnOutcome
  failureKind?: AgentSessionFailureKind
  /** Stopped on its usage limit while that limit holds. */
  usageLimit?: UsageLimitStop
}

export type ChatTaskRunReason =
  | ({ kind: 'usage-limit'; agent: string } & UsageLimitStop)
  | { kind: 'start-failed'; agent: string | null }
  | { kind: 'turn-failed'; agent: string | null }
  | { kind: 'workers-failed'; failed: number; total: number }
  | { kind: 'interrupted'; agent: string | null }
  | { kind: 'cancelled' }
  /** Every worker it started ended, none failed, and it is still open. */
  | { kind: 'workers-ended' }

type FailedRunReason = Extract<
  ChatTaskRunReason,
  { kind: 'start-failed' | 'turn-failed' | 'workers-failed' }
>

export type ChatTaskRun =
  | { kind: 'running' }
  /** Nothing to add to its status: its workers rest or wait on someone, or it has none. */
  | { kind: 'quiet' }
  | { kind: 'failed'; reason: FailedRunReason }
  | { kind: 'stopped'; reason: Exclude<ChatTaskRunReason, FailedRunReason> }

const RUNNING: ChatTaskRun = { kind: 'running' }
const QUIET: ChatTaskRun = { kind: 'quiet' }

/** Failures before the agent ever ran a turn. */
const START_FAILURES: ReadonlySet<AgentSessionFailureKind> = new Set([
  'providerStartFailed',
  'startFailed',
  'cliMissing',
  'launchPreparationFailed',
  'agentCommandNotRunnable',
  'runtimeNotInstalled'
])

export function chatTaskSessionFacts(
  summary: AgentSessionStatusSummary,
  now: number
): ChatTaskSessionFacts {
  const live = summary.status === 'working' || summary.status === 'attention'
  const usageLimit = usageLimitStopOf(summary, now)
  return {
    agent: summary.agent,
    live,
    ...(!live && summary.turnOutcome ? { outcome: summary.turnOutcome } : {}),
    ...(!live && summary.turnFailureKind ? { failureKind: summary.turnFailureKind } : {}),
    ...(usageLimit ? { usageLimit } : {})
  }
}

/** Not ended, but resting on someone (the owner, its bot) or its background task, or out of contact. */
function holdsOpen(worker: BotChatTreeWorker): boolean {
  return (
    worker.state === 'needs-you' ||
    worker.state === 'asking-bot' ||
    worker.state === 'unreachable' ||
    (worker.state === 'running' && worker.waitsOnBackground === true)
  )
}

type FailureReason = Extract<ChatTaskRunReason, { kind: 'start-failed' | 'turn-failed' }>

function failureReason(
  agent: string | null,
  failureKind: AgentSessionFailureKind | undefined,
  neverStarted: boolean
): FailureReason {
  return neverStarted || (failureKind && START_FAILURES.has(failureKind))
    ? { kind: 'start-failed', agent }
    : { kind: 'turn-failed', agent }
}

type UsageLimitReason = Extract<ChatTaskRunReason, { kind: 'usage-limit' }>

function soonestLimit(
  entries: readonly { agent: string | null; facts: ChatTaskSessionFacts | undefined }[]
): UsageLimitReason | null {
  let found: UsageLimitReason | null = null
  for (const { agent, facts } of entries) {
    const stop = facts?.usageLimit
    if (stop && (!found || stop.at < found.at)) {
      found = { kind: 'usage-limit', agent: agent ?? facts.agent, ...stop }
    }
  }
  return found
}

/** An item's run, from its workers and its chat. Only an In progress item has one to show; a stop
 *  or failure of its workers outranks its chat's, which outranks "its workers ended". */
export function chatTaskRun(input: {
  task: Pick<ChatTask, 'state'>
  /** The item's workers, by its worker keys. */
  workers: readonly BotChatTreeWorker[]
  chatLive: BotChatTreeChat['live']
  /** The chat's own session, when its host's feed has it. */
  chatFacts?: ChatTaskSessionFacts
  /** A worker's chat session, when it runs in one the feed has. */
  workerFacts: (worker: BotChatTreeWorker) => ChatTaskSessionFacts | undefined
}): ChatTaskRun {
  if (input.task.state.kind !== 'working') {
    return QUIET
  }
  const { workers } = input
  if (workers.some(botChatTreeWorkerIsWorking)) {
    return RUNNING
  }
  const facts = workers.map((worker) => ({ worker, facts: input.workerFacts(worker) }))
  const limited = soonestLimit(
    facts.map((entry) => ({ agent: entry.worker.agent ?? null, facts: entry.facts }))
  )
  if (limited) {
    return { kind: 'stopped', reason: limited }
  }
  if (workers.some(holdsOpen)) {
    return QUIET
  }
  // Ended failed, or open but idle after its last turn failed.
  const failed = facts.filter(
    ({ worker, facts: own }) =>
      worker.state === 'failed' || (worker.state === 'running' && own?.outcome === 'failure')
  )
  const firstFailure = failed[0]
  if (workers.length === 1 && firstFailure) {
    const { worker, facts: own } = firstFailure
    return {
      kind: 'failed',
      reason: failureReason(
        worker.agent ?? own?.agent ?? null,
        own?.failureKind,
        worker.neverStarted === true
      )
    }
  }
  if (failed.length > 0) {
    return {
      kind: 'failed',
      reason: { kind: 'workers-failed', failed: failed.length, total: workers.length }
    }
  }
  // The chat's turn may be about anything, so it never spins the item; nor has the item stopped yet.
  if (input.chatLive === 'replying') {
    return QUIET
  }
  const chat = input.chatFacts
  if (chat && !chat.live) {
    if (chat.usageLimit) {
      return {
        kind: 'stopped',
        reason: { kind: 'usage-limit', agent: chat.agent, ...chat.usageLimit }
      }
    }
    const failure = chatSessionFailure(chat)
    if (failure) {
      return { kind: 'failed', reason: failure }
    }
    if (chat.outcome === 'interruption') {
      return { kind: 'stopped', reason: { kind: 'interrupted', agent: chat.agent } }
    }
    if (chat.outcome === 'cancellation') {
      return { kind: 'stopped', reason: { kind: 'cancelled' } }
    }
  }
  const ended = workers.length > 0 && workers.every((worker) => worker.state !== 'running')
  return ended ? { kind: 'stopped', reason: { kind: 'workers-ended' } } : QUIET
}

/** Why a chat's own last turn failed, while it is idle; null when it didn't. */
export function chatSessionFailure(facts: ChatTaskSessionFacts | undefined): FailureReason | null {
  return facts && !facts.live && facts.outcome === 'failure'
    ? failureReason(facts.agent, facts.failureKind, false)
    : null
}

/** The row's few words, where its state text goes. */
export function chatTaskRunShortText(t: BotChatTranslate, reason: ChatTaskRunReason): string {
  switch (reason.kind) {
    case 'usage-limit':
      return usageLimitStopText(t, reason)
    case 'start-failed':
      return t('bots.taskRun.startFailedShort', 'Failed to start')
    case 'turn-failed':
      return t('bots.taskRun.turnFailedShort', 'Failed')
    case 'workers-failed':
      return t('bots.taskRun.workersFailedShort', '{{count}} failed', { count: reason.failed })
    case 'interrupted':
      return t('bots.taskRun.interruptedShort', 'Interrupted')
    case 'cancelled':
      return t('bots.taskRun.cancelledShort', 'Stopped')
    case 'workers-ended':
      return t('bots.taskRun.workersEndedShort', 'Nothing running')
  }
}

/** The line under a stopped or failed item: the sentence, with a usage limit's reset kept short
 *  enough to survive a narrow sidebar. */
export function chatTaskRunLineText(t: BotChatTranslate, reason: ChatTaskRunReason): string {
  if (reason.kind !== 'usage-limit') {
    return chatTaskRunText(t, reason)
  }
  // The reset time wraps as one piece.
  const time = formatUsageLimitResetClock(reason.at, Date.now(), undefined, {
    short: true
  }).replace(/\s/g, '\u00a0')
  return reason.auto
    ? t('bots.taskRun.usageLimitContinuesLine', '{{agent}} limit · continues {{time}}', {
        agent: formatAgentTypeLabel(reason.agent),
        time
      })
    : t('bots.taskRun.usageLimitLine', '{{agent}} limit · resets {{time}}', {
        agent: formatAgentTypeLabel(reason.agent),
        time
      })
}

/** The whole sentence, for its tooltip and its spoken label. */
export function chatTaskRunText(t: BotChatTranslate, reason: ChatTaskRunReason): string {
  switch (reason.kind) {
    case 'usage-limit': {
      const time = formatUsageLimitResetClock(reason.at)
      return reason.auto
        ? t('bots.usageLimit.continuesTip', 'Continues automatically at {{time}}', { time })
        : t('bots.usageLimit.hitTip', '{{agent}} hit its usage limit · resets {{time}}', {
            agent: formatAgentTypeLabel(reason.agent),
            time
          })
    }
    case 'start-failed':
      return t('bots.taskRun.startFailed', '{{agent}} failed to start', {
        agent: formatAgentTypeLabel(reason.agent)
      })
    case 'turn-failed':
      return t('bots.taskRun.turnFailed', '{{agent}} stopped with an error', {
        agent: formatAgentTypeLabel(reason.agent)
      })
    case 'workers-failed':
      return t('bots.taskRun.workersFailed', '{{count}} of {{total}} workers failed', {
        count: reason.failed,
        total: reason.total
      })
    case 'interrupted':
      return t('bots.taskRun.interrupted', '{{agent}} was interrupted', {
        agent: formatAgentTypeLabel(reason.agent)
      })
    case 'cancelled':
      return t('bots.taskRun.cancelled', 'Its last turn was stopped')
    case 'workers-ended':
      return t('bots.taskRun.workersEnded', 'Its workers ended; nothing is running')
  }
}
