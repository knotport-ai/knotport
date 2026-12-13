// Turn execution and SSE-to-journal mapping for OpenAiDotsStructuredSessionAdapter.
import {
  agentSessionFailureFact,
  providerDiagnostic
} from '../../shared/agent-session/failures/agent-session-failure'
import type { AgentJournalToolCallItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import {
  boundToolInput,
  JOURNAL_RUNNING_PREVIEW_LIMITS,
  journalToolPayload
} from '../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import type { ProviderTimelineEvent } from '../native-chat/agent-session-timeline/provider-timeline-event'
import type {
  OpenAiDotsApprovalResponseInput,
  OpenAiDotsStreamEvent,
  OpenAiDotsTransport
} from './openai-dots-client'
import {
  awaitOpenAiDotsApprovalDecision,
  finishOpenAiDotsTurnCancelled,
  finishOpenAiDotsTurnFailure,
  openAiDotsFailureFactFromError,
  resolveOpenAiDotsTargetConfig,
  type OpenAiDotsLiveSession,
  type OpenAiDotsResolvedSessionConfig
} from './openai-dots-session-types'

export type ExecuteOpenAiDotsTurnDeps = {
  session: OpenAiDotsLiveSession
  turnId: string
  promptText: string
  signal: AbortSignal
  transport: OpenAiDotsTransport
  resolveApiKey: (botId?: string) => Promise<{ apiKey: string | null; source: string | null }>
  readRecord: (sessionId: string) => AgentSessionRecord | null
  resolveSessionConfig?: (
    record: AgentSessionRecord
  ) => Promise<OpenAiDotsResolvedSessionConfig> | OpenAiDotsResolvedSessionConfig
  resolveInstructions?: (
    record: AgentSessionRecord,
    launchDirectory: string
  ) => Promise<string | null>
  persistHandle: (session: OpenAiDotsLiveSession) => Promise<void>
}

export async function executeOpenAiDotsTurn(deps: ExecuteOpenAiDotsTurnDeps): Promise<void> {
  const { session, turnId, promptText, signal } = deps
  const latestRecord = deps.readRecord(session.sessionId) ?? session.record
  if (latestRecord) {
    session.record = latestRecord
    const latestConfig = await deps.resolveSessionConfig?.(latestRecord)
    if (latestConfig) {
      session.config = latestConfig
    }
  }

  const target = resolveOpenAiDotsTargetConfig(session)
  const systemInstructions =
    latestRecord && deps.resolveInstructions && !session.config.confined
      ? await deps
          .resolveInstructions(latestRecord, latestRecord.launchDirectory ?? '')
          .catch(() => null)
      : null

  const { apiKey } = await deps.resolveApiKey(session.config.botId)
  if (!apiKey) {
    finishOpenAiDotsTurnFailure(
      session,
      turnId,
      agentSessionFailureFact('notSignedIn', {
        detail: providerDiagnostic(
          'No OpenAI API key is configured. Add one in OpenAI Dot settings.',
          'person'
        )
      })
    )
    return
  }

  let nextInput:
    | { kind: 'text'; text: string }
    | { kind: 'approval'; approval: OpenAiDotsApprovalResponseInput } = {
    kind: 'text',
    text: promptText
  }
  let segment = 0

  try {
    while (!signal.aborted && !session.closed) {
      segment += 1
      const streamedTextItems = new Set<string>()
      const openTools = new Map<string, AgentJournalToolCallItem>()
      const queuedApprovals: Extract<OpenAiDotsStreamEvent, { type: 'approval.requested' }>[] = []
      const seenApprovalIds = new Set<string>()
      let latestResponseId: string | null = null
      let completedOutputText: string | undefined
      let streamFailedMessage: string | null = null

      const events = deps.transport.streamTurn(
        {
          apiKey,
          target,
          ...(nextInput.kind === 'text'
            ? { inputText: nextInput.text }
            : { approvalResponse: nextInput.approval }),
          conversationId: nextInput.kind === 'approval' ? null : session.conversationId,
          previousResponseId: session.previousResponseId,
          systemInstructions,
          mcp: {
            attachKnotportMcp: target.attachKnotportMcp,
            confined: session.config.confined,
            cloudApiBaseUrl: session.config.cloudApiBaseUrl,
            permissionMode: session.permissionMode,
            mcpAccessToken: session.config.confined ? null : session.config.mcpAccessToken
          }
        },
        signal
      )

      for await (const event of events) {
        if (signal.aborted || session.closed) {
          break
        }
        switch (event.type) {
          case 'response.started':
            latestResponseId = event.responseId
            if (event.conversationId) {
              session.conversationId = event.conversationId
            }
            break
          case 'tool.started': {
            const body: AgentJournalToolCallItem = {
              kind: 'tool-call',
              name: event.toolName,
              callId: event.callId,
              input:
                event.input === undefined
                  ? null
                  : boundToolInput(event.input, JOURNAL_RUNNING_PREVIEW_LIMITS),
              state: 'running'
            }
            openTools.set(event.callId, body)
            session.lane.apply([
              { type: 'item.open', item: `tool:${turnId}:${segment}:${event.callId}`, body }
            ])
            break
          }
          case 'tool.completed': {
            const prior = openTools.get(event.callId)
            openTools.delete(event.callId)
            const body: AgentJournalToolCallItem = {
              kind: 'tool-call',
              name: event.toolName,
              callId: event.callId,
              input: event.input ?? prior?.input ?? null,
              state: event.isError ? 'failed' : 'completed',
              ...(event.output !== undefined
                ? { output: journalToolPayload(event.output, false) }
                : {})
            }
            session.lane.apply([
              { type: 'item.close', item: `tool:${turnId}:${segment}:${event.callId}`, body }
            ])
            break
          }
          case 'text.delta': {
            const itemKey = `msg:${turnId}:${segment}:${event.itemId}`
            streamedTextItems.add(itemKey)
            session.lane.apply([
              { type: 'text.delta', item: { id: itemKey }, channel: 'assistant', text: event.delta }
            ])
            break
          }
          case 'text.done': {
            const itemKey = `msg:${turnId}:${segment}:${event.itemId}`
            const timelineEvents: ProviderTimelineEvent[] = []
            if (!streamedTextItems.has(itemKey) && event.text) {
              timelineEvents.push({
                type: 'text.delta',
                item: { id: itemKey },
                channel: 'assistant',
                text: event.text
              })
            }
            timelineEvents.push({ type: 'text.close', item: { id: itemKey }, text: event.text })
            streamedTextItems.delete(itemKey)
            session.lane.apply(timelineEvents)
            break
          }
          case 'reasoning.delta':
            session.lane.apply([
              {
                type: 'text.delta',
                item: { id: `reasoning:${turnId}:${segment}:${event.itemId}` },
                channel: 'reasoning',
                text: event.delta
              }
            ])
            break
          case 'approval.requested':
            if (!seenApprovalIds.has(event.approvalRequestId)) {
              seenApprovalIds.add(event.approvalRequestId)
              queuedApprovals.push(event)
            }
            break
          case 'response.completed':
            if (event.responseId) {
              latestResponseId = event.responseId
            }
            if (event.conversationId) {
              session.conversationId = event.conversationId
            }
            completedOutputText = event.outputText
            break
          case 'response.incomplete':
            if (event.responseId) {
              latestResponseId = event.responseId
            }
            break
          case 'response.failed':
          case 'error':
            streamFailedMessage = event.message
            break
        }
      }

      if (signal.aborted || session.closed) {
        finishOpenAiDotsTurnCancelled(session)
        return
      }
      if (streamedTextItems.size > 0) {
        session.lane.apply(
          [...streamedTextItems].map((id) => ({ type: 'text.close' as const, item: { id } }))
        )
      } else if (completedOutputText && queuedApprovals.length === 0) {
        const id = `msg:${turnId}:${segment}:final`
        session.lane.apply([
          { type: 'text.delta', item: { id }, channel: 'assistant', text: completedOutputText },
          { type: 'text.close', item: { id }, text: completedOutputText }
        ])
      }
      if (latestResponseId) {
        session.previousResponseId = latestResponseId
        await deps.persistHandle(session)
      }
      if (streamFailedMessage) {
        finishOpenAiDotsTurnFailure(
          session,
          turnId,
          agentSessionFailureFact('providerResponseFailed', {
            detail: providerDiagnostic(streamFailedMessage, 'person')
          })
        )
        return
      }
      if (queuedApprovals.length > 0) {
        const approval = queuedApprovals[0]!
        const decision = await awaitOpenAiDotsApprovalDecision(session, approval, signal)
        if (signal.aborted || session.closed) {
          finishOpenAiDotsTurnCancelled(session)
          return
        }
        nextInput = {
          kind: 'approval',
          approval: {
            approvalRequestId: approval.approvalRequestId,
            approve: decision.approve,
            ...(decision.reason ? { reason: decision.reason } : {})
          }
        }
        continue
      }
      session.lane.apply([
        { type: 'turn.end', turn: turnId, at: Date.now(), state: 'completed', outcome: 'success' }
      ])
      return
    }
    finishOpenAiDotsTurnCancelled(session)
  } catch (error) {
    if (signal.aborted || session.closed) {
      finishOpenAiDotsTurnCancelled(session)
      return
    }
    finishOpenAiDotsTurnFailure(session, turnId, openAiDotsFailureFactFromError(error))
  }
}
