import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type {
  AgentJournalPromptOption,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { GatewayFact } from './gateway-shadow-store'
import { agentSessionPromptQuestions } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { compactGatewayText } from './gateway-compact-text'
import { gatewayOwnerSession, type GatewaySessionAudience } from './gateway-bot-chat-access'

function compactChoices(options: readonly AgentJournalPromptOption[]) {
  return options
    .slice(0, 64)
    .map(({ id, label }) => ({ id, label: compactGatewayText(label, 160) }))
}

function promptFact(sessionId: string, item: AgentJournalRenderItem): GatewayFact[] {
  const { body } = item
  if (
    (body.kind !== 'approval' && body.kind !== 'question') ||
    body.resolution.state !== 'pending'
  ) {
    return []
  }
  return [
    {
      kind: 'attention',
      attention: {
        kind: 'decision',
        id: `structured-prompt:${sessionId}:${item.itemId}`,
        decisionType: body.kind,
        status: 'open',
        summary: body.kind === 'approval' ? 'An agent needs approval' : 'An agent has a question',
        occurredAt: item.observedAt,
        sourceRevision: String(item.revision),
        ...(body.kind === 'approval'
          ? { choices: compactChoices(body.options) }
          : {
              questions: agentSessionPromptQuestions(body)
                .slice(0, 4)
                .map((question) => ({
                  id: question.id,
                  summary: compactGatewayText(question.question, 240),
                  choices: compactChoices(question.options),
                  multiSelect: question.multiSelect,
                  freeText: question.freeTextQuestionId !== undefined
                }))
            }),
        target: { kind: 'structured', sessionId, itemId: item.itemId }
      }
    }
  ]
}

type PromptHost = Pick<StructuredAgentSessionHost, 'currentWork' | 'deps'>

async function readGatewayStructuredPrompts(
  host: PromptHost,
  ownerSession: (id: string) => boolean
): Promise<GatewayFact[]> {
  const facts: GatewayFact[] = []
  for (const sessionId of host.deps.store.listHeldSessionIds()) {
    // This read leaves a saved conversation closed. Only a live actionable prompt enters the inbox.
    const work = await host.currentWork(sessionId)
    if (!work?.hasActionablePrompt()) {
      continue
    }
    const record = host.deps.store.getRecord(sessionId)
    if (record?.location.executionHostId !== LOCAL_EXECUTION_HOST_ID || !ownerSession(sessionId)) {
      continue
    }
    for (const item of work.actionablePrompts()) {
      facts.push(...promptFact(sessionId, item))
    }
  }
  return facts
}

export function readGatewayOwnerPrompts(
  runtime: GatewaySessionAudience
): Promise<GatewayFact[]> | null {
  const host = getStructuredAgentSessionHost()
  return host ? readGatewayStructuredPrompts(host, (id) => gatewayOwnerSession(runtime, id)) : null
}
