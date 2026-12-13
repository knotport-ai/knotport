// Shared session state, approval prompt builders, and failure helpers for OpenAI Dots sessions.
import type { AgentChatPermissionChoice } from '../../shared/agent-launch/permissions/agent-chat-permission-mode'
import {
  agentSessionFailureFact,
  providerDiagnostic,
  type AgentSessionFailureFact
} from '../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../shared/agent-session/failures/agent-session-failure-words'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../shared/agent-session/agent-session-attachments'
import type {
  AgentJournalApprovalItem,
  AgentJournalMessageItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionProviderHandleLink } from '../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import type { AgentSessionPromptResponse } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { BotRemoteConfig } from '../../shared/bot-types'
import type { JsonlRpcTimelineLane } from '../jsonl-rpc/timeline-lane'
import { AgentSessionPromptAnswerRejectedError } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter-errors'
import {
  OpenAiDotsHttpError,
  type OpenAiDotsStreamEvent,
  type OpenAiDotsTargetConfig
} from './openai-dots-client'

const DEFAULT_FALLBACK_MODEL = 'gpt-4.1'

export type OpenAiDotsResolvedSessionConfig = {
  botId?: string
  remoteBot?: BotRemoteConfig
  /** Fail-closed: non-owner turns are confined and never receive owner Knotport MCP tools. */
  confined: boolean
  cloudApiBaseUrl?: string | null
  mcpAccessToken?: string | null
}

export type PendingApprovalDecision = {
  approve: boolean
  reason?: string
}

export type PendingApproval = {
  approvalRequestId: string
  toolName: string
  claimed: boolean
  resolve: (decision: PendingApprovalDecision) => void
  reject: (error: Error) => void
}

export type OpenAiDotsLiveSession = {
  sessionId: string
  fence: number
  generation: string
  lane: JsonlRpcTimelineLane
  permissionMode: AgentChatPermissionChoice
  modelOverride?: string
  openedLink: AgentSessionProviderHandleLink | null
  conversationId: string | null
  previousResponseId: string | null
  activeTurnId: string | null
  activeAbort: AbortController | null
  activeRun: Promise<void> | null
  pendingApprovals: Map<string, PendingApproval>
  closed: boolean
  requestedClose: boolean
  publishedExit: boolean
  config: OpenAiDotsResolvedSessionConfig
  record: AgentSessionRecord | null
}

export function extractUserMessageText(body: AgentJournalMessageItem): string {
  return body.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim()
}

export function hasUnsupportedOpenAiDotsAttachment(body: AgentJournalMessageItem): boolean {
  return body.blocks.some(
    (block) =>
      block.type === 'image-ref' ||
      (block.type === 'text' && block.text.includes(`/${AGENT_SESSION_ATTACHMENTS_DIR_NAME}/`))
  )
}

export function rejectOpenAiDotsDispatch(
  kind: 'emptyMessage' | 'providerExited' | 'writeFailed' | 'attachmentInvalid',
  details?: Parameters<typeof agentSessionFailureFact>[1]
) {
  return {
    state: 'rejected' as const,
    ...agentSessionFailureWords(agentSessionFailureFact(kind, details), {
      agentName: 'OpenAI Dot',
      surface: 'rejection'
    })
  }
}

export function activeOpenAiDotsModelName(session: OpenAiDotsLiveSession): string | undefined {
  return (
    session.modelOverride ??
    session.config.remoteBot?.model ??
    session.config.remoteBot?.remoteAgentId
  )
}

export function parseApprovalPromptDecision(
  response: AgentSessionPromptResponse
): PendingApprovalDecision {
  if (response.kind !== 'option') {
    throw new AgentSessionPromptAnswerRejectedError('OpenAI Dot approvals require an option choice')
  }
  if (response.optionId === 'allow') {
    return { approve: true }
  }
  if (response.optionId === 'deny') {
    return { approve: false, ...(response.feedback ? { reason: response.feedback } : {}) }
  }
  throw new AgentSessionPromptAnswerRejectedError(
    `Unknown OpenAI Dot approval option: ${response.optionId}`
  )
}

