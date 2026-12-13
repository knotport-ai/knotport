import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { GatewayFact } from './gateway-shadow-store'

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
        sourceRevision: String(item.revision)
      }
    }
  ]
}

type PromptHost = Pick<StructuredAgentSessionHost, 'currentWork' | 'deps'>

export async function readGatewayStructuredPrompts(host: PromptHost): Promise<GatewayFact[]> {
  const facts: GatewayFact[] = []
  for (const sessionId of host.deps.store.listHeldSessionIds()) {
    // This read leaves a saved conversation closed. Only a live actionable prompt enters the inbox.
    const work = await host.currentWork(sessionId)
    if (!work?.hasActionablePrompt()) {
      continue
    }
    const record = host.deps.store.getRecord(sessionId)
    if (record?.location.executionHostId !== LOCAL_EXECUTION_HOST_ID) {
      continue
    }
    for (const item of work.actionablePrompts()) {
      facts.push(...promptFact(sessionId, item))
    }
  }
  return facts
}
