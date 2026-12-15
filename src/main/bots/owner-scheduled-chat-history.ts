import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { AutomationRunMessage } from '../../shared/automations/automation-run-message'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { isBotGroupMemberSession } from '../../shared/bots/bot-group'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { isSessionTainted } from '../security/taint-policy'
import { chatPersonOf } from './team-share/chat-tab-person'

export function ownerScheduledHistory(
  items: readonly AgentJournalRenderItem[],
  automationId: string,
  text: string,
  isTrustedRun: (id: string) => boolean
): boolean {
  return items.every(({ body }) => {
    if (body.kind !== 'message' || body.role !== 'user') {
      return true
    }
    if (
      body.from ||
      body.itemOwner ||
      body.sentAs ||
      body.triggeredBy ||
      body.connectorConversation ||
      body.connectorDelivery ||
      body.carriedAskers ||
      body.blocks.some((block) => block.type !== 'text')
    ) {
      return false
    }
    const previous = body.automationRun
    if (!previous) {
      return body.typedBy?.by === 'host' && body.origin === undefined
    }
    return (
      body.origin === 'automation-run' &&
      previous.trigger === 'scheduled' &&
      previous.automation.id === automationId &&
      !previous.event &&
      !previous.wait &&
      !previous.home &&
      !previous.toConversation &&
      isTrustedRun(previous.runId) &&
      body.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('') === text
    )
  })
}

/** A bounded complete journal, never a recent-looking prefix, can prove an existing owner's chat. */
export async function canReuseOwnerScheduledChat(
  runtime: KnotportRuntimeService,
  botId: string,
  sessionId: string,
  automation: AutomationRunMessage,
  prompt: string
): Promise<boolean> {
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(sessionId)
  const bot = runtime.bots.list().find((entry) => entry.id === botId)
  if (
    !record ||
    !host ||
    !bot ||
    isBotGroupMemberSession(sessionId) ||
    isSessionTainted(sessionId) ||
    runtime.getExternalConversationSeam()?.replyTarget(chatPaneKey(sessionId)) ||
    record.location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    record.location.wslDistro !== null ||
    record.location.workspaceId !== folderWorkspaceKey(bot.folderWorkspaceId) ||
    chatPersonOf(runtime, runtime.bots.list(), sessionId).starter !== 'owner' ||
    record.providerHandleChain.some((entry) => entry.origin !== 'created')
  ) {
    return false
  }
  const read = await host.journalReads(sessionId)
  const { snapshot, complete } = await read.operationWindow({ latestTurns: 64, turnShape: true })
  if (
    !complete ||
    (record.providerHandleChain.length > 0 &&
      !snapshot.items.some(({ body }) => body.kind === 'message' && body.role === 'user'))
  ) {
    return false
  }
  const current = runtime.requireStore().listAutomationRuns?.(automation.automation.id) ?? []
  const executedHere = new Set(
    current
      .filter(
        (run) =>
          run.trigger === 'scheduled' &&
          !run.event &&
          !run.triggeredBy &&
          run.chatSessionId === sessionId &&
          (run.status === 'dispatched' || run.status === 'completed')
      )
      .map((run) => run.id)
  )
  return ownerScheduledHistory(snapshot.items, automation.automation.id, prompt, (id) =>
    executedHere.has(id)
  )
}
