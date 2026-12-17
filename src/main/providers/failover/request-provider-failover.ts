import { isQuadrantSession } from '../../bots/quadrant-session'
import { providerLimitLedger } from './provider-limit-ledger'
import { classifyProviderLimit } from './provider-limit-classification'
// The two ways a failed chat request reaches failover: an orchestration worker's, and a bot chat's
// (Home or direct chat). Group and Private Mode bot runners fail over inside their own turn loop.
import { isBotAgent } from '../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { ChatRequestError } from '../../runtime/orchestration/workers/turn-stops/chat-worker-error-words'
import { readChatRequestError } from '../../runtime/orchestration/workers/turn-stops/chat-request-error-read'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { requireStructuredHost } from '../../bots/bot-structured-host'
import { resolveStructuredWorkerIdentityForSession } from '../../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-authority'
import { failOverLimitedSession, type SessionFailoverOutcome } from './session-provider-failover'

const NOT_A_LIMIT: SessionFailoverOutcome = { kind: 'not-a-limit' }

/** A worker's failed request, already read by its escalation. */
export async function failOverWorkerRequest(
  runtime: KnotportRuntimeService,
  request: StructuredAgentSessionRequestFailure,
  error: ChatRequestError,
  dispatchIds: readonly string[]
): Promise<SessionFailoverOutcome> {
  // An interruption is a person's or Knotport's own Stop, never a limit.
  const host = getStructuredAgentSessionHost()
  if (request.outcome !== 'failure' || !host) {
    return NOT_A_LIMIT
  }
  return failOverLimitedSession(runtime, host, {
    sessionId: request.sessionId,
    agent: request.agent,
    failureId: request.id,
    error,
    refusedText: await refusedMessageText(host, request),
    answeringText: await failedTurnRequestText(host, request),
    role: { kind: 'worker', dispatchIds }
  })
}

/** A bot chat's failed request: true when failover moved or is retrying the chat. */
export async function failOverBotRequest(
  runtime: KnotportRuntimeService,
  request: StructuredAgentSessionRequestFailure
): Promise<boolean> {
  const { sessionId } = request
  if (
    request.outcome !== 'failure' ||
    sessionId.startsWith('bot-group-member-') ||
    isQuadrantSession(sessionId) ||
    sessionId.startsWith('private-bot-')
  ) {
    return false
  }
  const host = await requireStructuredHost(runtime).catch(() => null)
  const record = host?.deps.store.getRecord(sessionId)
  // A worker started in a bot's folder is the worker path's, never the bot's own chat.
  if (
    !host ||
    !record ||
    !isBotAgent(record.provider) ||
    isOrchestrationWorker(runtime, sessionId)
  ) {
    return false
  }
  const bot = runtime.bots
    .list()
    .find(
      (candidate) => folderWorkspaceKey(candidate.folderWorkspaceId) === record.location.workspaceId
    )
  const error = await readChatRequestError(request).catch(() => null)
  if (!error) {
    return false
  }
  if (!bot || record.provider !== request.agent) {
    // Ordinary chats also inform future launches, without moving a manually selected chat.
    const limit = classifyProviderLimit({ ...error, failureKind: error.kind })
    if (limit) {
      providerLimitLedger.record(
        request.agent,
        limit.kind,
        limit.kind === 'quota' ? limit.resetsAt : undefined
      )
    }
    return false
  }
  const outcome = await failOverLimitedSession(runtime, host, {
    sessionId,
    agent: request.agent,
    failureId: request.id,
    error,
    refusedText: await refusedMessageText(host, request),
    answeringText: await failedTurnRequestText(host, request),
    role: { kind: 'bot', bot }
  })
  return outcome.kind === 'switched' || outcome.kind === 'retrying'
}

function isOrchestrationWorker(runtime: KnotportRuntimeService, sessionId: string): boolean {
  try {
    return (
      resolveStructuredWorkerIdentityForSession(sessionId, runtime.getOrchestrationDb()) !== null
    )
  } catch {
    return false
  }
}

function messageText(body: {
  blocks: readonly { type: string; text?: string }[]
}): string | undefined {
  const text = body.blocks
    .flatMap((block) => (block.type === 'text' && block.text ? [block.text] : []))
    .join('\n')
    .trim()
  return text || undefined
}

/** What a person's refused send said, to send again on the next agent: it never reached the old one.
 *  Another agent's mail is held by its mail lane, which resends it once the chat takes a send. The
 *  failure's own snapshot leaves the message row out, so it is read from the chat. */
async function refusedMessageText(
  host: Pick<StructuredAgentSessionHost, 'conversation'>,
  request: StructuredAgentSessionRequestFailure
): Promise<string | undefined> {
  if (request.kind !== 'refused-send') {
    return undefined
  }
  const conversation = await host.conversation(request.sessionId).catch(() => null)
  const item = await conversation?.journal.reads.item(request.id).catch(() => null)
  return item?.body.kind === 'message' && item.body.from === undefined
    ? messageText(item.body)
    : undefined
}

/** The message a failed turn was answering. The carried conversation leaves out another agent's
 *  mail, such as a worker's brief, so the next agent is told the request itself. */
async function failedTurnRequestText(
  host: Pick<StructuredAgentSessionHost, 'conversation'>,
  request: StructuredAgentSessionRequestFailure
): Promise<string | undefined> {
  if (request.kind !== 'turn') {
    return undefined
  }
  const conversation = await host.conversation(request.sessionId).catch(() => null)
  const turn = await conversation?.journal.reads.item(request.id).catch(() => null)
  const opener = turn?.body.kind === 'turn' ? turn.body.userItemId : undefined
  const item = opener ? await conversation?.journal.reads.item(opener).catch(() => null) : null
  return item?.body.kind === 'message' ? messageText(item.body) : undefined
}
