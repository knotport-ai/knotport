// Open, handle persistence, and teardown helpers for OpenAiDotsStructuredSessionAdapter.
import { randomUUID } from 'node:crypto'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  agentSessionProviderHandleChainHead,
  type AgentSessionProviderHandleLink
} from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { JsonlRpcTimelineLane } from '../jsonl-rpc/timeline-lane'
import type { ProviderTimelineSink } from '../native-chat/agent-session-timeline/provider-timeline-plan'
import type { StructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type {
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionLifecycleEvent
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import {
  AgentSessionPreSpawnError,
  AgentSessionPromptUnavailableError
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type { AgentSessionPromptResponse } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type {
  StructuredAgentSessionProviderOpenInput,
  StructuredAgentSessionProviderOpenResult
} from '../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import type { OpenAiDotsTransport } from './openai-dots-client'
import { OPENAI_DOTS_TRANSPORT_NAME } from './openai-dots-runtime-metadata'
import {
  parseApprovalPromptDecision,
  type OpenAiDotsLiveSession,
  type OpenAiDotsResolvedSessionConfig
} from './openai-dots-session-types'

function decodeResumeState(handle: AgentSessionProviderHandleLink['handle'] | undefined): {
  conversationId: string | null
  previousResponseId: string | null
} {
  if (!handle || handle.transport !== OPENAI_DOTS_TRANSPORT_NAME) {
    return { conversationId: null, previousResponseId: null }
  }
  return {
    conversationId: handle.nativeId.startsWith('conv_') ? handle.nativeId : null,
    previousResponseId:
      handle.resumeCursor?.trim() || (handle.nativeId.startsWith('resp_') ? handle.nativeId : null)
  }
}

export function createOpenAiDotsLiveSession(deps: {
  input: StructuredAgentSessionAcquireInput
  sink: ProviderTimelineSink
  record: AgentSessionRecord | null
  config: OpenAiDotsResolvedSessionConfig
  onLaneFailed: (reason: string) => void
}): OpenAiDotsLiveSession {
  const { input, sink, record, config, onLaneFailed } = deps
  const sessionId = input.identity.sessionId
  const generation = randomUUID()
  const head = record ? agentSessionProviderHandleChainHead(record.providerHandleChain) : null
  const resumed = decodeResumeState(head?.handle)
  return {
    sessionId,
    fence: input.fence,
    generation,
    lane: new JsonlRpcTimelineLane({
      sink,
      sessionId,
      agent: 'openai-dots',
      generation,
      namespace: sessionId,
      pauseReading: () => {},
      resumeReading: () => {},
      onInputAccepted: () => {},
      onFailed: onLaneFailed
    }),
    permissionMode: input.permissionMode ?? 'ask',
    modelOverride: input.options?.model,
    openedLink: null,
    conversationId: resumed.conversationId,
    previousResponseId: resumed.previousResponseId,
    activeTurnId: null,
    activeAbort: null,
    activeRun: null,
    pendingApprovals: new Map(),
    closed: false,
    requestedClose: false,
    publishedExit: false,
    config,
    record
  }
}

export function withdrawOpenAiDotsPendingApprovals(session: OpenAiDotsLiveSession): void {
  for (const [key, pending] of session.pendingApprovals) {
    session.lane.apply([{ type: 'request.withdrawn', request: key }])
    pending.reject(new Error('OpenAI Dot turn cancelled'))
  }
  session.pendingApprovals.clear()
}

export async function openOpenAiDotsSession(deps: {
  session: OpenAiDotsLiveSession | undefined
  input: StructuredAgentSessionProviderOpenInput
  transport: OpenAiDotsTransport
  resolveApiKey: (botId?: string) => Promise<{ apiKey: string | null; source: string | null }>
  logger: StructuredAgentSessionLogger
}): Promise<StructuredAgentSessionProviderOpenResult> {
  const { session, input } = deps
  if (
    !session ||
    session.closed ||
    session.fence !== input.fence ||
    session.generation !== input.acquisitionGeneration
  ) {
    throw new Error('OpenAI Dots session is not active for this startup attempt')
  }
  const mode = input.permissionMode?.()
  if (mode) {
    session.permissionMode = mode
  }

  const { apiKey } = await deps.resolveApiKey(session.config.botId)
  if (!apiKey) {
    throw new AgentSessionPreSpawnError(
      new Error('No OpenAI API key is configured for OpenAI Dots')
    )
  }

  const existingHead = session.record
    ? agentSessionProviderHandleChainHead(session.record.providerHandleChain)
    : null
  let newConversation = false
  let link: AgentSessionProviderHandleLink

  if (
    existingHead &&
    existingHead.handle.transport === OPENAI_DOTS_TRANSPORT_NAME &&
    existingHead.handle.agent === 'openai-dots'
  ) {
    link = {
      linkId: randomUUID(),
      handle: { ...existingHead.handle },
      origin: 'resumed',
      mintedAtFence: input.fence,
      observedAt: Date.now()
    }
  } else {
    newConversation = true
    let conversationId: string | null = null
    try {
      conversationId = await deps.transport.createConversation({
        apiKey,
        apiBaseUrl: session.config.remoteBot?.apiBaseUrl,
        metadata: {
          knotport_session_id: session.sessionId,
          ...(session.config.botId ? { knotport_bot_id: session.config.botId } : {})
        },
        signal: input.signal
      })
    } catch (error) {
      if (input.signal.aborted) {
        throw error
      }
      deps.logger.warn(
        'OpenAI Dots conversation creation unavailable; falling back to response chaining',
        { scope: 'openai-dots', sessionId: session.sessionId, error }
      )
    }
    session.conversationId = conversationId
    link = {
      linkId: randomUUID(),
      handle: {
        transport: OPENAI_DOTS_TRANSPORT_NAME,
        agent: 'openai-dots',
        nativeId: conversationId ?? `dot-session:${session.sessionId}`
      },
      origin: 'created',
      mintedAtFence: input.fence,
      observedAt: Date.now()
    }
  }

  session.openedLink = link
  const activeModel =
    session.modelOverride ??
    session.config.remoteBot?.model ??
    session.config.remoteBot?.remoteAgentId
  return {
    newConversation,
    link,
    reportedOptions: activeModel ? { model: activeModel } : {}
  }
}

export async function persistOpenAiDotsHandle(
  session: OpenAiDotsLiveSession,
  persistResumePoint:
    | ((input: {
        sessionId: string
        fence: number
        handle: AgentSessionProviderHandleLink['handle']
      }) => Promise<void>)
    | undefined,
  logger: StructuredAgentSessionLogger
): Promise<void> {
  if (!persistResumePoint || !session.openedLink) {
    return
  }
  const nativeId =
    session.conversationId ?? session.previousResponseId ?? session.openedLink.handle.nativeId
  const nextHandle: AgentSessionProviderHandleLink['handle'] = {
    transport: OPENAI_DOTS_TRANSPORT_NAME,
    agent: 'openai-dots',
    nativeId,
    ...(session.previousResponseId ? { resumeCursor: session.previousResponseId } : {})
  }
  session.openedLink = { ...session.openedLink, handle: nextHandle }
  await persistResumePoint({
    sessionId: session.sessionId,
    fence: session.fence,
    handle: nextHandle
  }).catch((error: unknown) => {
    logger.warn('Failed to persist OpenAI Dots resume handle', {
      scope: 'openai-dots',
      sessionId: session.sessionId,
      error
    })
  })
}

export async function teardownOpenAiDotsSession(
  session: OpenAiDotsLiveSession | undefined,
  requested: boolean,
  reason: string,
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
): Promise<boolean> {
  if (!session) {
    return true
  }
  session.requestedClose ||= requested
  session.closed = true
  withdrawOpenAiDotsPendingApprovals(session)
  session.activeAbort?.abort(new Error(reason))
  if (session.activeRun) {
    await session.activeRun.catch(() => {})
  }
  if (!session.publishedExit) {
    session.publishedExit = true
    const observedAt = Date.now()
    session.lane.finalize({
      type: 'session.ended',
      verdict: { state: 'interrupted', completedAt: observedAt }
    })
    await session.lane.drained().catch(() => {})
    onLifecycle({
      type: 'ended',
      sessionId: session.sessionId,
      fence: session.fence,
      acquisitionGeneration: session.generation,
      observedAt,
      cause: session.requestedClose ? 'requested-close' : 'unexpected-exit',
      reason
    })
  }
  return true
}

export async function resolveOpenAiDotsPromptResponse(input: {
  session: OpenAiDotsLiveSession
  itemId: string
  response: AgentSessionPromptResponse | null
  commit: () => Promise<void>
}): Promise<void> {
  const { session, itemId, response, commit } = input
  const entry = [...session.pendingApprovals.entries()].find(([key]) =>
    session.lane.isRequestRow(itemId, key)
  )
  if (!entry || entry[1].claimed) {
    throw new AgentSessionPromptUnavailableError(itemId)
  }
  const [key, pending] = entry
  const decision = response
    ? parseApprovalPromptDecision(response)
    : { approve: false, reason: 'Dismissed by user' }
  pending.claimed = true
  try {
    await commit()
    session.pendingApprovals.delete(key)
    pending.resolve(decision)
  } catch (error) {
    pending.claimed = false
    throw error
  }
}