export function resolveOpenAiDotsTargetConfig(
  session: OpenAiDotsLiveSession
): OpenAiDotsTargetConfig {
  const remote = session.config.remoteBot
  const model = session.modelOverride ?? remote?.model
  return {
    ...(remote?.remoteAgentId ? { remoteAgentId: remote.remoteAgentId } : {}),
    ...(model ? { model } : !remote?.remoteAgentId ? { model: DEFAULT_FALLBACK_MODEL } : {}),
    ...(remote?.instructions ? { instructions: remote.instructions } : {}),
    ...(remote?.apiBaseUrl ? { apiBaseUrl: remote.apiBaseUrl } : {}),
    ...(remote?.attachKnotportMcp !== undefined
      ? { attachKnotportMcp: remote.attachKnotportMcp }
      : {})
  }
}

export function openAiDotsFailureFactFromError(error: unknown): AgentSessionFailureFact {
  if (error instanceof OpenAiDotsHttpError) {
    const kind =
      error.statusCode === 401 || error.statusCode === 403
        ? 'notSignedIn'
        : error.statusCode === 404
          ? 'modelUnavailable'
          : 'providerResponseFailed'
    return agentSessionFailureFact(kind, { detail: providerDiagnostic(error.message, 'person') })
  }
  const message = error instanceof Error ? error.message : String(error)
  return agentSessionFailureFact('providerResponseFailed', {
    detail: providerDiagnostic(message, 'person')
  })
}

export function finishOpenAiDotsTurnCancelled(session: OpenAiDotsLiveSession): void {
  if (!session.lane.openTurnId) {
    return
  }
  session.lane.apply([
    { type: 'turn.end', at: Date.now(), state: 'interrupted', outcome: 'cancellation' }
  ])
}

export function finishOpenAiDotsTurnFailure(
  session: OpenAiDotsLiveSession,
  turnId: string,
  fact: AgentSessionFailureFact
): void {
  if (!session.lane.openTurnId) {
    return
  }
  session.lane.apply([
    {
      type: 'item.close',
      item: `error:${turnId}`,
      body: {
        kind: 'status',
        tone: 'error',
        ...agentSessionFailureWords(fact, { agentName: 'OpenAI Dot', surface: 'row' })
      }
    },
    { type: 'turn.end', turn: turnId, at: Date.now(), state: 'completed', outcome: 'failure' }
  ])
}

function buildApprovalPromptBody(input: {
  toolName: string
  serverLabel?: string
  detail: string | null
}): AgentJournalApprovalItem {
  const title = input.serverLabel
    ? `Approve ${input.serverLabel} tool: ${input.toolName}`
    : `Approve tool: ${input.toolName}`
  return {
    kind: 'approval',
    title,
    toolName: input.toolName,
    detail: input.detail,
    declineFeedback: true,
    options: [
      { id: 'allow', label: 'Allow', intent: 'allow_once' },
      { id: 'deny', label: 'Deny', intent: 'reject_once' }
    ],
    resolution: {
      state: 'pending',
      selectedOptionId: null,
      resolvedBy: null,
      resolvedAt: null
    }
  }
}

export async function awaitOpenAiDotsApprovalDecision(
  session: OpenAiDotsLiveSession,
  approval: Extract<OpenAiDotsStreamEvent, { type: 'approval.requested' }>,
  signal: AbortSignal
): Promise<PendingApprovalDecision> {
  if (session.permissionMode === 'full-access' && !session.config.confined) {
    return { approve: true }
  }
  const key = `approval:${approval.approvalRequestId}`
  const body = buildApprovalPromptBody({
    toolName: approval.toolName,
    serverLabel: approval.serverLabel,
    detail: approval.detail
  })
  return new Promise<PendingApprovalDecision>((resolve, reject) => {
    const onAbort = () => {
      session.pendingApprovals.delete(key)
      session.lane.apply([{ type: 'request.withdrawn', request: key }])
      reject(new Error('OpenAI Dot approval cancelled'))
    }
    if (signal.aborted) {
      onAbort()
      return
    }
    signal.addEventListener('abort', onAbort, { once: true })
    session.pendingApprovals.set(key, {
      approvalRequestId: approval.approvalRequestId,
      toolName: approval.toolName,
      claimed: false,
      resolve: (decision) => {
        signal.removeEventListener('abort', onAbort)
        resolve(decision)
      },
      reject: (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      }
    })
    session.lane.apply([{ type: 'request.open', request: key, body }])
  })
}
