import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type {
  AgentJournalPromptOption,
  AgentJournalQuestion,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { GatewayFact } from './gateway-shadow-store'
import { agentSessionPromptQuestions } from '../../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { compactGatewayText } from './gateway-compact-text'
import { botHomeRootOf } from '../../bots/bot-home-chat-name'
import { gatewayOwnerSession, type GatewaySessionAudience } from './gateway-bot-chat-access'
import { gatewayBotChatTaskId } from './gateway-bot-chat-source'

export function compactGatewayChoices(options: readonly AgentJournalPromptOption[]) {
  return options.slice(0, 64).map(({ id, label, recommended }) => ({
    id,
    label: compactGatewayText(label, 160),
    ...(recommended !== undefined ? { recommended } : {})
  }))
}

export function compactGatewayQuestions(questions: readonly AgentJournalQuestion[]) {
  return questions.slice(0, 4).map((question) => ({
    id: question.id,
    summary: compactGatewayText(question.question, 240),
    choices: compactGatewayChoices(question.options),
    multiSelect: question.multiSelect,
    freeText: question.freeTextQuestionId !== undefined
  }))
}

function promptFact(
  sessionId: string,
  taskId: string,
  item: AgentJournalRenderItem
): GatewayFact[] {
  const { body } = item
  if (
    (body.kind !== 'approval' && body.kind !== 'question') ||
    body.resolution.state !== 'pending'
  ) {
    return []
  }
  const questions = body.kind === 'question' ? agentSessionPromptQuestions(body) : undefined
  const title = body.kind === 'approval' ? body.title : body.question || questions?.[0]?.question
  const detail = body.kind === 'approval' ? body.detail : questions?.[0]?.header
  const summary = compactGatewayText(
    [title?.trim(), detail?.trim()].filter(Boolean).join(' — '),
    240
  )
  return [
    {
      kind: 'attention',
      attention: {
        kind: 'decision',
        id: `structured-prompt:${sessionId}:${item.itemId}`,
        taskId,
        decisionType: body.kind,
        status: 'open',
        summary:
          summary ||
          (body.kind === 'approval' ? 'An agent needs approval' : 'An agent has a question'),
        occurredAt: item.observedAt,
        sourceRevision: String(item.revision),
        ...(questions
          ? { questions: compactGatewayQuestions(questions) }
          : { choices: compactGatewayChoices(body.options) }),
        target: { kind: 'structured', sessionId, itemId: item.itemId }
      }
    }
  ]
}

type PromptHost = Pick<StructuredAgentSessionHost, 'currentWork' | 'deps'>

async function readGatewayStructuredPrompts(
  host: PromptHost,
  ownerSession: (id: string) => boolean,
  startedByPhone: (root: string) => Promise<boolean> | boolean
): Promise<GatewayFact[]> {
  const facts: GatewayFact[] = []
  const rootOf = botHomeRootOf(host)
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
    const root = rootOf(sessionId)
    const taskId = (await startedByPhone(root))
      ? `gateway-task:${root}`
      : gatewayBotChatTaskId(root)
    for (const item of work.actionablePrompts()) {
      facts.push(...promptFact(sessionId, taskId, item))
    }
  }
  return facts
}

export function readGatewayOwnerPrompts(
  runtime: GatewaySessionAudience,
  startedByPhone: (root: string) => Promise<boolean> | boolean = () => false
): Promise<GatewayFact[]> | null {
  const host = getStructuredAgentSessionHost()
  return host
    ? readGatewayStructuredPrompts(host, (id) => gatewayOwnerSession(runtime, id), startedByPhone)
    : null
}
