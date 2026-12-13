// StructuredAgentRuntimeAdapter for cloud-backed OpenAI Dots Bots.
import { randomUUID } from 'node:crypto'
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import type {
  AgentSessionProcessIdentity,
  AgentSessionRecord
} from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import {
  isNativeLocalLocation,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import { providerTimelineSink } from '../native-chat/agent-session-timeline/provider-timeline-plan'
import type { StructuredAgentSessionLogger } from '../native-chat/agent-session-wire/host/structured-agent-session-logger'
import type {
  AgentSessionAcquisition,
  StructuredAgentSessionAcquireInput,
  StructuredAgentSessionAdapter,
  StructuredAgentSessionLifecycleEvent
} from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { AgentSessionPreSpawnError } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import type {
  StructuredAgentSessionProviderOpenInput,
  StructuredAgentSessionProviderOpenResult
} from '../native-chat/agent-session-wire/startup/structured-agent-session-provider-open-contract'
import type { StructuredAgentRuntimeAdapter } from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import { resolveOpenAiDotsApiKey } from './openai-dots-api-key-store'
import { OpenAiDotsClient, type OpenAiDotsTransport } from './openai-dots-client'
import {
  createOpenAiDotsLiveSession,
  openOpenAiDotsSession,
  persistOpenAiDotsHandle,
  resolveOpenAiDotsPromptResponse,
  teardownOpenAiDotsSession,
  withdrawOpenAiDotsPendingApprovals
} from './openai-dots-session-lifecycle'
import {
  activeOpenAiDotsModelName,
  extractUserMessageText,
  hasUnsupportedOpenAiDotsAttachment,
  rejectOpenAiDotsDispatch,
  type OpenAiDotsLiveSession,
  type OpenAiDotsResolvedSessionConfig
} from './openai-dots-session-types'
import { executeOpenAiDotsTurn } from './openai-dots-turn-runner'

export {
  OPENAI_DOTS_RUNTIME_METADATA,
  OPENAI_DOTS_STRUCTURED_AGENT,
  OPENAI_DOTS_TRANSPORT_NAME
} from './openai-dots-runtime-metadata'
export type { OpenAiDotsResolvedSessionConfig } from './openai-dots-session-types'

export type OpenAiDotsStructuredSessionAdapterDeps = {
  transport?: OpenAiDotsTransport
  resolveApiKey?: (botId?: string) => Promise<{ apiKey: string | null; source: string | null }>
  readRecord: (sessionId: string) => AgentSessionRecord | null
  resolveSessionConfig?: (
    record: AgentSessionRecord
  ) => Promise<OpenAiDotsResolvedSessionConfig> | OpenAiDotsResolvedSessionConfig
  resolveInstructions?: (
    record: AgentSessionRecord,
    launchDirectory: string
  ) => Promise<string | null>
  persistResumePoint?: (input: {
    sessionId: string
    fence: number
    handle: AgentSessionProviderHandleLink['handle']
  }) => Promise<void>
  onLifecycle: (event: StructuredAgentSessionLifecycleEvent) => void
  logger: StructuredAgentSessionLogger
}

export class OpenAiDotsStructuredSessionAdapter implements StructuredAgentRuntimeAdapter {
  private readonly sessions = new Map<string, OpenAiDotsLiveSession>()
  private readonly transport: OpenAiDotsTransport
  private readonly resolveApiKey: NonNullable<
    OpenAiDotsStructuredSessionAdapterDeps['resolveApiKey']
  >

  constructor(private readonly deps: OpenAiDotsStructuredSessionAdapterDeps) {
    this.transport = deps.transport ?? new OpenAiDotsClient()
    this.resolveApiKey = deps.resolveApiKey ?? resolveOpenAiDotsApiKey
  }

  supportsLocation = isNativeLocalLocation
  supportsCreate: NonNullable<StructuredAgentSessionAdapter['supportsCreate']> = (
    location,
    agent
  ) => agent === 'openai-dots' && this.supportsLocation(location)

  async acquire(input: StructuredAgentSessionAcquireInput): Promise<AgentSessionAcquisition> {
    const sessionId = input.identity.sessionId
    if (this.sessions.has(sessionId)) {
      throw new AgentSessionPreSpawnError(new Error('OpenAI Dots session already active'))
    }
    if (input.signal?.aborted) {
      throw new AgentSessionPreSpawnError(new Error('OpenAI Dots session closed while starting'))
    }
    const sink = input.events && providerTimelineSink(input.events)
    if (!sink) {
      throw new AgentSessionPreSpawnError(
        new Error('OpenAI Dots structured chat requires the shared timeline sink')
      )
    }
    const record = this.deps.readRecord(sessionId)
    const config: OpenAiDotsResolvedSessionConfig = (record &&
      (await this.deps.resolveSessionConfig?.(record))) ?? {
      confined: sessionId.includes('-confined-')
    }
    const session = createOpenAiDotsLiveSession({
      input,
      sink,
      record,
      config,
      onLaneFailed: (reason) => {
        this.deps.logger.error('OpenAI Dots timeline lane failed', {
          scope: 'openai-dots',
          sessionId,
          reason
        })
        void this.teardown(sessionId, false, reason)
      }
    })
    const processIdentity: AgentSessionProcessIdentity = {
      hostId: LOCAL_EXECUTION_HOST_ID,
      pid: process.pid,
      processStartTimeMs: null,
      spawnToken: input.spawnToken
    }
    await input.onSpawned?.(processIdentity)
    this.sessions.set(sessionId, session)
    return { process: processIdentity, acquisitionGeneration: session.generation }
  }

  open = (
    input: StructuredAgentSessionProviderOpenInput
  ): Promise<StructuredAgentSessionProviderOpenResult> =>
    openOpenAiDotsSession({
      session: this.sessions.get(input.sessionId),
      input,
      transport: this.transport,
      resolveApiKey: this.resolveApiKey,
      logger: this.deps.logger
    })

  dispatch: StructuredAgentSessionAdapter['dispatch'] = async (input) => {
    const session = this.liveSession(input.sessionId, input.fence)
    if (hasUnsupportedOpenAiDotsAttachment(input.body)) {
      return rejectOpenAiDotsDispatch('attachmentInvalid', {
        attachment: { reason: 'unsupportedType' }
      })
    }
    const promptText = extractUserMessageText(input.body)
    if (!promptText) {
      return rejectOpenAiDotsDispatch('emptyMessage')
    }
    input.signal?.throwIfAborted()
    if (input.isCurrent && !input.isCurrent()) {
      return rejectOpenAiDotsDispatch('providerExited')
    }
    input.onInputPreparation?.()
    if (input.executionOptions?.model) {
      session.modelOverride = input.executionOptions.model
    }
    await input.beforeDispatch?.()
    input.onExecutionSnapshot?.()

    const requestedAt = input.requestedAt ?? Date.now()
    const turnId = `turn:${session.generation}:${randomUUID()}`
    session.activeTurnId = turnId
    session.lane.apply([
      { type: 'turn.open', turn: turnId, at: requestedAt },
      { type: 'input.accepted', clientMessageId: input.clientMessageId, requestedAt }
    ])
    const providerIdentity = session.lane.openTurnIdentity
    if (!providerIdentity) {
      session.activeTurnId = null
      return rejectOpenAiDotsDispatch('writeFailed')
    }

    const abortController = new AbortController()
    session.activeAbort = abortController
    const run = executeOpenAiDotsTurn({
      session,
      turnId,
      promptText,
      signal: abortController.signal,
      transport: this.transport,
      resolveApiKey: this.resolveApiKey,
      readRecord: this.deps.readRecord,
      resolveSessionConfig: this.deps.resolveSessionConfig,
      resolveInstructions: this.deps.resolveInstructions,
      persistHandle: (s) =>
        persistOpenAiDotsHandle(s, this.deps.persistResumePoint, this.deps.logger)
    }).finally(() => {
      if (session.activeRun === run) {
        session.activeRun = null
      }
      if (session.activeAbort === abortController) {
        session.activeAbort = null
      }
      if (session.activeTurnId === turnId) {
        session.activeTurnId = null
      }
    })
    session.activeRun = run
    const model = activeOpenAiDotsModelName(session)
    return { state: 'accepted', providerIdentity, ...(model ? { ranOptions: { model } } : {}) }
  }

  cancelTurn: StructuredAgentSessionAdapter['cancelTurn'] = async (input) => {
    const session = this.liveSession(input.sessionId, input.fence)
    const liveTurn = await (input.resolveLiveTurnId?.() ?? session.activeTurnId)
    if (input.turnId !== undefined && input.turnId !== liveTurn) {
      return { cancelled: false }
    }
    if (!session.activeAbort && !session.activeTurnId) {
      return { cancelled: false }
    }
    withdrawOpenAiDotsPendingApprovals(session)
    session.activeAbort?.abort(new Error('OpenAI Dot turn cancelled'))
    return { cancelled: true, ...(liveTurn ? { turnId: liveTurn } : {}) }
  }

  supportsTurnInterrupt = (): boolean => true
  interruptTurn: NonNullable<StructuredAgentSessionAdapter['interruptTurn']> = (input) =>
    this.cancelTurn(input)
  routePromptCancel = (): { kind: 'dismiss' } => ({ kind: 'dismiss' })
  answerPrompt: StructuredAgentSessionAdapter['answerPrompt'] = (input) =>
    resolveOpenAiDotsPromptResponse({
      session: this.liveSession(input.sessionId, input.fence),
      itemId: input.itemId,
      response: input.response,
      commit: input.commit
    })
  dismissPrompt: NonNullable<StructuredAgentSessionAdapter['dismissPrompt']> = (input) =>
    resolveOpenAiDotsPromptResponse({
      session: this.liveSession(input.sessionId, input.fence),
      itemId: input.itemId,
      response: null,
      commit: input.commit
    })
  setOption: StructuredAgentSessionAdapter['setOption'] = async (input) => {
    const session = this.liveSession(input.sessionId, input.fence)
    if (input.key === 'model') {
      session.modelOverride = input.value
      return { model: input.value }
    }
    return undefined
  }
  canSetOptionWhileIdle = (input: { key: string }): boolean => input.key === 'model'
  applyPermissionMode: NonNullable<StructuredAgentSessionAdapter['applyPermissionMode']> = async (
    input
  ) => {
    this.liveSession(input.sessionId, input.fence).permissionMode = input.mode
  }
  runningPermissionMode = (sessionId: string): AgentChatPermissionChoice | undefined =>
    this.sessions.get(sessionId)?.permissionMode
  readOptions: NonNullable<StructuredAgentSessionAdapter['readOptions']> = async (input) => {
    const model = activeOpenAiDotsModelName(this.liveSession(input.sessionId, input.fence))
    return { models: [], current: model ? { model } : {} }
  }
  holdsDispatch = (sessionId: string): boolean => this.sessions.get(sessionId)?.activeRun !== null
  liveTurnId = (sessionId: string): string | null =>
    this.sessions.get(sessionId)?.activeTurnId ?? null
  holdsLiveProviderProcess = (sessionId: string, acquisitionGeneration: string): boolean => {
    const session = this.sessions.get(sessionId)
    return Boolean(session && !session.closed && session.generation === acquisitionGeneration)
  }
  hasOwnedAcquisition = (sessionId: string): boolean => this.sessions.has(sessionId)
  releaseAcquisition = (input: { sessionId: string }): Promise<boolean> =>
    this.closeSession(input.sessionId)
  closeSession = (sessionId: string): Promise<boolean> =>
    this.teardown(sessionId, true, 'OpenAI Dots session closed')
  forceCloseSession = (sessionId: string): Promise<boolean> =>
    this.teardown(sessionId, false, 'OpenAI Dots event sink failed')
  disposeSession: NonNullable<StructuredAgentSessionAdapter['disposeSession']> = (sessionId) =>
    this.closeSession(sessionId)
  acknowledgeSessionRelease = (sessionId: string): void => {
    const session = this.sessions.get(sessionId)
    if (!session || !session.closed) {
      return
    }
    this.sessions.delete(sessionId)
    session.lane.dispose()
  }
  async closeAll(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((sessionId) => this.closeSession(sessionId)))
  }

  private teardown(sessionId: string, requested: boolean, reason: string): Promise<boolean> {
    return teardownOpenAiDotsSession(
      this.sessions.get(sessionId),
      requested,
      reason,
      this.deps.onLifecycle
    )
  }

  private liveSession(sessionId: string, fence: number): OpenAiDotsLiveSession {
    const session = this.sessions.get(sessionId)
    if (!session || session.closed || session.fence !== fence || !session.openedLink) {
      throw new Error('OpenAI Dots session is not live under this fence')
    }
    return session
  }
}
