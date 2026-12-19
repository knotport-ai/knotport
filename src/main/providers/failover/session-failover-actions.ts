// The steps failover takes on a chat: move it to the chosen agent, continue it, and say so in it.
import type { BotAgent } from '../../../shared/bot-types'
import type { BotAgentSetup } from '../../../shared/bots/bot-agent-setup'
import { botLaunchSeedOptions } from '../../../shared/bots/bot-launch'
import {
  botProviderDisplayName,
  FAILOVER_CAUSE_WORDS,
  type ProviderFailoverCause
} from '../../../shared/bots/provider-failover'
import { formatUsageLimitResetClock } from '../../../shared/agent-session/failures/agent-session-usage-limit'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { writeStructuredAgentSessionKnotportNote } from '../../native-chat/agent-session-wire/structured-agent-session-knotport-note'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { sendAgentTurn } from '../../runtime/orchestration/turn-delivery/send-agent-turn'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import {
  applyBotProviderFailover,
  switchBotSessionProviderInPlace
} from '../../bots/bot-provider-failover'
import type { SessionFailoverRole } from './session-provider-failover'

const WORKER_CALLER_KEY = 'trusted-local:provider-failover'

export type FailoverHost = Pick<
  StructuredAgentSessionHost,
  'deps' | 'mutations' | 'cancel' | 'conversation' | 'send' | 'waitForSendSettlement'
>

const SWITCH_IDLE_WAIT_MS = 60_000
const SWITCH_RETRY_MS = 2_000
/** Past this, a chat held only by queued mail switches with that mail held for the new agent. */
const IDLE_ONLY_MS = 10_000

export type MoveSessionResult =
  /** The provider may have committed, but this worker request no longer owns the turn. */
  | { moved: boolean; retired: true }
  | { moved: true }
  /** Staged: the switch commits once the chat's current work ends. */
  | { moved: false; staged: boolean; refusal: string }

/** Switches as soon as the failed turn has ended. A switch staged behind a turn still settling would
 *  hold the continue behind it, so it is asked idle-only first; mail queued behind the limited turn
 *  then refuses that, so later attempts let the host commit while holding the queue. */
async function switchWhenIdle(
  sessionId: string,
  committed: () => boolean,
  current: (() => boolean) | undefined,
  attempt: (
    whenBusy: 'idle' | 'after-turn',
    onRefused: (message: string) => void
  ) => Promise<boolean>
): Promise<MoveSessionResult> {
  const started = Date.now()
  let refusal = 'the switch did not answer'
  let staged = false
  for (;;) {
    // A switch can commit while its caller retires. The caller checks turn authority separately.
    if (current && committed()) {
      return { moved: true }
    }
    if (current && !current()) {
      return { moved: false, staged: false, refusal: 'Worker stopped' }
    }
    // A staged change may commit after its account reservation has rolled back.
    const whenBusy = current || Date.now() - started < IDLE_ONLY_MS ? 'idle' : 'after-turn'
    // Once staged, the host commits it when the work ends: only its commit is awaited.
    const accepted = staged
      ? true
      : await attempt(whenBusy, (message) => {
          if (message !== refusal) {
            console.warn('[provider-failover] switch refused, retrying while the chat settles', {
              sessionId,
              refusal: message
            })
          }
          refusal = message
        }).catch((error: unknown) => {
          refusal = error instanceof Error ? error.message : String(error)
          return false
        })
    staged ||= accepted && whenBusy === 'after-turn'
    if (committed()) {
      return { moved: true }
    }
    if (Date.now() - started >= SWITCH_IDLE_WAIT_MS) {
      console.warn('[provider-failover] switch not committed in time', {
        sessionId,
        refusal,
        staged
      })
      return { moved: false, staged, refusal }
    }
    await new Promise((resolve) => setTimeout(resolve, SWITCH_RETRY_MS))
  }
}

/** Switches the chat in place to `target`, carrying its conversation; says why it could not. A
 *  bot's chain step brings its own model and options (`targetLaunch`), which the chat starts on. */
