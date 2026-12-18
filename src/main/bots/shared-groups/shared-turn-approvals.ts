import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  type ConversationChat,
  chatPaneKey
} from '../../external-conversations/external-conversation-chat'
import type { KnotportRuntimeService } from '../../runtime/knotport-runtime'
import { approvalPromptDetails } from './desktop-bot-shared-turn'
import {
  recordSharedBotPendingApproval,
  sharedBotPendingApprovals
} from './shared-bot-pending-approvals'
import type { ExecuteBotTurnInput } from './shared-group-bot-runner-types'

export function watchTurnApprovals(
  runtime: KnotportRuntimeService,
  chat: ConversationChat,
  input: ExecuteBotTurnInput,
  effectiveSessionId: string,
  lead: () => boolean,
  settled: () => boolean
) {
  const paneKey = chatPaneKey(effectiveSessionId)
  const approvalConversationId = input.approvalConversationId ?? input.conversationId
  let activeApprovalPromptId: string | null = null
  const notifyApprovalCleared = (): void => {
    if (settled() || activeApprovalPromptId === null) {
      return
    }
    const clearedPromptId = activeApprovalPromptId
    activeApprovalPromptId = null
    sharedBotPendingApprovals.remove(effectiveSessionId, clearedPromptId)
    void input.callbacks.onResumedWorking().catch(() => undefined)
  }

  const stopTransitions = runtime.agentTransitions.subscribe((change) => {
    if (settled() || !lead() || change.paneKey !== paneKey) {
      return
    }
    const row = runtime.agentTransitions.latestRow(paneKey)
    if (!row) {
      return
    }
    const leadState = (row.mainAgent ?? row).state
    if (
      activeApprovalPromptId !== null &&
      leadState === 'working' &&
      !chat
        .publishedWork(effectiveSessionId)
        ?.actionablePrompts.some((item) => item.itemId === activeApprovalPromptId)
    ) {
      notifyApprovalCleared()
    }
    if (row.toolName) {
      input.callbacks.onStepEvent({ kind: 'tool', toolName: row.toolName })
      return
    }
    if (leadState === 'working') {
      input.callbacks.onStepEvent({ kind: 'phase', phase: 'working' })
    }
  })

  function prompt(promptId: string) {
    if (!lead() || settled() || activeApprovalPromptId === promptId) {
      return
    }

    activeApprovalPromptId = promptId
    const publishedItem = chat
      .publishedWork(effectiveSessionId)
      ?.actionablePrompts.find((item) => item.itemId === promptId)
    const promptMeta = {
      sessionId: effectiveSessionId,
      promptId,
      botId: input.bot.id,
      botName: input.bot.name,
      conversationId: approvalConversationId,
      ownerAccountId: input.policy.ownerAccountId,
      ownerRequest: input.policy.isOwnerRequest,
      runId: input.runId
    }
    const reportApproval = (item: AgentJournalRenderItem | undefined): void => {
      if (settled() || activeApprovalPromptId !== promptId) {
        return
      }
      recordSharedBotPendingApproval({ ...promptMeta, item })
      void input.callbacks.onNeedsOwnerApproval(approvalPromptDetails(item)).catch(() => undefined)
    }
    if (publishedItem) {
      reportApproval(publishedItem)
    } else {
      recordSharedBotPendingApproval(promptMeta)
      void chat
        .currentWork(effectiveSessionId)
        .then((work) =>
          reportApproval(work?.actionablePrompts().find((item) => item.itemId === promptId))
        )
        .catch(() => reportApproval(undefined))
    }
  }
  return {
    prompt,
    stop: stopTransitions,
    cleared: notifyApprovalCleared,
    reset: () => {
      activeApprovalPromptId = null
    },
    missingFrom: (ids: readonly string[]) =>
      activeApprovalPromptId !== null && !ids.includes(activeApprovalPromptId)
  }
}