export async function moveSession(
  runtime: KnotportRuntimeService,
  host: FailoverHost,
  input: { role: SessionFailoverRole; sessionId: string; current?: () => boolean },
  from: string,
  target: BotAgent,
  notice: string,
  targetLaunch?: BotAgentSetup['launch']
): Promise<MoveSessionResult> {
  const { role, sessionId } = input
  const record = host.deps.store.getRecord(sessionId)
  const options = role.kind === 'bot' ? botLaunchSeedOptions(targetLaunch) : undefined
  const switched = await switchWhenIdle(
    sessionId,
    () => host.deps.store.getRecord(sessionId)?.provider === target,
    input.current,
    (whenBusy, onRefused) =>
      switchBotSessionProviderInPlace(runtime, host, {
        botId: role.kind === 'bot' ? role.bot.id : 'worker',
        ...(role.kind === 'worker' ? { callerKey: WORKER_CALLER_KEY } : {}),
        sessionId,
        fromAgent: from,
        targetAgent: target,
        notice,
        whenBusy,
        onRefused,
        ...(options ? { options } : {}),
        // A worker keeps the access its coordinator granted for this task.
        ...(role.kind === 'worker' && record?.permissionMode
          ? { permissionMode: record.permissionMode }
          : {})
      })
  )
  if (!switched.moved || role.kind !== 'bot') {
    return switched
  }
  // The bot starts its next chats on the new agent, and its Home moves too when it is another chat.
  await applyBotProviderFailover(runtime, {
    bot: role.bot,
    fromAgent: from as BotAgent,
    targetAgent: target,
    ...(targetLaunch ? { targetLaunch } : {}),
    notice,
    host,
    whenBusy: 'after-turn'
  })
  return switched
}

/** Queues `text` as the chat's next message; the in-place switch prepends the carried conversation. */
export async function continueSession(
  host: FailoverHost,
  sessionId: string,
  text: string,
  operationId = mintAgentSessionOperationId(Date.now())
): Promise<void> {
  const record = host.deps.store.getRecord(sessionId)
  if (!record) {
    return
  }
  const delivery = await sendAgentTurn({
    kind: 'structured-session',
    host,
    sessionId,
    callerKey: WORKER_CALLER_KEY,
    turn: {
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text }] },
      operationId,
      expectedRuntimeFence: record.lease.runtimeFence,
      delivery: 'queue'
    },
    admissionOnly: true
  })
  if (delivery.kind === 'refused') {
    console.warn('[provider-failover] continue was refused', sessionId, delivery)
  }
}

/** The limit stands and the chosen agent could not take the chat yet: why, never "no agent". */
export function moveRefusedNotice(
  agent: string,
  target: string,
  cause: ProviderFailoverCause,
  result: { staged: boolean; refusal: string },
  resetsAt: number | undefined,
  now: number
): string {
  const name = botProviderDisplayName(agent)
  const what = `${name} ${FAILOVER_CAUSE_WORDS[cause]}`
  const reset =
    cause === 'quota' && resetsAt !== undefined
      ? ` ${name} resets ${formatUsageLimitResetClock(resetsAt, now, undefined, { short: true })}.`
      : ''
  const move = result.staged
    ? `Knotport moves this chat to ${botProviderDisplayName(target)} as soon as its current work ends`
    : `Knotport could not move this chat to ${botProviderDisplayName(target)}: ${result.refusal.replace(/[.\s]+$/, '')}`
  return `${what}. ${move}.${reset}`
}

export function exhaustedNotice(
  agent: string,
  cause: ProviderFailoverCause,
  resetsAt: number | undefined,
  now: number
): string {
  const name = botProviderDisplayName(agent)
  const what = `${name} ${FAILOVER_CAUSE_WORDS[cause]}`
  const when =
    cause === 'quota'
      ? resetsAt !== undefined
        ? ` It resets ${formatUsageLimitResetClock(resetsAt, now, undefined, { short: true })}.`
        : ' It gave no reset time.'
      : cause === 'throttle' || cause === 'transient'
        ? ' Send a message in a few minutes to try again.'
        : cause === 'auth'
          ? ' Sign in to it again to keep using it.'
          : ''
  return `${what} and no other agent is available to take over.${when}`
}

export async function writeFailoverNote(
  host: FailoverHost,
  sessionId: string,
  id: string,
  text: string,
  tone: 'notice' | 'warning'
): Promise<void> {
  await writeStructuredAgentSessionKnotportNote(host, sessionId, id, {
    kind: 'status',
    text,
    tone,
    presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION
  }).catch((error: unknown) => console.warn('[provider-failover] note failed', sessionId, error))
}
